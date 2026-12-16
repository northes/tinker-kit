package sshfile

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	internalssh "tinkerkit/internal/ssh"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// 服务端对单个路径的正常拒绝不该丢掉常驻会话；只有通道/连接本身失效才需要重连。
func TestSftpSessionLostOnlyForBrokenTransports(t *testing.T) {
	cases := []struct {
		name string
		err  error
		lost bool
	}{
		{name: "nil", err: nil, lost: false},
		{name: "permission denied", err: os.ErrPermission, lost: false},
		{name: "wrapped permission denied", err: userErrorCause("errors.sshFile.readTextFailed", os.ErrPermission), lost: false},
		{name: "missing path", err: os.ErrNotExist, lost: false},
		{name: "server refused", err: &sftp.StatusError{Code: uint32(sftp.ErrSSHFxFailure)}, lost: false},
		{name: "local decision", err: userError("errors.sshFile.textTooLarge"), lost: false},
		{name: "canceled by user", err: context.Canceled, lost: false},
		{name: "deadline", err: context.DeadlineExceeded, lost: false},
		{name: "channel closed", err: io.EOF, lost: true},
		{name: "wrapped channel closed", err: userErrorCause("errors.sshFile.readTextFailed", io.EOF), lost: true},
		{name: "connection lost", err: sftp.ErrSSHFxConnectionLost, lost: true},
		{name: "no connection", err: &sftp.StatusError{Code: uint32(sftp.ErrSSHFxNoConnection)}, lost: true},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			if got := sftpSessionLost(test.err); got != test.lost {
				t.Fatalf("sftpSessionLost(%v) = %v, want %v", test.err, got, test.lost)
			}
		})
	}
}

// 只丢会话本身，其它来源的缓存会话不受影响。
func TestDropPersistentSFTPIfLostKeepsHealthySession(t *testing.T) {
	service := NewService(Options{})
	healthy := &PersistentSFTPSession{connection: internalssh.Connection{Name: "source"}}
	(*service.sessions)["source"] = healthy

	service.dropPersistentSFTPIfLost("source", healthy, os.ErrPermission)
	if (*service.sessions)["source"] != healthy || healthy.retired {
		t.Fatal("permission denied must keep the pooled session")
	}

	service.dropPersistentSFTPIfLost("source", healthy, errors.New("connection lost"))
	if (*service.sessions)["source"] != nil || !healthy.retired {
		t.Fatal("broken transport must retire the pooled session")
	}
}

func testJumpFileService(t *testing.T, jumpAddress, jumpPassword string) (*Service, internalssh.Connection) {
	t.Helper()
	jumpHost, jumpPortText, err := net.SplitHostPort(jumpAddress)
	if err != nil {
		t.Fatalf("解析测试跳板机地址失败: %v", err)
	}
	jumpPort, err := strconv.Atoi(jumpPortText)
	if err != nil {
		t.Fatalf("解析测试跳板机端口失败: %v", err)
	}
	profiles := []internalssh.Profile{
		{ID: "sshA", Name: "sshA", Host: jumpHost, Port: jumpPort, Username: "jump-user", Password: jumpPassword},
		{ID: "sshB", Name: "sshB", Host: "target.test", Port: 22, Username: "target-user", Password: "target-pass", JumpProfileID: "sshA"},
	}
	service, _ := newTestFileService(ConfigSnapshot{SSHProfiles: profiles})
	return service, internalssh.ProfileToConnection(profiles[1])
}

func TestServiceListsDirectoryThroughJump(t *testing.T) {
	remoteDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(remoteDir, "jump.txt"), []byte("ok"), 0o600); err != nil {
		t.Fatalf("写入远端测试文件失败: %v", err)
	}
	target := internalssh.StartTestSFTPServer(t, "target-user", "target-pass", remoteDir)
	jump := internalssh.StartTestServer(t, "jump-user", "jump-pass", map[string]string{"target.test:22": target.Address})
	internalssh.TrustTestHosts(t)

	service, conn := testJumpFileService(t, jump.Address, "jump-pass")
	sshClient, sftpClient, err := service.dialSFTP(context.Background(), conn)
	if err != nil {
		t.Fatalf("文件管理经跳板机建立 SFTP 失败: %v", err)
	}
	defer closeDownloadSFTPClients([]*ssh.Client{sshClient}, []*sftp.Client{sftpClient})

	wantDir, err := filepath.EvalSymlinks(remoteDir)
	if err != nil {
		t.Fatalf("解析远端目录失败: %v", err)
	}
	workingDir, err := sftpClient.Getwd()
	if err != nil {
		t.Fatalf("读取远端工作目录失败: %v", err)
	}
	resolvedWorkingDir, err := filepath.EvalSymlinks(workingDir)
	if err != nil {
		t.Fatalf("解析远端工作目录失败: %v", err)
	}
	if resolvedWorkingDir != wantDir {
		t.Fatalf("远端工作目录错误: %q, want %q", workingDir, wantDir)
	}
	entries, err := sftpClient.ReadDir(".")
	if err != nil {
		t.Fatalf("经跳板机读取远端目录失败: %v", err)
	}
	if len(entries) != 1 || entries[0].Name() != "jump.txt" {
		t.Fatalf("远端目录内容错误: %#v", entries)
	}
	if jump.Active.Load() != 1 {
		t.Fatalf("SFTP 会话应经跳板机转发: %d", jump.Active.Load())
	}
	closeDownloadSFTPClients([]*ssh.Client{sshClient}, []*sftp.Client{sftpClient})
	internalssh.AwaitTestServerIdle(t, jump, "跳板机")
}

func TestServiceReportsJumpAuthenticationFailure(t *testing.T) {
	target := internalssh.StartTestSFTPServer(t, "target-user", "target-pass", t.TempDir())
	jump := internalssh.StartTestServer(t, "jump-user", "jump-pass", map[string]string{"target.test:22": target.Address})
	internalssh.TrustTestHosts(t)

	service, conn := testJumpFileService(t, jump.Address, "wrong-pass")
	sshClient, sftpClient, err := service.dialSFTP(context.Background(), conn)
	if err == nil {
		closeDownloadSFTPClients([]*ssh.Client{sshClient}, []*sftp.Client{sftpClient})
		t.Fatal("跳板机认证失败时不应建立 SFTP 会话")
	}
	if key := localizedErrorKey(err); key != "errors.ssh.jumpConnectFailed" {
		t.Fatalf("文件管理应指出是跳板机认证失败，实际: %v (key=%s)", err, key)
	}
	internalssh.AwaitTestServerIdle(t, jump, "跳板机")
}
