package port

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/crypto/ssh"
)

type tunnel struct {
	Forward
	profileID string
	ctx       context.Context
	cancel    context.CancelFunc
	listener  net.Listener
	client    *ssh.Client
}

func newTunnel(definition ForwardConfig, profileID string) *tunnel {
	ctx, cancel := context.WithCancel(context.Background())
	return &tunnel{
		Forward: Forward{
			ID:         definition.ID,
			Name:       definition.Name,
			SourceID:   definition.SourceID,
			Direction:  definition.Direction,
			ListenHost: definition.ListenHost,
			ListenPort: definition.ListenPort,
			TargetHost: definition.TargetHost,
			TargetPort: definition.TargetPort,
			Status:     "connecting",
		},
		profileID: profileID,
		ctx:       ctx,
		cancel:    cancel,
	}
}

// matches 判断隧道是否仍对应当前持久化的转发定义。
func (t *tunnel) matches(definition ForwardConfig) bool {
	return t.ID == definition.ID && t.Name == definition.Name && t.SourceID == definition.SourceID &&
		t.Direction == definition.Direction && t.ListenHost == definition.ListenHost &&
		t.ListenPort == definition.ListenPort && t.TargetHost == definition.TargetHost &&
		t.TargetPort == definition.TargetPort
}

// RegisterTestTunnel 注册一个受控的测试隧道并返回其上下文与取消函数，供外部集成测试验证生命周期联动。
func (s *Service) RegisterTestTunnel(definition ForwardConfig, profileID string) (context.Context, func()) {
	t := newTunnel(definition, profileID)
	s.mu.Lock()
	s.tunnels[definition.ID] = t
	s.mu.Unlock()
	return t.ctx, t.cancel
}

// TunnelCount 返回当前运行态隧道数量。
func (s *Service) TunnelCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.tunnels)
}

// persistForwards 在配置锁内改写转发定义并持久化，避免读取到过期快照。
func (s *Service) persistForwards(mutate func([]ForwardConfig) []ForwardConfig) error {
	if s == nil || s.store == nil {
		return userError("errors.common.configNotInitialized")
	}
	return s.store.UpdatePortForwards(func(defs []ForwardConfig) []ForwardConfig {
		return NormalizeForwards(mutate(defs))
	})
}

func (s *Service) forwardDefinition(id string) (ForwardConfig, bool) {
	if s == nil || s.store == nil {
		return ForwardConfig{}, false
	}
	for _, forward := range s.store.PortForwards() {
		if forward.ID == id {
			return forward, true
		}
	}
	return ForwardConfig{}, false
}

// startForwardDefinition 持久化 definition 并尝试启动。
// 监听端口不可用（本地被占用或远端拒绝）时仍然保存定义，但保持停止状态，
// 并把失败原因写回返回值的 error，交由界面提示；其余失败仍按原错误返回且不落库。
func (s *Service) startForwardDefinition(
	definition ForwardConfig,
	profileID string,
	mutate func([]ForwardConfig) []ForwardConfig,
) (Forward, error) {
	t := newTunnel(definition, profileID)
	client, listener, err := s.openTunnel(t.ctx, t)
	if err != nil {
		t.cancel()
		if !listenUnavailable(definition.Direction, err) {
			return Forward{}, err
		}
		if persistErr := s.persistForwards(mutate); persistErr != nil {
			return Forward{}, persistErr
		}
		forward := t.Forward
		forward.Status = "stopped"
		forward.Error = listenUnavailableReason(definition, err).Error()
		return forward, nil
	}
	t.client, t.listener, t.Status = client, listener, "connected"
	if err := s.persistForwards(mutate); err != nil {
		t.cancel()
		_ = listener.Close()
		_ = client.Close()
		return Forward{}, err
	}
	s.mu.Lock()
	s.tunnels[definition.ID] = t
	s.mu.Unlock()
	go s.runTunnel(t)
	return t.Forward, nil
}

// nextForwardID 生成未被占用的转发 ID。counter 只在当前进程内递增，而转发定义
// 会跨重启持久化；不跳过已存在的 ID，新定义会被 NormalizeForwards 当成重复项
// 静默丢弃，新隧道还会顶替同 ID 的已有定义状态。
func (s *Service) nextForwardID() string {
	for {
		id := fmt.Sprintf("port-forward-%d", s.counter.Add(1))
		if _, exists := s.forwardDefinition(id); exists {
			continue
		}
		s.mu.Lock()
		_, running := s.tunnels[id]
		s.mu.Unlock()
		if !running {
			return id
		}
	}
}

// AddForward 创建一条转发定义并立即启动；监听端口已被占用时仍然创建，只是不启动。
func (s *Service) AddForward(request ForwardRequest) (Forward, error) {
	request, err := NormalizeForward(request)
	if err != nil {
		return Forward{}, err
	}
	profileID, err := s.forwardSourceProfileID(request.SourceID)
	if err != nil {
		return Forward{}, err
	}
	definition := ForwardConfig{
		ID:         s.nextForwardID(),
		Name:       request.Name,
		SourceID:   request.SourceID,
		Direction:  request.Direction,
		ListenHost: request.ListenHost,
		ListenPort: request.ListenPort,
		TargetHost: request.TargetHost,
		TargetPort: request.TargetPort,
	}
	return s.startForwardDefinition(definition, profileID, func(defs []ForwardConfig) []ForwardConfig {
		return append(defs, definition)
	})
}

// UpdateForward 用新参数替换一条转发定义并按新参数重启；
// 监听端口已被占用时仍然保存新定义，只是不启动。
func (s *Service) UpdateForward(id string, request ForwardRequest) (Forward, error) {
	id = strings.TrimSpace(id)
	if _, ok := s.forwardDefinition(id); !ok {
		return Forward{}, userError("errors.port.forwardNotFound")
	}
	request, err := NormalizeForward(request)
	if err != nil {
		return Forward{}, err
	}
	profileID, err := s.forwardSourceProfileID(request.SourceID)
	if err != nil {
		return Forward{}, err
	}
	definition := ForwardConfig{
		ID:         id,
		Name:       request.Name,
		SourceID:   request.SourceID,
		Direction:  request.Direction,
		ListenHost: request.ListenHost,
		ListenPort: request.ListenPort,
		TargetHost: request.TargetHost,
		TargetPort: request.TargetPort,
	}
	// 先停止旧隧道，避免旧监听占用新端口而被误判为端口已被占用。
	if err := s.StopForward(id); err != nil {
		return Forward{}, err
	}
	return s.startForwardDefinition(definition, profileID, func(defs []ForwardConfig) []ForwardConfig {
		result := make([]ForwardConfig, len(defs))
		for index, forward := range defs {
			if forward.ID == id {
				result[index] = definition
			} else {
				result[index] = forward
			}
		}
		return result
	})
}

// ReorderForwards 按给定 ID 顺序保存转发定义，用于列表拖动排序。
// 未出现在 ids 中的定义（例如并发新增）保持原有相对顺序追加在末尾，不丢弃任何定义。
func (s *Service) ReorderForwards(ids []string) error {
	if s == nil || s.store == nil {
		return userError("errors.common.configNotInitialized")
	}
	return s.persistForwards(func(defs []ForwardConfig) []ForwardConfig {
		byID := make(map[string]ForwardConfig, len(defs))
		for _, definition := range defs {
			byID[definition.ID] = definition
		}
		result := make([]ForwardConfig, 0, len(defs))
		placed := make(map[string]bool, len(defs))
		for _, id := range ids {
			id = strings.TrimSpace(id)
			definition, ok := byID[id]
			if !ok || placed[id] {
				continue
			}
			placed[id] = true
			result = append(result, definition)
		}
		for _, definition := range defs {
			if !placed[definition.ID] {
				result = append(result, definition)
			}
		}
		return result
	})
}

// StartForward 启动一条已持久化但未运行的转发（已停止或重连失败）。
func (s *Service) StartForward(id string) error {
	id = strings.TrimSpace(id)
	definition, ok := s.forwardDefinition(id)
	if !ok {
		return userError("errors.port.forwardNotFound")
	}
	profileID, err := s.forwardSourceProfileID(definition.SourceID)
	if err != nil {
		return err
	}
	s.mu.Lock()
	existing := s.tunnels[id]
	if existing != nil && existing.Status != "failed" {
		s.mu.Unlock()
		return nil
	}
	if existing != nil {
		delete(s.tunnels, id)
	}
	s.mu.Unlock()
	if existing != nil {
		existing.cancel()
	}
	t := newTunnel(definition, profileID)
	client, listener, err := s.openTunnel(t.ctx, t)
	if err != nil {
		t.cancel()
		return err
	}
	t.client, t.listener, t.Status = client, listener, "connected"
	s.mu.Lock()
	s.tunnels[id] = t
	s.mu.Unlock()
	go s.runTunnel(t)
	return nil
}

// listenError 标记监听端口绑定失败，与 SSH 连接失败区分开：
// 绑定失败可以在保留转发定义的前提下不启动，连接失败则视为整体失败。
// 远端（SSH）只返回“拒绝监听”，无法进一步区分是否端口被占用。
type listenError struct{ err error }

func (e *listenError) Error() string { return e.err.Error() }
func (e *listenError) Unwrap() error { return e.err }

func (s *Service) openTunnel(ctx context.Context, t *tunnel) (*ssh.Client, net.Listener, error) {
	client, err := s.dial(ctx, t.profileID)
	if err != nil {
		return nil, nil, err
	}
	address := net.JoinHostPort(t.ListenHost, strconv.Itoa(t.ListenPort))
	var listener net.Listener
	if t.Direction == "local" {
		listener, err = net.Listen("tcp", address)
	} else {
		listener, err = client.Listen("tcp", address)
	}
	if err != nil {
		client.Close()
		return nil, nil, &listenError{err: err}
	}
	return client, listener, nil
}

// listenUnavailable 判断监听端口是否不可用：本地端口已被占用，或远端拒绝监听。
func listenUnavailable(direction string, err error) bool {
	var failed *listenError
	if !errors.As(err, &failed) {
		return false
	}
	if direction == "local" {
		return errors.Is(failed.err, syscall.EADDRINUSE)
	}
	// 远端仅返回“拒绝监听”，最常见原因是端口已被占用。
	return true
}

// listenUnavailableReason 把监听失败转换成用户可见的多语言错误。
func listenUnavailableReason(definition ForwardConfig, err error) error {
	if errors.Is(err, syscall.EADDRINUSE) {
		return userErrorParams("errors.port.portInUse", map[string]any{
			"address": net.JoinHostPort(definition.ListenHost, strconv.Itoa(definition.ListenPort)),
		})
	}
	return userErrorCause("errors.port.listenDenied", err)
}

func relayPorts(inbound, outbound net.Conn) {
	defer inbound.Close()
	defer outbound.Close()
	var wg sync.WaitGroup
	wg.Add(2)
	copyOne := func(dst, src net.Conn) {
		defer wg.Done()
		_, _ = io.Copy(dst, src)
		if tcp, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = tcp.CloseWrite()
		} else {
			_ = dst.Close()
		}
	}
	go copyOne(outbound, inbound)
	go copyOne(inbound, outbound)
	wg.Wait()
}

func (s *Service) serveTunnel(t *tunnel, client *ssh.Client, listener net.Listener) {
	for {
		incoming, err := listener.Accept()
		if err != nil {
			return
		}
		go func() {
			address := net.JoinHostPort(t.TargetHost, strconv.Itoa(t.TargetPort))
			var target net.Conn
			var dialErr error
			if t.Direction == "local" {
				target, dialErr = client.Dial("tcp", address)
			} else {
				target, dialErr = (&net.Dialer{Timeout: 10 * time.Second}).DialContext(t.ctx, "tcp", address)
			}
			if dialErr != nil {
				incoming.Close()
				return
			}
			relayPorts(incoming, target)
		}()
	}
}

func watchSSHAlive(ctx context.Context, client *ssh.Client, done <-chan struct{}) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-done:
			return
		case <-ticker.C:
			reply := make(chan error, 1)
			go func() { _, _, err := client.SendRequest("keepalive@openssh.com", true, nil); reply <- err }()
			select {
			case err := <-reply:
				if err != nil {
					_ = client.Close()
					return
				}
			case <-time.After(10 * time.Second):
				_ = client.Close()
				return
			case <-ctx.Done():
				return
			case <-done:
				return
			}
		}
	}
}

func (s *Service) runTunnel(t *tunnel) {
	for {
		s.mu.Lock()
		client, listener := t.client, t.listener
		s.mu.Unlock()
		go s.serveTunnel(t, client, listener)
		watchDone := make(chan struct{})
		go watchSSHAlive(t.ctx, client, watchDone)
		wait := make(chan error, 1)
		go func() { wait <- client.Wait() }()
		select {
		case <-t.ctx.Done():
		case <-wait:
		}
		close(watchDone)
		_ = listener.Close()
		_ = client.Close()
		if t.ctx.Err() != nil {
			return
		}
		s.mu.Lock()
		t.Status = "reconnecting"
		t.Retries = 0
		t.client = nil
		t.listener = nil
		s.mu.Unlock()
		connected := false
		for retry := 1; retry <= 5; retry++ {
			delay := time.Second << (retry - 1)
			select {
			case <-t.ctx.Done():
				return
			case <-time.After(delay):
			}
			s.mu.Lock()
			t.Retries = retry
			s.mu.Unlock()
			newClient, newListener, err := s.openTunnel(t.ctx, t)
			if err != nil {
				s.mu.Lock()
				t.Error = err.Error()
				s.mu.Unlock()
				continue
			}
			s.mu.Lock()
			t.client, t.listener, t.Status, t.Error = newClient, newListener, "connected", ""
			s.mu.Unlock()
			connected = true
			break
		}
		if !connected {
			s.mu.Lock()
			t.Status = "failed"
			s.mu.Unlock()
			return
		}
	}
}

// configForwards 复制当前持久化的转发定义；无配置服务时返回空。
func (s *Service) configForwards() []ForwardConfig {
	if s == nil || s.store == nil {
		return nil
	}
	return append([]ForwardConfig(nil), s.store.PortForwards()...)
}

// GetForwards 返回所有持久化定义及其运行态；未运行的转发状态为 stopped。
func (s *Service) GetForwards() []Forward {
	definitions := s.configForwards()
	s.mu.Lock()
	defer s.mu.Unlock()
	result := make([]Forward, 0, len(definitions))
	for _, definition := range definitions {
		forward := Forward{
			ID:         definition.ID,
			Name:       definition.Name,
			SourceID:   definition.SourceID,
			Direction:  definition.Direction,
			ListenHost: definition.ListenHost,
			ListenPort: definition.ListenPort,
			TargetHost: definition.TargetHost,
			TargetPort: definition.TargetPort,
			Status:     "stopped",
		}
		if t := s.tunnels[definition.ID]; t != nil {
			forward.Status = t.Status
			forward.Retries = t.Retries
			forward.Error = t.Error
		}
		result = append(result, forward)
	}
	return result
}

// StopForward 断开运行中的隧道但保留定义，之后可通过 StartForward 再次启动。
func (s *Service) StopForward(id string) error {
	id = strings.TrimSpace(id)
	s.mu.Lock()
	t := s.tunnels[id]
	if t != nil {
		delete(s.tunnels, id)
	}
	s.mu.Unlock()
	if t == nil {
		if _, ok := s.forwardDefinition(id); !ok {
			return userError("errors.port.forwardNotFound")
		}
		return nil
	}
	t.cancel()
	s.mu.Lock()
	listener, client := t.listener, t.client
	s.mu.Unlock()
	if listener != nil {
		_ = listener.Close()
	}
	if client != nil {
		_ = client.Close()
	}
	return nil
}

// DeleteForward 先停止隧道，再从持久化定义中移除。
func (s *Service) DeleteForward(id string) error {
	id = strings.TrimSpace(id)
	if _, ok := s.forwardDefinition(id); !ok {
		return userError("errors.port.forwardNotFound")
	}
	if err := s.StopForward(id); err != nil {
		return err
	}
	return s.persistForwards(func(defs []ForwardConfig) []ForwardConfig {
		result := make([]ForwardConfig, 0, len(defs))
		for _, forward := range defs {
			if forward.ID != id {
				result = append(result, forward)
			}
		}
		return result
	})
}

// Shutdown 停止所有运行中的转发隧道。
func (s *Service) Shutdown() {
	s.mu.Lock()
	ids := make([]string, 0, len(s.tunnels))
	for id := range s.tunnels {
		ids = append(ids, id)
	}
	s.mu.Unlock()
	for _, id := range ids {
		_ = s.StopForward(id)
	}
}

// SyncForwardTunnels 停止定义已被外部删除或改写的隧道。转发自身的增删改由
// Service 显式处理，配置变更回调不应因此停掉仍在使用的其它隧道。
func (s *Service) SyncForwardTunnels(definitions []ForwardConfig) {
	byID := make(map[string]ForwardConfig, len(definitions))
	for _, definition := range definitions {
		byID[definition.ID] = definition
	}
	s.mu.Lock()
	stale := make([]string, 0, len(s.tunnels))
	for id, t := range s.tunnels {
		definition, ok := byID[id]
		if !ok || !t.matches(definition) {
			stale = append(stale, id)
		}
	}
	s.mu.Unlock()
	for _, id := range stale {
		_ = s.StopForward(id)
	}
}
