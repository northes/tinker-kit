package ssh

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

const defaultCommandOutputLimit = 8 << 20

type limitedBuffer struct {
	buf   bytes.Buffer
	limit int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.limit <= 0 {
		return b.buf.Write(p)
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

func (b *limitedBuffer) Bytes() []byte { return b.buf.Bytes() }

func (b *limitedBuffer) Len() int { return b.buf.Len() }

func (b *limitedBuffer) String() string { return b.buf.String() }

// CommandTarget 描述远程 SSH 命令执行的目标连接参数。
type CommandTarget struct {
	Name              string
	SSHHost           string
	SSHPort           int
	SSHUsername       string
	SSHPassword       string
	SSHPrivateKey     string
	SSHPrivateKeyPath string
	SSHKeyPassphrase  string
	SSHJump           []Connection
	Timeout           time.Duration
}

func ShellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}

func ShellJoin(args []string) string {
	quoted := make([]string, len(args))
	for i, arg := range args {
		quoted[i] = ShellQuote(arg)
	}
	return strings.Join(quoted, " ")
}

// RemoteCommandLabel 提取远程命令的可读名称。这套 SSH 执行器同时服务
// Docker、PM2 与 systemd，错误信息不能写死为 Docker。
func RemoteCommandLabel(cliPath string) string {
	name := filepath.Base(strings.TrimSpace(cliPath))
	if name != "" && name != "." && name != string(filepath.Separator) {
		return name
	}
	return strings.TrimSpace(cliPath)
}

func RunAuthenticated(
	ctx context.Context,
	source CommandTarget,
	cliPath string,
	language string,
	dockerArgs ...string,
) ([]byte, error) {
	client, err := DialAuthenticated(ctx, source, language)
	if err != nil {
		return nil, err
	}
	defer client.Close()
	return RunCommand(ctx, client, cliPath, dockerArgs...)
}

// RunAuthenticatedLine 执行一条已由调用方安全拼接的远程命令；label 仅用于
// 错误信息，使设置 PATH 包装后的报错仍指向真实命令。
func RunAuthenticatedLine(
	ctx context.Context,
	source CommandTarget,
	label string,
	language string,
	commandLine string,
) ([]byte, error) {
	client, err := DialAuthenticated(ctx, source, language)
	if err != nil {
		return nil, err
	}
	defer client.Close()
	return RunCommandLine(ctx, client, label, commandLine)
}

// RunAuthenticatedCombinedLine 与 RunAuthenticatedCombined 相同，
// 只是接收已拼接好的命令并单独指定错误信息里的命令名。
func RunAuthenticatedCombinedLine(
	ctx context.Context,
	source CommandTarget,
	label string,
	language string,
	commandLine string,
	dst io.Writer,
) error {
	return RunAuthenticatedWritersLine(ctx, source, label, language, commandLine, nil, dst, dst)
}

func RunAuthenticatedWritersLine(ctx context.Context, source CommandTarget, label, language, commandLine string, stdin io.Reader, stdout, stderr io.Writer) error {
	client, err := DialAuthenticated(ctx, source, language)
	if err != nil {
		return err
	}
	defer client.Close()
	return RunCommandWritersLine(ctx, client, label, commandLine, stdin, stdout, stderr)
}

func DialAuthenticated(ctx context.Context, source CommandTarget, language string) (*ssh.Client, error) {
	hostKeyCallback, err := NewAppHostKeyCallback(language)
	if err != nil {
		return nil, userErrorCause("errors.image.knownHostsReadFailed", err)
	}
	user := source.SSHUsername
	if user == "" {
		user = os.Getenv("USER")
	}
	if user == "" {
		return nil, userError("errors.image.sshUserEmpty")
	}
	authMethods := make([]ssh.AuthMethod, 0, 3)
	if source.SSHPassword != "" {
		authMethods = append(authMethods, PasswordAuthMethods(source.SSHPassword)...)
	}
	keyData := source.SSHPrivateKey
	if keyData == "" && source.SSHPrivateKeyPath != "" {
		keyData, err = ReadPrivateKeyFile(source.SSHPrivateKeyPath)
		if err != nil {
			return nil, userError("errors.image.privateKeyReadFailed")
		}
	}
	if keyData != "" {
		var signer ssh.Signer
		if source.SSHKeyPassphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase([]byte(keyData), []byte(source.SSHKeyPassphrase))
		} else {
			signer, err = ssh.ParsePrivateKey([]byte(keyData))
		}
		if err != nil {
			return nil, userErrorCause("errors.image.privateKeyParseFailed", err)
		}
		authMethods = append(authMethods, ssh.PublicKeys(signer))
	}
	if len(authMethods) == 0 {
		return nil, userError("errors.image.sshCredentialsMissing")
	}
	host := strings.TrimPrefix(strings.TrimSuffix(source.SSHHost, "]"), "[")
	port := source.SSHPort
	if port == 0 {
		port = 22
	}
	timeout := source.Timeout
	if timeout <= 0 {
		timeout = 15 * time.Second
	}
	address := net.JoinHostPort(host, strconv.Itoa(port))
	jumpHops, err := JumpHops(source.SSHJump, hostKeyCallback, timeout)
	if err != nil {
		return nil, err
	}
	hops := append(jumpHops, ChainHop{
		Name:    source.Name,
		Address: address,
		Config:  &ssh.ClientConfig{User: user, Auth: authMethods, HostKeyCallback: hostKeyCallback, Timeout: timeout},
	})
	client, err := DialChain(ctx, hops)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var hostKeyErr *HostKeyError
		if errors.As(err, &hostKeyErr) {
			return nil, hostKeyErr
		}
		// 跳板机失败已经带上了具体机器名称，不能再简化成目标的通用连接错误。
		var localized *LocalizedError
		if errors.As(err, &localized) {
			return nil, err
		}
		return nil, userError("errors.image.sshConnectFailed")
	}
	return client, nil
}

func RunAuthenticatedStream(
	ctx context.Context,
	source CommandTarget,
	cliPath string,
	language string,
	dst io.Writer,
	dockerArgs ...string,
) error {
	client, err := DialAuthenticated(ctx, source, language)
	if err != nil {
		return err
	}
	defer client.Close()
	return RunCommandToWriter(ctx, client, cliPath, dst, dockerArgs...)
}

// RunAuthenticatedCombined 把远程命令的 stdout 和 stderr 都写到同一个 writer，
// 用于需要读取 docker pull 进度（stderr）的场景。
func RunAuthenticatedCombined(
	ctx context.Context,
	source CommandTarget,
	cliPath string,
	language string,
	dst io.Writer,
	dockerArgs ...string,
) error {
	client, err := DialAuthenticated(ctx, source, language)
	if err != nil {
		return err
	}
	defer client.Close()
	return RunCommandToWriters(ctx, client, cliPath, nil, dst, dst, dockerArgs...)
}

// RunAuthenticatedInputLine 把本地数据经 stdin 送给远端命令，用于在 SSH 来源上 docker load。
func RunAuthenticatedInputLine(ctx context.Context, source CommandTarget, label, language string, src io.Reader, commandLine string) error {
	stderr := &limitedBuffer{limit: defaultCommandOutputLimit}
	if err := RunAuthenticatedWritersLine(ctx, source, label, language, commandLine, src, io.Discard, stderr); err != nil {
		if ctx.Err() == nil && stderr.Len() > 0 {
			return userErrorCause("errors.image.importFailed", errors.New(strings.TrimSpace(stderr.String())))
		}
		return err
	}
	return nil
}

func RunAuthenticatedInput(ctx context.Context, source CommandTarget, cliPath, language string, src io.Reader, dockerArgs ...string) error {
	client, err := DialAuthenticated(ctx, source, language)
	if err != nil {
		return err
	}
	defer client.Close()
	stderr := &limitedBuffer{limit: defaultCommandOutputLimit}
	if err := RunCommandToWriters(ctx, client, cliPath, src, io.Discard, stderr, dockerArgs...); err != nil {
		if stderr.Len() > 0 {
			return userErrorCause("errors.image.importFailed", errors.New(strings.TrimSpace(stderr.String())))
		}
		return err
	}
	return nil
}

func RunCommand(ctx context.Context, client *ssh.Client, cliPath string, dockerArgs ...string) ([]byte, error) {
	return RunCommandLine(ctx, client, RemoteCommandLabel(cliPath), ShellJoin(append([]string{cliPath}, dockerArgs...)))
}

// RunAuthenticatedLineCapture 执行命令行并同时返回 stdout 与 stderr。
// 探测类命令即使退出码为 0 也可能只把线索写在 stderr，调用方需要保留它。
func RunAuthenticatedLineCapture(ctx context.Context, source CommandTarget, label, language, commandLine string, stdin io.Reader) (stdout, stderr []byte, err error) {
	out := &limitedBuffer{limit: defaultCommandOutputLimit}
	errOut := &limitedBuffer{limit: defaultCommandOutputLimit}
	err = RunAuthenticatedWritersLine(ctx, source, label, language, commandLine, stdin, out, errOut)
	if ctx.Err() != nil {
		return nil, nil, ctx.Err()
	}
	if localizedErrorKey(err) == "errors.image.remoteCommandFailed" {
		if detail := strings.TrimSpace(errOut.String()); detail != "" {
			err = userErrorParamsCause("errors.image.remoteCommandFailed", map[string]any{"command": label}, errors.New(detail))
		}
	}
	return out.Bytes(), errOut.Bytes(), err
}

// RunCommandLine 执行一条已由调用方安全拼接的远程命令；label 只用于错误信息。
func RunCommandLine(ctx context.Context, client *ssh.Client, label, commandLine string) ([]byte, error) {
	session, err := client.NewSession()
	if err != nil {
		return nil, userError("errors.image.sshSessionFailed")
	}
	defer session.Close()
	stdout := &limitedBuffer{limit: defaultCommandOutputLimit}
	stderr := &limitedBuffer{limit: defaultCommandOutputLimit}
	session.Stdout = stdout
	session.Stderr = stderr
	if err := session.Start(commandLine); err != nil {
		return nil, userErrorParams("errors.image.remoteCommandStartFailed", map[string]any{"command": label})
	}
	wait := make(chan error, 1)
	go func() { wait <- session.Wait() }()
	select {
	case err := <-wait:
		if err != nil {
			if stderr.Len() > 0 {
				return stdout.Bytes(), userErrorParamsCause("errors.image.remoteCommandFailed", map[string]any{"command": label}, errors.New(strings.TrimSpace(stderr.String())))
			}
			return stdout.Bytes(), userErrorParamsCause("errors.image.remoteCommandFailed", map[string]any{"command": label}, err)
		}
		return stdout.Bytes(), nil
	case <-ctx.Done():
		_ = client.Close()
		<-wait
		return stdout.Bytes(), ctx.Err()
	}
}

func RunCommandToWriter(ctx context.Context, client *ssh.Client, cliPath string, dst io.Writer, dockerArgs ...string) error {
	session, err := client.NewSession()
	if err != nil {
		return userError("errors.image.sshSessionFailed")
	}
	defer session.Close()
	stderr := &limitedBuffer{limit: defaultCommandOutputLimit}
	session.Stdout = dst
	session.Stderr = stderr
	if err := session.Start(ShellJoin(append([]string{cliPath}, dockerArgs...))); err != nil {
		return userErrorParams("errors.image.remoteCommandStartFailed", map[string]any{"command": RemoteCommandLabel(cliPath)})
	}
	wait := make(chan error, 1)
	go func() { wait <- session.Wait() }()
	select {
	case err := <-wait:
		if err != nil {
			if stderr.Len() > 0 {
				return userErrorParamsCause("errors.image.remoteCommandFailed", map[string]any{"command": RemoteCommandLabel(cliPath)}, errors.New(strings.TrimSpace(stderr.String())))
			}
			return err
		}
		return nil
	case <-ctx.Done():
		_ = client.Close()
		<-wait
		return ctx.Err()
	}
}

// RunCommandToWriters 分别把远程命令的 stdin / stdout / stderr 接到指定 reader / writer，
// 且 stdout 与 stderr 都实时流式输出。
func RunCommandToWriters(ctx context.Context, client *ssh.Client, cliPath string, stdin io.Reader, stdout, stderr io.Writer, dockerArgs ...string) error {
	return RunCommandWritersLine(ctx, client, RemoteCommandLabel(cliPath), ShellJoin(append([]string{cliPath}, dockerArgs...)), stdin, stdout, stderr)
}

// RunCommandWritersLine 与 RunCommandToWriters 相同，只是接收已拼接好的
// 命令并单独指定错误信息里的命令名。
func RunCommandWritersLine(ctx context.Context, client *ssh.Client, label, commandLine string, stdin io.Reader, stdout, stderr io.Writer) error {
	session, err := client.NewSession()
	if err != nil {
		return userError("errors.image.sshSessionFailed")
	}
	defer session.Close()
	var input io.WriteCloser
	if stdin != nil {
		input, err = session.StdinPipe()
		if err != nil {
			return err
		}
		defer input.Close()
	}
	session.Stdout = stdout
	session.Stderr = stderr
	if err := session.Start(commandLine); err != nil {
		return userErrorParams("errors.image.remoteCommandStartFailed", map[string]any{"command": label})
	}
	wait := make(chan error, 1)
	go func() { wait <- session.Wait() }()
	waitCommand := func() error {
		select {
		case err := <-wait:
			return err
		case <-ctx.Done():
			_ = client.Close()
			<-wait
			return ctx.Err()
		}
	}
	if stdin != nil {
		err = waitWithCommandInput(stdin, input, waitCommand)
	} else {
		err = waitCommand()
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		return userErrorParamsCause("errors.image.remoteCommandFailed", map[string]any{"command": label}, err)
	}
	return nil
}

// waitWithCommandInput 独立复制 stdin，让进程/会话的退出不依赖输入 EOF。
// 所有可能阻塞的生产者必须提供 io.Closer；退出时关闭输入并等待复制协程收尾。
func waitWithCommandInput(src io.Reader, input io.WriteCloser, wait func() error) error {
	done := make(chan error, 1)
	go func() {
		_, err := io.Copy(input, src)
		_ = input.Close()
		done <- err
	}()
	err := wait()
	// Wait 已关闭进程管道或 SSH 通道，写端会被解除阻塞；只关闭生产者。
	// SSH CloseWrite 不能与 Write 并发，输入写端始终只由复制协程关闭。
	if closer, ok := src.(io.Closer); ok {
		_ = closer.Close()
	}
	copyErr := <-done
	if err != nil {
		return err
	}
	return copyErr
}
