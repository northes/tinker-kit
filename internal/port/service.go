package port

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"
)

// Service 提供端口占用扫描与 SSH 端口转发核心引擎。
type Service struct {
	store   ConfigStore
	dialSSH DialSSHFunc
	mu      sync.Mutex
	tunnels map[string]*tunnel
	counter atomic.Uint64
}

// NewService 创建端口核心引擎实例。
func NewService(opts Options) *Service {
	return &Service{
		store:   opts.Store,
		dialSSH: opts.DialSSH,
		tunnels: make(map[string]*tunnel),
	}
}

func (s *Service) GetPortSources() []Source {
	if s == nil || s.store == nil {
		return DefaultSources()
	}
	return append([]Source(nil), s.store.PortSources()...)
}

func (s *Service) SavePortSources(sources []Source) error {
	if s == nil || s.store == nil {
		return userError("errors.common.configNotInitialized")
	}
	return s.store.UpdatePortSources(func(_ []Source, profileNames map[string]string) ([]Source, error) {
		return NormalizeSavedSources(sources, profileNames)
	})
}

// GetForwardSources 返回端口转发自己的来源，不包括端口占用的来源。
func (s *Service) GetForwardSources() []Source {
	if s == nil || s.store == nil {
		return DefaultSources()
	}
	return append([]Source(nil), s.store.PortForwardSources()...)
}

// SaveForwardSources 保存转发来源。本机不可删，只接受引用现存 SSH 配置的来源；名称回退发生在随后的规范化里。
func (s *Service) SaveForwardSources(sources []Source) error {
	if s == nil || s.store == nil {
		return userError("errors.common.configNotInitialized")
	}
	return s.store.UpdatePortForwardSources(func(_ []Source, profileNames map[string]string) ([]Source, error) {
		return NormalizeSavedSources(sources, profileNames)
	})
}

// GetColumnWidths 返回端口工具的列宽配置；无配置服务时返回空布局。
func (s *Service) GetColumnWidths() ColumnWidths {
	if s == nil || s.store == nil {
		return ColumnWidths{Ports: map[string][]int{}}
	}
	return s.store.PortColumnWidths()
}

// SaveColumnWidths 合并保存列宽：Ports 按主机 ID 覆盖，未提交的主机保留原值。
func (s *Service) SaveColumnWidths(widths ColumnWidths) error {
	if s == nil || s.store == nil {
		return userError("errors.common.configNotInitialized")
	}
	return s.store.UpdateColumnWidths(func(current ColumnWidths) ColumnWidths {
		ports := make(map[string][]int, len(current.Ports)+len(widths.Ports))
		for host, value := range current.Ports {
			ports[host] = value
		}
		for host, value := range widths.Ports {
			host = strings.TrimSpace(host)
			if host == "" {
				continue
			}
			ports[host] = append([]int(nil), value...)
		}
		forwards := current.Forwards
		if len(widths.Forwards) > 0 {
			forwards = append([]int(nil), widths.Forwards...)
		}
		return ColumnWidths{
			Ports:    ports,
			Forwards: forwards,
		}
	})
}

func (s *Service) sourceProfileID(id string) (string, error) {
	if s == nil || s.store == nil {
		return "", userError("errors.port.configUnavailable")
	}
	return sshProfileIDForSource(id, s.store.PortSources(), s.store.SSHProfileNames())
}

// forwardSourceProfileID 只在转发来源里找隧道主机。占用列表里的同名 SSH 不能用来启动，否则旧配置的悬空 sourceID 仍会连上。
func (s *Service) forwardSourceProfileID(id string) (string, error) {
	if s == nil || s.store == nil {
		return "", userError("errors.port.configUnavailable")
	}
	return sshProfileIDForSource(id, s.store.PortForwardSources(), s.store.SSHProfileNames())
}

func (s *Service) dial(ctx context.Context, profileID string) (*ssh.Client, error) {
	if s == nil || s.dialSSH == nil {
		return nil, userError("errors.port.configUnavailable")
	}
	dialCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	return s.dialSSH(dialCtx, profileID)
}
