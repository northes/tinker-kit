package port

import (
	"context"

	"golang.org/x/crypto/ssh"
)

type Entry struct {
	Port     int    `json:"port"`
	Address  string `json:"address"`
	Protocol string `json:"protocol"`
	PID      int    `json:"pid"`
	Name     string `json:"name"`
	User     string `json:"user"`
	Path     string `json:"path"`
	// CommandLine 是完整 argv。内核 comm 只有可执行名（pm2 托管的 node 应用统一是 node），
	// 脚本路径、启动参数和进程标题只存在于这里。
	CommandLine string `json:"commandLine"`
	ParentPID   int    `json:"parentPID"`
	ParentPath  string `json:"parentPath"`
}

type Source struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Kind         string `json:"kind"`
	SSHProfileID string `json:"sshProfileID"`
}

type ForwardRequest struct {
	Name       string `json:"name"`
	SourceID   string `json:"sourceID"`
	Direction  string `json:"direction"`
	ListenHost string `json:"listenHost"`
	ListenPort int    `json:"listenPort"`
	TargetHost string `json:"targetHost"`
	TargetPort int    `json:"targetPort"`
}

type Forward struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	SourceID   string `json:"sourceID"`
	Direction  string `json:"direction"`
	ListenHost string `json:"listenHost"`
	ListenPort int    `json:"listenPort"`
	TargetHost string `json:"targetHost"`
	TargetPort int    `json:"targetPort"`
	Status     string `json:"status"`
	Retries    int    `json:"retries"`
	Error      string `json:"error,omitempty"`
}

// ForwardConfig 是转发定义（持久化部分）；运行态（状态、重试、错误）只存在于内存。
type ForwardConfig struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	SourceID   string `json:"sourceID"`
	Direction  string `json:"direction"`
	ListenHost string `json:"listenHost"`
	ListenPort int    `json:"listenPort"`
	TargetHost string `json:"targetHost"`
	TargetPort int    `json:"targetPort"`
}

// ColumnWidths 保存端口工具两张表格的列宽（px，按列定义顺序）。
type ColumnWidths struct {
	Ports    map[string][]int `json:"ports"`
	Forwards []int            `json:"forwards"`
}

// ConfigStore 提供端口模块所需的持久化配置读写能力，由上层注入以避免循环依赖。
type ConfigStore interface {
	PortSources() []Source
	PortForwardSources() []Source
	PortForwards() []ForwardConfig
	PortColumnWidths() ColumnWidths
	SSHProfileNames() map[string]string
	UpdatePortSources(fn func(sources []Source, profileNames map[string]string) ([]Source, error)) error
	UpdatePortForwardSources(fn func(sources []Source, profileNames map[string]string) ([]Source, error)) error
	UpdatePortForwards(mutate func([]ForwardConfig) []ForwardConfig) error
	UpdateColumnWidths(mutate func(ColumnWidths) ColumnWidths) error
}

// DialSSHFunc 根据 SSH 配置 ID 建立 SSH 客户端连接。
type DialSSHFunc func(ctx context.Context, profileID string) (*ssh.Client, error)

// Options 是创建 Service 时的依赖注入选项。
type Options struct {
	Store   ConfigStore
	DialSSH DialSSHFunc
}
