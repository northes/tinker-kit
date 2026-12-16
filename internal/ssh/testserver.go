package ssh

import (
	"crypto/ed25519"
	"crypto/rand"
	"io"
	"net"
	"path/filepath"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// TestServer 是测试用的最小 SSH 服务端：既接受会话执行，也可按路由表
// 接受 direct-tcpip 转发，用来验证跳板机链路真的经过上一跳。
type TestServer struct {
	Address string
	sftpDir string
	exec    func(ssh.Channel, string)
	Active  atomic.Int32
}

func StartTestServer(t *testing.T, user, password string, routes map[string]string) *TestServer {
	return StartTestServerWithOptions(t, user, password, routes, "")
}

func StartTestSFTPServer(t *testing.T, user, password, dir string, execute ...func(ssh.Channel, string)) *TestServer {
	return StartTestServerWithOptions(t, user, password, nil, dir, execute...)
}

func StartTestServerWithOptions(t *testing.T, user, password string, routes map[string]string, sftpDir string, execute ...func(ssh.Channel, string)) *TestServer {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("启动测试 SSH 监听失败: %v", err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	_, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("生成测试主机密钥失败: %v", err)
	}
	signer, err := ssh.NewSignerFromKey(privateKey)
	if err != nil {
		t.Fatalf("构造测试主机密钥失败: %v", err)
	}
	config := &ssh.ServerConfig{
		PasswordCallback: func(metadata ssh.ConnMetadata, given []byte) (*ssh.Permissions, error) {
			if metadata.User() == user && string(given) == password {
				return nil, nil
			}
			return nil, errTestSSHAuth
		},
	}
	config.AddHostKey(signer)
	server := &TestServer{Address: listener.Addr().String(), sftpDir: sftpDir}
	if len(execute) > 0 {
		server.exec = execute[0]
	}
	go func() {
		for {
			conn, acceptErr := listener.Accept()
			if acceptErr != nil {
				return
			}
			go server.handle(conn, config, routes)
		}
	}()
	return server
}

var errTestSSHAuth = &LocalizedError{Key: "tests.sshAuthRejected"}

func (s *TestServer) handle(conn net.Conn, config *ssh.ServerConfig, routes map[string]string) {
	serverConn, chans, reqs, err := ssh.NewServerConn(conn, config)
	if err != nil {
		_ = conn.Close()
		return
	}
	defer serverConn.Close()
	go ssh.DiscardRequests(reqs)
	for newChannel := range chans {
		switch newChannel.ChannelType() {
		case "direct-tcpip":
			var payload struct {
				Host       string
				Port       uint32
				OriginHost string
				OriginPort uint32
			}
			if err := ssh.Unmarshal(newChannel.ExtraData(), &payload); err != nil {
				_ = newChannel.Reject(ssh.Prohibited, "bad payload")
				continue
			}
			address := net.JoinHostPort(payload.Host, strconv.Itoa(int(payload.Port)))
			route, ok := routes[address]
			if !ok {
				_ = newChannel.Reject(ssh.ConnectionFailed, "no route")
				continue
			}
			upstream, dialErr := net.Dial("tcp", route)
			if dialErr != nil {
				_ = newChannel.Reject(ssh.ConnectionFailed, "route dial failed")
				continue
			}
			channel, requests, acceptErr := newChannel.Accept()
			if acceptErr != nil {
				_ = upstream.Close()
				continue
			}
			s.Active.Add(1)
			go func() {
				for range requests {
				}
			}()
			go func() {
				defer s.Active.Add(-1)
				defer upstream.Close()
				defer channel.Close()
				done := make(chan struct{}, 2)
				go func() { _, _ = io.Copy(upstream, channel); done <- struct{}{} }()
				go func() { _, _ = io.Copy(channel, upstream); done <- struct{}{} }()
				<-done
			}()
		case "session":
			channel, requests, acceptErr := newChannel.Accept()
			if acceptErr != nil {
				continue
			}
			go s.handleSession(channel, requests)
		default:
			_ = newChannel.Reject(ssh.UnknownChannelType, "unsupported")
		}
	}
}

func (s *TestServer) handleSession(channel ssh.Channel, requests <-chan *ssh.Request) {
	defer channel.Close()
	for request := range requests {
		switch request.Type {
		case "exec":
			_ = request.Reply(true, nil)
			if s.exec != nil {
				var payload struct{ Command string }
				if ssh.Unmarshal(request.Payload, &payload) != nil {
					return
				}
				s.exec(channel, payload.Command)
				return
			}
			_, _ = channel.Write([]byte("ok"))
			_, _ = channel.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{0}))
			return
		case "subsystem":
			var payload struct{ Name string }
			if s.sftpDir == "" || ssh.Unmarshal(request.Payload, &payload) != nil || payload.Name != "sftp" {
				if request.WantReply {
					_ = request.Reply(false, nil)
				}
				continue
			}
			_ = request.Reply(true, nil)
			server, err := sftp.NewServer(channel, sftp.WithServerWorkingDirectory(s.sftpDir))
			if err != nil {
				return
			}
			_ = server.Serve()
			_ = server.Close()
			return
		default:
			if request.WantReply {
				_ = request.Reply(false, nil)
			}
		}
	}
}

func TestClientConfig(user, password string) *ssh.ClientConfig {
	return &ssh.ClientConfig{
		User:            user,
		Auth:            []ssh.AuthMethod{ssh.Password(password)},
		HostKeyCallback: ssh.InsecureIgnoreHostKey(),
		Timeout:         10 * time.Second,
	}
}

func AwaitTestServerIdle(t *testing.T, server *TestServer, label string) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for server.Active.Load() != 0 {
		if time.Now().After(deadline) {
			t.Fatalf("%s 的转发连接未随下游关闭而释放: %d", label, server.Active.Load())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// TrustTestHosts 让应用内 known_hosts 在测试中直接信任首次出现的主机指纹，
// 避免依赖界面确认事件。
func TrustTestHosts(t *testing.T) {
	t.Helper()
	restore := SetApplicationKnownHostStoreForTest(&KnownHostStore{
		Path:   filepath.Join(t.TempDir(), "known_hosts"),
		Prompt: func(string, string, ssh.PublicKey, []knownhosts.KnownKey) bool { return true },
	})
	t.Cleanup(restore)
}
