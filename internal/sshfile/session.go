package sshfile

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	internalssh "tinkerkit/internal/ssh"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

const maxSystemSFTPErrorBytes = 64 * 1024

type limitedStderrBuffer struct {
	buf   bytes.Buffer
	limit int
}

func (b *limitedStderrBuffer) Write(p []byte) (int, error) {
	if b.limit <= 0 {
		return len(p), nil
	}
	remain := b.limit - b.buf.Len()
	if remain > 0 {
		if len(p) <= remain {
			_, _ = b.buf.Write(p)
		} else {
			_, _ = b.buf.Write(p[:remain])
		}
	}
	return len(p), nil
}

func (b *limitedStderrBuffer) String() string {
	return b.buf.String()
}

// PersistentSFTPSession 供目录浏览与异步元数据查询复用同一条 SSH/SFTP 连接。
// refs 保护已经借出的会话，配置变化时旧会话会在最后一个调用结束后关闭。
type PersistentSFTPSession struct {
	connection internalssh.Connection
	ssh        *ssh.Client
	sftp       *sftp.Client
	refs       int
	retired    bool
}

func closePersistentSFTPSession(session *PersistentSFTPSession) {
	if session == nil {
		return
	}
	if session.sftp != nil {
		_ = session.sftp.Close()
	}
	internalssh.CloseClient(session.ssh)
}

func (s *Service) acquirePersistentSFTP(
	ctx context.Context,
	sourceID string,
	connection internalssh.Connection,
) (*PersistentSFTPSession, error) {
	for {
		s.sessionMu.Lock()
		cached := (*s.sessions)[sourceID]
		if cached != nil && cached.connection == connection && !cached.retired {
			cached.refs++
			s.sessionMu.Unlock()
			return cached, nil
		}
		s.sessionMu.Unlock()

		sshClient, sftpClient, err := s.dialSFTP(ctx, connection)
		if err != nil {
			return nil, err
		}
		candidate := &PersistentSFTPSession{
			connection: connection,
			ssh:        sshClient,
			sftp:       sftpClient,
			refs:       1,
		}

		var closeNow []*PersistentSFTPSession
		s.sessionMu.Lock()
		cached = (*s.sessions)[sourceID]
		if cached != nil && cached.connection == connection && !cached.retired {
			cached.refs++
			s.sessionMu.Unlock()
			closePersistentSFTPSession(candidate)
			return cached, nil
		}
		if cached != nil {
			cached.retired = true
			if cached.refs == 0 {
				closeNow = append(closeNow, cached)
			}
		}
		if *s.sessions == nil {
			*s.sessions = map[string]*PersistentSFTPSession{}
		}
		(*s.sessions)[sourceID] = candidate
		s.sessionMu.Unlock()
		for _, session := range closeNow {
			closePersistentSFTPSession(session)
		}
		return candidate, nil
	}
}

func (s *Service) releasePersistentSFTP(session *PersistentSFTPSession) {
	if session == nil {
		return
	}
	closeNow := false
	s.sessionMu.Lock()
	session.refs--
	closeNow = session.retired && session.refs == 0
	s.sessionMu.Unlock()
	if closeNow {
		closePersistentSFTPSession(session)
	}
}

func (s *Service) invalidatePersistentSFTP(sourceID string, session *PersistentSFTPSession) {
	s.sessionMu.Lock()
	if (*s.sessions)[sourceID] == session {
		delete(*s.sessions, sourceID)
	}
	session.retired = true
	closeNow := session.refs == 0
	s.sessionMu.Unlock()
	if closeNow {
		closePersistentSFTPSession(session)
	}
}

func (s *Service) dropPersistentSFTPIfLost(sourceID string, session *PersistentSFTPSession, err error) {
	if sftpSessionLost(err) {
		s.invalidatePersistentSFTP(sourceID, session)
	}
}

// sftpSessionLost 判断错误是否意味着这条常驻 SFTP 会话已经不可复用。
// 服务端拒绝单个路径（无权限、不存在）会被 pkg/sftp 归一化成 os.ErrPermission、os.ErrNotExist，
// 普通失败则是 *sftp.StatusError，两者都说明会话仍然健康；把它们当成断链只会让下一次操作
// 白白重新握手。只有通道被关、连接丢失这类错误才需要换一条连接。
func sftpSessionLost(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, os.ErrPermission) || errors.Is(err, os.ErrNotExist) {
		return false
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	// 本地判定（超限、非普通文件等）没有外部错误，会话没被碰过。
	var localized *internalssh.LocalizedError
	if errors.As(err, &localized) && localized.Cause == nil {
		return false
	}
	if errors.Is(err, sftp.ErrSSHFxConnectionLost) || errors.Is(err, sftp.ErrSSHFxNoConnection) {
		return true
	}
	var status *sftp.StatusError
	if errors.As(err, &status) {
		code := status.FxCode()
		return code == sftp.ErrSSHFxConnectionLost || code == sftp.ErrSSHFxNoConnection
	}
	return true
}

func (s *Service) Shutdown() {
	s.sessionMu.Lock()
	sessions := make([]*PersistentSFTPSession, 0, len(*s.sessions))
	for sourceID, session := range *s.sessions {
		delete(*s.sessions, sourceID)
		session.retired = true
		if session.refs == 0 {
			sessions = append(sessions, session)
		}
	}
	s.sessionMu.Unlock()
	for _, session := range sessions {
		closePersistentSFTPSession(session)
	}
}

func (s *Service) authMethods(conn internalssh.Connection) ([]ssh.AuthMethod, error) {
	methods := make([]ssh.AuthMethod, 0, 3)
	if conn.Password != "" {
		methods = append(methods, internalssh.PasswordAuthMethods(conn.Password)...)
	}
	keyData := conn.PrivateKey
	var err error
	if keyData == "" && conn.PrivateKeyPath != "" {
		keyData, err = internalssh.ReadPrivateKeyFile(conn.PrivateKeyPath)
	}
	if err != nil {
		return nil, userError("errors.sshFile.readPrivateKeyFailed")
	}
	if keyData != "" {
		var signer ssh.Signer
		if conn.KeyPassphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase([]byte(keyData), []byte(conn.KeyPassphrase))
		} else {
			signer, err = ssh.ParsePrivateKey([]byte(keyData))
		}
		if err != nil {
			return nil, userError("errors.sshFile.parsePrivateKeyFailed")
		}
		methods = append(methods, ssh.PublicKeys(signer))
	}
	if len(methods) == 0 {
		return nil, userError("errors.sshFile.noAuthCredentials")
	}
	return methods, nil
}

func remoteDownloadSFTPOptions() []sftp.ClientOption {
	return []sftp.ClientOption{
		sftp.MaxPacketUnchecked(int(remoteDownloadPacketSize)),
		sftp.MaxConcurrentRequestsPerFile(remoteDownloadSFTPRequestCount),
		sftp.UseConcurrentWrites(true),
	}
}

func remoteUploadSFTPOptions() []sftp.ClientOption {
	return []sftp.ClientOption{
		sftp.MaxPacketUnchecked(int(remoteDownloadPacketSize)),
		sftp.MaxConcurrentRequestsPerFile(remoteUploadSFTPRequestCount),
		sftp.UseConcurrentWrites(true),
	}
}

func remoteDownloadConnectionWanted(files []*remoteDownloadFile, configured ...int) int {
	connectionLimit := remoteDownloadConnectionCount
	if len(configured) > 0 && configured[0] > 0 {
		connectionLimit = clampTaskLimit(configured[0])
	}
	segments := 0
	for _, file := range files {
		if file == nil || file.size <= 0 {
			continue
		}
		n := file.size / remoteDownloadSegmentSize
		if file.size%remoteDownloadSegmentSize != 0 {
			n++
		}
		segments += int(n)
	}
	if segments <= 1 {
		return 1
	}
	if segments > connectionLimit {
		return connectionLimit
	}
	return segments
}

func closeDownloadSFTPClients(sshClients []*ssh.Client, sftpClients []*sftp.Client) {
	for _, client := range sftpClients {
		if client != nil {
			_ = client.Close()
		}
	}
	for _, client := range sshClients {
		internalssh.CloseClient(client)
	}
}

func (s *Service) expandSFTPClients(
	ctx context.Context,
	conn internalssh.Connection,
	sshClients []*ssh.Client,
	sftpClients []*sftp.Client,
	wanted int,
	clientOptions ...sftp.ClientOption,
) ([]*ssh.Client, []*sftp.Client) {
	extra := wanted - len(sftpClients)
	if extra <= 0 || ctx.Err() != nil {
		return sshClients, sftpClients
	}
	type dialed struct {
		ssh  *ssh.Client
		sftp *sftp.Client
	}
	results := make(chan dialed, extra)
	var wait sync.WaitGroup
	options := clientOptions
	if len(options) == 0 {
		options = remoteDownloadSFTPOptions()
	}
	for range extra {
		wait.Add(1)
		go func() {
			defer wait.Done()
			extraSSH, extraSFTP, err := s.dialSFTPWithOptions(ctx, conn, options...)
			if err != nil {
				if extraSFTP != nil {
					_ = extraSFTP.Close()
				}
				internalssh.CloseClient(extraSSH)
				return
			}
			results <- dialed{ssh: extraSSH, sftp: extraSFTP}
		}()
	}
	go func() {
		wait.Wait()
		close(results)
	}()
	for item := range results {
		sshClients = append(sshClients, item.ssh)
		sftpClients = append(sftpClients, item.sftp)
	}
	return sshClients, sftpClients
}

func newSystemSFTPCommand(ctx context.Context, alias string) *exec.Cmd {
	return exec.CommandContext(ctx, "ssh", "-o", "BatchMode=yes", "-o", "RequestTTY=no", "-s", alias, "sftp")
}

func newSystemSSHCommand(ctx context.Context, alias, remoteCommand string) *exec.Cmd {
	return exec.CommandContext(ctx, "ssh", "-o", "BatchMode=yes", "-o", "RequestTTY=no", alias, remoteCommand)
}

func remoteTransferCommand(operation, source, destination string) string {
	command := "cp -a "
	if operation == remoteFileOperationMove {
		command = "mv "
	}
	return command + internalssh.ShellQuote(source) + " " + internalssh.ShellQuote(destination)
}

func remoteDeleteCommand(remotePaths []string) string {
	quotedPaths := make([]string, len(remotePaths))
	for index, remotePath := range remotePaths {
		quotedPaths[index] = internalssh.ShellQuote(remotePath)
	}
	return "rm -rf -- " + strings.Join(quotedPaths, " ")
}

const remoteArchiveProgressPollInterval = 500 * time.Millisecond

const (
	// 大文件用多条 SSH/SFTP 连接分片，各自占用独立 TCP 窗口和加解密循环。
	remoteDownloadConnectionCount       = 4
	remoteDownloadSegmentSize     int64 = 8 * 1024 * 1024
	// 上传按活动连接数自适应分片与请求窗口，降低高 RTT 链路的尾部等待。
	remoteUploadMinWindowSize int64 = 1 * 1024 * 1024
	remoteUploadMaxWindowSize int64 = 8 * 1024 * 1024
	remoteUploadWindowBudget  int64 = 64 * 1024 * 1024
	// 与几乎所有 SFTP 服务器都支持的 32KiB 包对齐，避免大包被短读后整段失败。
	remoteDownloadPacketSize int64 = 32 * 1024
	// 任务事件与 SFTP 包解耦，合并进度推送，避免每个包都发全量快照。
	remoteDownloadProgressEmitInterval = 80 * time.Millisecond
	// 单条连接上的在途读请求数，用来填满该连接的带宽时延积。
	remoteDownloadSFTPRequestCount = 32
	remoteUploadSFTPRequestCount   = int(remoteUploadMaxWindowSize / remoteDownloadPacketSize)
)

func (s *Service) dialSFTP(ctx context.Context, conn internalssh.Connection) (*ssh.Client, *sftp.Client, error) {
	return s.dialSFTPWithOptions(ctx, conn)
}

func (s *Service) dialSFTPWithOptions(
	ctx context.Context,
	conn internalssh.Connection,
	options ...sftp.ClientOption,
) (*ssh.Client, *sftp.Client, error) {
	releaseHandshake, err := internalssh.FileHandshakeGate.Acquire(ctx)
	if err != nil {
		return nil, nil, err
	}
	defer releaseHandshake()

	if conn.Mode == "local" {
		alias := strings.TrimSpace(conn.Alias)
		if !validSSHHost(alias) {
			return nil, nil, userError("errors.sshFile.invalidLocalSSHAlias")
		}
		command := newSystemSFTPCommand(ctx, alias)
		stdout, err := command.StdoutPipe()
		if err != nil {
			return nil, nil, userError("errors.sshFile.startSystemSSHFailed")
		}
		stdin, err := command.StdinPipe()
		if err != nil {
			return nil, nil, userError("errors.sshFile.startSystemSSHFailed")
		}
		stderr := &limitedStderrBuffer{limit: maxSystemSFTPErrorBytes}
		command.Stderr = stderr
		if err := command.Start(); err != nil {
			return nil, nil, userErrorCause("errors.sshFile.startSystemSSHFailed", err)
		}
		client, err := sftp.NewClientPipe(stdout, stdin, options...)
		if err != nil {
			_ = command.Process.Kill()
			_ = command.Wait()
			if detail := strings.TrimSpace(stderr.String()); detail != "" {
				return nil, nil, userErrorCause("errors.sshFile.systemSFTPFailed", errors.New(detail))
			}
			return nil, nil, userErrorCause("errors.sshFile.createSFTPSessionFailed", err)
		}
		go func() { _ = command.Wait() }()
		return nil, client, nil
	}
	auth, err := s.authMethods(conn)
	if err != nil {
		return nil, nil, err
	}
	config := s.configSnapshot()
	hostKeyCallback, err := internalssh.NewAppHostKeyCallback(config.Language)
	if err != nil {
		return nil, nil, userErrorCause("errors.sshFile.readKnownHostsFailed", err)
	}
	host := strings.TrimPrefix(strings.TrimSuffix(conn.Host, "]"), "[")
	port := conn.Port
	if port == 0 {
		port = 22
	}
	jumps, err := internalssh.JumpConnections(config.SSHProfiles, conn)
	if err != nil {
		return nil, nil, err
	}
	hops, err := internalssh.JumpHops(jumps, hostKeyCallback, 15*time.Second)
	if err != nil {
		return nil, nil, err
	}
	hops = append(hops, internalssh.ChainHop{
		Name:    conn.Name,
		Address: net.JoinHostPort(host, fmt.Sprintf("%d", port)),
		Config:  &ssh.ClientConfig{User: conn.Username, Auth: auth, HostKeyCallback: hostKeyCallback, Timeout: 15 * time.Second},
	})
	client, err := internalssh.DialChain(ctx, hops)
	if err != nil {
		var dialErr *internalssh.DialError
		if errors.As(err, &dialErr) || ctx.Err() != nil {
			return nil, nil, err
		}
		var hostKeyErr *internalssh.HostKeyError
		if errors.As(err, &hostKeyErr) {
			return nil, nil, hostKeyErr
		}
		// 跳板机失败已经指明确切机器，不能再简化成目标的认证或连接错误。
		var localized *internalssh.LocalizedError
		if errors.As(err, &localized) {
			return nil, nil, err
		}
		if internalssh.IsAuthenticationFailure(err) {
			return nil, nil, userError("errors.sshFile.authFailed")
		}
		return nil, nil, userErrorCause("errors.ssh.connectFailed", err)
	}
	sftpClient, err := sftp.NewClient(client, options...)
	if err != nil {
		_ = client.Close()
		return nil, nil, userErrorCause("errors.sshFile.createSFTPSessionFailed", err)
	}
	return client, sftpClient, nil
}
