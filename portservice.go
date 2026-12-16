package main

import (
	"context"
	"errors"
	"reflect"
	"sync"

	"tinkerkit/internal/port"

	"golang.org/x/crypto/ssh"
)

// 以下类型别名保持 Wails 导出签名与 frontend/bindings 完全一致。
type PortEntry = port.Entry
type PortSource = port.Source
type PortForwardRequest = port.ForwardRequest
type PortForward = port.Forward
type PortForwardConfig = port.ForwardConfig

type PortService struct {
	config *ConfigService
	core   *port.Service
}

type portConfigStore struct {
	config *ConfigService
}

func (s *portConfigStore) PortSources() []port.Source {
	return s.config.Get().PortSources
}

func (s *portConfigStore) PortForwardSources() []port.Source {
	return s.config.Get().PortForwardSources
}

func (s *portConfigStore) PortForwards() []port.ForwardConfig {
	return s.config.Get().PortForwards
}

func (s *portConfigStore) PortColumnWidths() port.ColumnWidths {
	return toPortColumnWidths(s.config.Get().PortColumnWidths)
}

func (s *portConfigStore) SSHProfileNames() map[string]string {
	return sshProfileNameMap(s.config.GetSSHProfiles())
}

func (s *portConfigStore) UpdatePortSources(fn func(sources []port.Source, profileNames map[string]string) ([]port.Source, error)) error {
	return s.config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		next, err := fn(cfg.PortSources, sshProfileNameMap(cfg.SSHProfiles))
		if err != nil {
			return toPortMainError(err)
		}
		cfg.PortSources = next
		return nil
	})
}

func (s *portConfigStore) UpdatePortForwardSources(fn func(sources []port.Source, profileNames map[string]string) ([]port.Source, error)) error {
	return s.config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		next, err := fn(cfg.PortForwardSources, sshProfileNameMap(cfg.SSHProfiles))
		if err != nil {
			return toPortMainError(err)
		}
		cfg.PortForwardSources = next
		return nil
	})
}

func (s *portConfigStore) UpdatePortForwards(mutate func([]port.ForwardConfig) []port.ForwardConfig) error {
	return s.config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		cfg.PortForwards = mutate(cfg.PortForwards)
		return nil
	})
}

func (s *portConfigStore) UpdateColumnWidths(mutate func(port.ColumnWidths) port.ColumnWidths) error {
	return s.config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		cfg.PortColumnWidths = toMainColumnWidths(mutate(toPortColumnWidths(cfg.PortColumnWidths)))
		return nil
	})
}

func toPortColumnWidths(widths PortColumnWidths) port.ColumnWidths {
	return port.ColumnWidths{
		Ports:    widths.Ports,
		Forwards: widths.Forwards,
	}
}

func toMainColumnWidths(widths port.ColumnWidths) PortColumnWidths {
	return PortColumnWidths{
		Ports:    widths.Ports,
		Forwards: widths.Forwards,
	}
}

func toPortMainError(err error) error {
	if err == nil {
		return nil
	}
	var le *port.LocalizedError
	if errors.As(err, &le) {
		return &localizedError{
			Key:    le.Key,
			Params: le.Params,
			Detail: le.Detail,
			cause:  le.Cause,
		}
	}
	return err
}

// portConfigSnapshot 复制下一轮要比较的切片。配置更新可以就地改元素；
// 快照若和内存配置共用底层数组，改写会先落到快照上，比较就看不出变化。
func portConfigSnapshot(cfg Config) Config {
	cfg.SSHProfiles = copySSHProfiles(cfg.SSHProfiles)
	cfg.PortForwardSources = append([]PortSource(nil), cfg.PortForwardSources...)
	cfg.PortForwards = append([]PortForwardConfig(nil), cfg.PortForwards...)
	return cfg
}

func NewPortService(config *ConfigService) *PortService {
	var opts port.Options
	if config != nil {
		opts.Store = &portConfigStore{config: config}
		opts.DialSSH = func(ctx context.Context, profileID string) (*ssh.Client, error) {
			profiles := config.GetSSHProfiles()
			var matched *SSHProfile
			for i := range profiles {
				if profiles[i].ID == profileID {
					matched = &profiles[i]
					break
				}
			}
			if matched == nil {
				return nil, userError("errors.port.profileNotFound")
			}
			callback, err := newAppSSHHostKeyCallback(config.Get().Language)
			if err != nil {
				return nil, err
			}
			hops, err := sshConnectionChainHops(profiles, sshProfileToConnection(*matched), callback)
			if err != nil {
				return nil, err
			}
			return dialSSHChain(ctx, hops)
		}
	}
	core := port.NewService(opts)
	service := &PortService{config: config, core: core}
	if config != nil {
		previous := portConfigSnapshot(config.Get())
		var snapshotMu sync.Mutex
		config.setOnChange(func(current Config) {
			snapshotMu.Lock()
			// 占用的 PortSources 与隧道无关，变化时不停。转发来源或 SSH 配置一变，正在跑的隧道还指着旧连接，必须全部停掉。
			stopAll := !reflect.DeepEqual(previous.SSHProfiles, current.SSHProfiles) ||
				!reflect.DeepEqual(previous.PortForwardSources, current.PortForwardSources)
			forwardsChanged := !reflect.DeepEqual(previous.PortForwards, current.PortForwards)
			previous = portConfigSnapshot(current)
			snapshotMu.Unlock()
			if stopAll {
				service.shutdown()
				return
			}
			if forwardsChanged {
				service.syncForwardTunnels(current.PortForwards)
			}
		})
	}
	return service
}

func (s *PortService) ServiceName() string { return "PortService" }

func normalizePortSources(sources []PortSource, profileNames map[string]string) []PortSource {
	return port.NormalizeSources(sources, profileNames)
}

func normalizeForward(request PortForwardRequest) (PortForwardRequest, error) {
	normalized, err := port.NormalizeForward(request)
	return normalized, toPortMainError(err)
}

func normalizePortForwards(forwards []PortForwardConfig) []PortForwardConfig {
	return port.NormalizeForwards(forwards)
}

func normalizePortColumnWidths(widths PortColumnWidths, sources []PortSource) PortColumnWidths {
	return toMainColumnWidths(port.NormalizeHostColumnWidths(toPortColumnWidths(widths), sources))
}

func (s *PortService) GetPortSources() []PortSource {
	if s == nil || s.core == nil {
		return port.DefaultSources()
	}
	return s.core.GetPortSources()
}

func (s *PortService) SavePortSources(sources []PortSource) error {
	if s == nil || s.core == nil {
		return userError("errors.common.configNotInitialized")
	}
	return toPortMainError(s.core.SavePortSources(sources))
}

// GetForwardSources 返回端口转发自己的来源，不包括端口占用的来源。
func (s *PortService) GetForwardSources() []PortSource {
	if s == nil || s.core == nil {
		return port.DefaultSources()
	}
	return s.core.GetForwardSources()
}

// SaveForwardSources 保存转发来源。本机不可删，只接受引用现存 SSH 配置的来源；名称回退发生在随后的规范化里。
func (s *PortService) SaveForwardSources(sources []PortSource) error {
	if s == nil || s.core == nil {
		return userError("errors.common.configNotInitialized")
	}
	return toPortMainError(s.core.SaveForwardSources(sources))
}

// ListPorts 的 ctx 来自 Wails 绑定调用；前端取消时中断本地扫描或远端 SSH 会话。
func (s *PortService) ListPorts(ctx context.Context, profileID string) ([]PortEntry, error) {
	if s == nil || s.core == nil {
		return nil, userError("errors.port.configUnavailable")
	}
	entries, err := s.core.ListPorts(ctx, profileID)
	return entries, toPortMainError(err)
}

// GetColumnWidths 返回端口工具的列宽配置；无配置服务时返回空布局。
func (s *PortService) GetColumnWidths() PortColumnWidths {
	if s == nil || s.core == nil {
		return PortColumnWidths{Ports: map[string][]int{}}
	}
	return toMainColumnWidths(s.core.GetColumnWidths())
}

// SaveColumnWidths 合并保存列宽：Ports 按主机 ID 覆盖，未提交的主机保留原值。
func (s *PortService) SaveColumnWidths(widths PortColumnWidths) error {
	if s == nil || s.core == nil {
		return userError("errors.common.configNotInitialized")
	}
	return toPortMainError(s.core.SaveColumnWidths(toPortColumnWidths(widths)))
}

// AddForward 创建一条转发定义并立即启动；监听端口已被占用时仍然创建，只是不启动。
func (s *PortService) AddForward(request PortForwardRequest) (PortForward, error) {
	if s == nil || s.core == nil {
		return PortForward{}, userError("errors.common.configNotInitialized")
	}
	forward, err := s.core.AddForward(request)
	return forward, toPortMainError(err)
}

// UpdateForward 用新参数替换一条转发定义并按新参数重启；
// 监听端口已被占用时仍然保存新定义，只是不启动。
func (s *PortService) UpdateForward(id string, request PortForwardRequest) (PortForward, error) {
	if s == nil || s.core == nil {
		return PortForward{}, userError("errors.common.configNotInitialized")
	}
	forward, err := s.core.UpdateForward(id, request)
	return forward, toPortMainError(err)
}

// ReorderForwards 按给定 ID 顺序保存转发定义，用于列表拖动排序。
// 未出现在 ids 中的定义（例如并发新增）保持原有相对顺序追加在末尾，不丢弃任何定义。
func (s *PortService) ReorderForwards(ids []string) error {
	if s == nil || s.core == nil {
		return userError("errors.common.configNotInitialized")
	}
	return toPortMainError(s.core.ReorderForwards(ids))
}

// StartForward 启动一条已持久化但未运行的转发（已停止或重连失败）。
func (s *PortService) StartForward(id string) error {
	if s == nil || s.core == nil {
		return userError("errors.common.configNotInitialized")
	}
	return toPortMainError(s.core.StartForward(id))
}

// GetForwards 返回所有持久化定义及其运行态；未运行的转发状态为 stopped。
func (s *PortService) GetForwards() []PortForward {
	if s == nil || s.core == nil {
		return nil
	}
	return s.core.GetForwards()
}

// StopForward 断开运行中的隧道但保留定义，之后可通过 StartForward 再次启动。
func (s *PortService) StopForward(id string) error {
	if s == nil || s.core == nil {
		return userError("errors.common.configNotInitialized")
	}
	return toPortMainError(s.core.StopForward(id))
}

// DeleteForward 先停止隧道，再从持久化定义中移除。
func (s *PortService) DeleteForward(id string) error {
	if s == nil || s.core == nil {
		return userError("errors.common.configNotInitialized")
	}
	return toPortMainError(s.core.DeleteForward(id))
}

func (s *PortService) shutdown() {
	if s != nil && s.core != nil {
		s.core.Shutdown()
	}
}

func (s *PortService) syncForwardTunnels(definitions []PortForwardConfig) {
	if s != nil && s.core != nil {
		s.core.SyncForwardTunnels(definitions)
	}
}
