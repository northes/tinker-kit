package ssh

import (
	"context"
	"errors"
	"net"
	"strings"
	"sync"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// 限制批量任务的新 SSH 握手峰值，避免触发服务端 MaxStartups；不限制已建立连接的传输并发。
const maxConcurrentSSHHandshakes = 4

type HandshakeGate struct {
	slots chan struct{}
}

func NewHandshakeGate(limit int) *HandshakeGate {
	return &HandshakeGate{slots: make(chan struct{}, limit)}
}

func (g *HandshakeGate) Acquire(ctx context.Context) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	select {
	case g.slots <- struct{}{}:
		var once sync.Once
		return func() { once.Do(func() { <-g.slots }) }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

var FileHandshakeGate = NewHandshakeGate(maxConcurrentSSHHandshakes)

func IsAuthenticationFailure(err error) bool {
	return err != nil && strings.Contains(err.Error(), "ssh: unable to authenticate")
}

func PasswordAuthMethods(password string) []ssh.AuthMethod {
	return []ssh.AuthMethod{
		ssh.Password(password),
		// 部分 SSH 服务端关闭 password 方法，仅通过 keyboard-interactive 提供密码认证。
		ssh.KeyboardInteractive(func(_, _ string, questions []string, echos []bool) ([]string, error) {
			answers := make([]string, len(questions))
			for index := range questions {
				if index >= len(echos) || !echos[index] {
					answers[index] = password
				}
			}
			return answers, nil
		}),
	}
}

func HostKeyAlgorithms() []string {
	// OpenSSH 通常优先使用 Ed25519；x/crypto 的默认顺序把 ECDSA 放在 Ed25519 前。
	// known_hosts 往往只记录首次协商的一个算法，因此先按常见 OpenSSH 顺序尝试。
	available := append(
		ssh.SupportedAlgorithms().HostKeys,
		ssh.InsecureAlgorithms().HostKeys...,
	)
	preferred := []string{
		ssh.KeyAlgoED25519,
		ssh.KeyAlgoECDSA256,
		ssh.KeyAlgoECDSA384,
		ssh.KeyAlgoECDSA521,
		ssh.KeyAlgoRSASHA256,
		ssh.KeyAlgoRSASHA512,
		ssh.KeyAlgoRSA,
	}
	result := make([]string, 0, len(available))
	add := func(algorithm string) {
		for _, existing := range result {
			if existing == algorithm {
				return
			}
		}
		for _, candidate := range available {
			if candidate == algorithm {
				result = append(result, algorithm)
				return
			}
		}
	}
	for _, algorithm := range preferred {
		add(algorithm)
	}
	for _, algorithm := range available {
		add(algorithm)
	}
	return result
}

type DialError struct {
	err error
}

func (e *DialError) Error() string {
	return userErrorCause("errors.ssh.connectFailed", e.err).Error()
}

func (e *DialError) Unwrap() error {
	return e.err
}

func sshHostKeyAlgorithmType(algorithm string) string {
	switch algorithm {
	case ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSA:
		return ssh.KeyAlgoRSA
	default:
		return algorithm
	}
}

func sshHostKeyAlgorithmsForKnownKeys(keys []knownhosts.KnownKey) []string {
	knownTypes := make(map[string]struct{}, len(keys))
	for _, known := range keys {
		knownTypes[known.Key.Type()] = struct{}{}
	}
	result := make([]string, 0, len(knownTypes))
	for _, algorithm := range HostKeyAlgorithms() {
		if _, ok := knownTypes[sshHostKeyAlgorithmType(algorithm)]; ok {
			result = append(result, algorithm)
		}
	}
	return result
}

func DialClient(ctx context.Context, address string, config *ssh.ClientConfig) (*ssh.Client, error) {
	return DialClientVia(ctx, localDialer, address, config)
}

// HostDialer 建立一段到下一跳的传输连接；跳板机链路用它替换本地 TCP 拨号。
type HostDialer func(ctx context.Context, address string) (net.Conn, error)

func localDialer(ctx context.Context, address string) (net.Conn, error) {
	return (&net.Dialer{}).DialContext(ctx, "tcp", address)
}

func DialClientVia(ctx context.Context, dial HostDialer, address string, config *ssh.ClientConfig) (*ssh.Client, error) {
	preferredConfig := *config
	preferredConfig.HostKeyAlgorithms = HostKeyAlgorithms()
	client, err := dialClientOnce(ctx, dial, address, &preferredConfig)
	if err == nil {
		return client, nil
	}

	var hostKeyErr *HostKeyError
	if errors.As(err, &hostKeyErr) {
		if len(hostKeyErr.want) > 0 {
			// 服务端可能在多个已知主机密钥中选中了另一个算法；只用 known_hosts
			// 已确认的密钥类型重试，不能因此放宽主机指纹校验。
			knownAlgorithms := sshHostKeyAlgorithmsForKnownKeys(hostKeyErr.want)
			if len(knownAlgorithms) > 0 {
				retryConfig := *config
				retryConfig.HostKeyAlgorithms = knownAlgorithms
				client, retryErr := dialClientOnce(ctx, dial, address, &retryConfig)
				if retryErr == nil {
					return client, nil
				}
				if errors.As(retryErr, &hostKeyErr) {
					return retryClientAfterHostKeyPrompt(ctx, dial, address, config, hostKeyErr)
				}
				var algorithmErr *ssh.AlgorithmNegotiationError
				if errors.As(retryErr, &algorithmErr) && algorithmErr.What == "host key" {
					return retryClientAfterHostKeyPrompt(ctx, dial, address, config, hostKeyErr)
				}
				return nil, retryErr
			}
		}
		return retryClientAfterHostKeyPrompt(ctx, dial, address, config, hostKeyErr)
	}

	var keyErr *knownhosts.KeyError
	if !errors.As(err, &keyErr) || len(keyErr.Want) == 0 {
		return nil, err
	}
	// 服务端可能在多个已知主机密钥中选中了另一个算法；只用 known_hosts
	// 已确认的密钥类型重试，不能因此放宽主机指纹校验。
	knownAlgorithms := sshHostKeyAlgorithmsForKnownKeys(keyErr.Want)
	if len(knownAlgorithms) == 0 {
		return nil, err
	}
	retryConfig := *config
	retryConfig.HostKeyAlgorithms = knownAlgorithms
	return dialClientOnce(ctx, dial, address, &retryConfig)
}

func retryClientAfterHostKeyPrompt(
	ctx context.Context,
	dial HostDialer,
	address string,
	config *ssh.ClientConfig,
	hostKeyErr *HostKeyError,
) (*ssh.Client, error) {
	accepted, err := hostKeyErr.store.confirm(ctx, hostKeyErr)
	if err != nil {
		return nil, err
	}
	if !accepted {
		return nil, hostKeyErr
	}
	hostKeyCallback, err := hostKeyErr.store.callback(hostKeyErr.language)
	if err != nil {
		return nil, err
	}
	retryConfig := *config
	retryConfig.HostKeyCallback = hostKeyCallback
	retryConfig.HostKeyAlgorithms = HostKeyAlgorithms()
	return dialClientOnce(ctx, dial, address, &retryConfig)
}

func dialClientOnce(ctx context.Context, dial HostDialer, address string, config *ssh.ClientConfig) (*ssh.Client, error) {
	netConn, err := dial(ctx, address)
	if err != nil {
		return nil, &DialError{err: err}
	}
	handshake := make(chan struct {
		client *ssh.Client
		err    error
	}, 1)
	go func() {
		clientConn, channels, requests, handshakeErr := ssh.NewClientConn(netConn, address, config)
		if handshakeErr != nil {
			handshake <- struct {
				client *ssh.Client
				err    error
			}{err: handshakeErr}
			return
		}
		handshake <- struct {
			client *ssh.Client
			err    error
		}{client: ssh.NewClient(clientConn, channels, requests)}
	}()
	select {
	case result := <-handshake:
		// 取消和握手失败可能同时就绪。select 任选其一；若此时上下文已取消，
		// 必须返回 context.Canceled，不能把关闭连接产生的握手错误交回已取消的调用。
		if ctxErr := ctx.Err(); ctxErr != nil {
			_ = netConn.Close()
			CloseClient(result.client)
			return nil, ctxErr
		}
		if result.err != nil {
			_ = netConn.Close()
			return nil, result.err
		}
		return result.client, nil
	case <-ctx.Done():
		_ = netConn.Close()
		go func() {
			result := <-handshake
			CloseClient(result.client)
		}()
		return nil, ctx.Err()
	}
}
