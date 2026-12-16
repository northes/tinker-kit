package servicemanager

import (
	"context"
	"io"
	"time"
)

const (
	serviceCommandTimeout = 20 * time.Second
	serviceSizeTimeout    = 2 * time.Minute
	serviceUpdateTimeout  = 10 * time.Minute
	serviceLogBufferBytes = 20 << 20
	serviceLogTotalBytes  = 64 << 20
	serviceLogMaxActive   = 16
	serviceLogTail        = 500
	remoteEnvProbeTimeout = 8 * time.Second
	remoteEnvTTL          = 10 * time.Minute

	serviceMetricTimeout   = 25 * time.Second
	serviceMetricInterval  = 5 * time.Second
	serviceMetricRetention = 24 * time.Hour
	metricHostParseError   = "metric-host-parse-failed"
)

// remoteCommandNames 是需要通过远端环境解析的命令。这些命令可能只存在于
// 交互式登录 shell 的 PATH 中（典型是 nvm/volta 等版本管理器），非交互式
// SSH 会话默认 PATH 找不到它们。
var remoteCommandNames = []string{"docker", "docker-compose", "pm2", "systemctl", "journalctl"}

type ServiceTarget struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Kind         string `json:"kind"`
	SSHProfileID string `json:"sshProfileID,omitempty"`
}

type ServiceRuntimeStatus struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
}

type DockerContainer struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Image          string            `json:"image"`
	Status         string            `json:"status"`
	Running        bool              `json:"running"`
	CreatedAt      string            `json:"createdAt"`
	Ports          []string          `json:"ports"`
	Labels         map[string]string `json:"labels"`
	ComposeProject string            `json:"composeProject,omitempty"`
	ComposeService string            `json:"composeService,omitempty"`
}

type DockerComposeGroup struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Containers []DockerContainer `json:"containers"`
}

type PM2Process struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Status      string  `json:"status"`
	PID         int     `json:"pid"`
	Restarts    int     `json:"restarts"`
	Uptime      int64   `json:"uptime"`
	CPU         float64 `json:"cpu"`
	Memory      int64   `json:"memory"`
	Script      string  `json:"script"`
	CWD         string  `json:"cwd"`
	Interpreter string  `json:"interpreter"`
}

type SystemdUnit struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	LoadState    string `json:"loadState"`
	ActiveState  string `json:"activeState"`
	SubState     string `json:"subState"`
	Scope        string `json:"scope"`
	ExecStart    string `json:"execStart"`
	FragmentPath string `json:"fragmentPath"`
}

type ServiceInventory struct {
	Target        ServiceTarget        `json:"target"`
	Docker        ServiceRuntimeStatus `json:"docker"`
	PM2           ServiceRuntimeStatus `json:"pm2"`
	Systemd       ServiceRuntimeStatus `json:"systemd"`
	SystemdSystem ServiceRuntimeStatus `json:"systemdSystem"`
	SystemdUser   ServiceRuntimeStatus `json:"systemdUser"`
	DockerGroups  []DockerComposeGroup `json:"dockerGroups"`
	Containers    []DockerContainer    `json:"containers"`
	PM2Processes  []PM2Process         `json:"pm2Processes"`
	SystemUnits   []SystemdUnit        `json:"systemUnits"`
}

type ServiceResourceRef struct {
	Runtime string `json:"runtime"`
	ID      string `json:"id"`
	Scope   string `json:"scope,omitempty"`
	Name    string `json:"name,omitempty"`
	Group   string `json:"group,omitempty"`
}

type ServiceActionRequest struct {
	TargetID string             `json:"targetID"`
	Resource ServiceResourceRef `json:"resource"`
	Action   string             `json:"action"`
}

type ServiceActionItemResult struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Error string `json:"error,omitempty"`
}

type ServiceActionResult struct {
	Succeeded []ServiceActionItemResult `json:"succeeded"`
	Failed    []ServiceActionItemResult `json:"failed"`
}

type DockerContainerDetail struct {
	Container     DockerContainer `json:"container"`
	Command       []string        `json:"command"`
	Entrypoint    []string        `json:"entrypoint"`
	Mounts        []string        `json:"mounts"`
	Networks      []string        `json:"networks"`
	RestartPolicy string          `json:"restartPolicy"`
}

type DockerContainerMountSize struct {
	Type        string `json:"type"`
	Name        string `json:"name,omitempty"`
	Source      string `json:"source"`
	Destination string `json:"destination"`
	Size        int64  `json:"size"`
	Available   bool   `json:"available"`
}

type DockerContainerSize struct {
	Total     int64                      `json:"total"`
	Container int64                      `json:"container"`
	Mounts    []DockerContainerMountSize `json:"mounts"`
	Complete  bool                       `json:"complete"`
}

type PM2ProcessDetail struct {
	Process PM2Process `json:"process"`
}

type SystemdUnitDetail struct {
	Unit         SystemdUnit `json:"unit"`
	MainPID      int         `json:"mainPID"`
	ExecStart    string      `json:"execStart"`
	FragmentPath string      `json:"fragmentPath"`
}

type ServiceLogLine struct {
	Sequence   uint64 `json:"sequence"`
	MonitorID  string `json:"monitorID"`
	Runtime    string `json:"runtime"`
	ResourceID string `json:"resourceID"`
	Name       string `json:"name"`
	Timestamp  string `json:"timestamp,omitempty"`
	ReceivedAt string `json:"receivedAt"`
	Stream     string `json:"stream"`
	Text       string `json:"text"`
}

type LogMonitor struct {
	ID        string             `json:"id"`
	TargetID  string             `json:"targetID"`
	Resource  ServiceResourceRef `json:"resource"`
	State     string             `json:"state"`
	Error     string             `json:"error,omitempty"`
	Truncated bool               `json:"truncated"`
}

type StartLogMonitorsRequest struct {
	TargetID  string               `json:"targetID"`
	Resources []ServiceResourceRef `json:"resources"`
}

type ServiceLogFilter struct {
	WholeWord     bool     `json:"wholeWord"`
	Query         string   `json:"query"`
	Regex         bool     `json:"regex"`
	CaseSensitive bool     `json:"caseSensitive"`
	Streams       []string `json:"streams"`
}

type QueryLogBufferRequest struct {
	MonitorIDs []string         `json:"monitorIDs"`
	Filter     ServiceLogFilter `json:"filter"`
	Limit      int              `json:"limit,omitempty"`
}

type ServiceLogSnapshot struct {
	HighlightPatterns map[string]string `json:"highlightPatterns"`
	HighlightPattern  string            `json:"highlightPattern"`
	Lines             []ServiceLogLine  `json:"lines"`
	MaxSequence       uint64            `json:"maxSequence"`
	Truncated         bool              `json:"truncated"`
}

type serviceLogEvent struct {
	Lines []ServiceLogLine `json:"lines"`
}

type ServiceMetricAvailability struct {
	CPU     string `json:"cpu"`
	Memory  string `json:"memory"`
	Network string `json:"network"`
	Disk    string `json:"disk"`
}

type ServiceMetricSample struct {
	TargetID       string                    `json:"targetID"`
	TargetName     string                    `json:"targetName"`
	Kind           string                    `json:"kind"`
	Runtime        string                    `json:"runtime"`
	ID             string                    `json:"id"`
	Name           string                    `json:"name"`
	Group          string                    `json:"group,omitempty"`
	Status         string                    `json:"status,omitempty"`
	CPUCores       int                       `json:"cpuCores"`
	CPUPercent     *float64                  `json:"cpuPercent,omitempty"`
	CPUTimeNS      *float64                  `json:"cpuTimeNS,omitempty"`
	MemoryBytes    *float64                  `json:"memoryBytes,omitempty"`
	MemoryLimit    *float64                  `json:"memoryLimit,omitempty"`
	NetworkRxBytes *float64                  `json:"networkRxBytes,omitempty"`
	NetworkTxBytes *float64                  `json:"networkTxBytes,omitempty"`
	DiskReadBytes  *float64                  `json:"diskReadBytes,omitempty"`
	DiskWriteBytes *float64                  `json:"diskWriteBytes,omitempty"`
	Availability   ServiceMetricAvailability `json:"availability"`
	Partial        bool                      `json:"partial,omitempty"`
}

type ServiceMetricSnapshot struct {
	Target    ServiceTarget         `json:"target"`
	Timestamp string                `json:"timestamp"`
	Samples   []ServiceMetricSample `json:"samples"`
	Errors    map[string]string     `json:"errors"`
	Error     string                `json:"error,omitempty"`
}

// ServiceMetricTrendPoint 是后端换算后的趋势点：CPU 与网络/磁盘速率都已按相邻采样算好，
// 前端只按时间序列绘制，不再自己维护上一次采样。
type ServiceMetricTrendPoint struct {
	Key         string   `json:"key"`
	Sequence    uint64   `json:"sequence"`
	Timestamp   int64    `json:"timestamp"`
	CPU         *float64 `json:"cpu,omitempty"`
	Memory      *float64 `json:"memory,omitempty"`
	MemoryLimit *float64 `json:"memoryLimit,omitempty"`
	NetworkRx   *float64 `json:"networkRx,omitempty"`
	NetworkTx   *float64 `json:"networkTx,omitempty"`
	DiskRead    *float64 `json:"diskRead,omitempty"`
	DiskWrite   *float64 `json:"diskWrite,omitempty"`
}

// ServiceMetricTrend 是一次趋势拉取的返回：Snapshots 为每个目标的最新快照（表格与错误展示），
// Points 为序列号大于请求游标的增量点。
type ServiceMetricTrend struct {
	Running   bool                      `json:"running"`
	Sequence  uint64                    `json:"sequence"`
	Snapshots []ServiceMetricSnapshot   `json:"snapshots"`
	Points    []ServiceMetricTrendPoint `json:"points"`
}

// TargetSource 描述目标主机的连接抽象，由根包根据 ConfigService/SSHProfile 解析后注入。
type TargetSource struct {
	ID          string
	Name        string
	Kind        string
	SSHHost     string
	SSHPort     int
	SSHUsername string
	Raw         any
}

// RemoteCommandEnv 表示远端交互式环境探测到的 PATH 与可用命令集合。
type RemoteCommandEnv struct {
	Path     string
	Commands map[string]bool
	Resolved time.Time
}

// LogHighlightTerm 描述日志表达式中的高亮词条及其作用域。
type LogHighlightTerm struct {
	Value  string
	Scopes []string
}

// Dependencies 定义 internal/servicemanager 所需的外部能力，由根包注入以避免反向依赖。
type Dependencies struct {
	DefaultServiceTargets func() []ServiceTarget
	GetServiceTargets     func() []ServiceTarget
	SaveServiceTargets    func(targets []ServiceTarget) error
	ResolveTarget         func(targetID string) (ServiceTarget, TargetSource, string, error)

	UserError            func(key string) error
	UserErrorParams      func(key string, params map[string]any) error
	UserErrorParamsCause func(key string, params map[string]any, cause error) error

	ShellQuote                 func(value string) string
	ShellJoin                  func(args []string) string
	ProbeRemoteCommandEnv      func(ctx context.Context, rawSource any, commandNames []string, language string) (RemoteCommandEnv, error)
	RunAuthenticatedSSHLine    func(ctx context.Context, rawSource any, label, language, commandLine string) ([]byte, error)
	RunAuthenticatedSSHStream  func(ctx context.Context, rawSource any, label, language, commandLine string, writer io.Writer) error
	ParseDockerImageSize       func(value string) int64
	CompileLogExpression       func(f ServiceLogFilter) (func(ServiceLogLine) bool, []LogHighlightTerm, error)
	LogHighlightPattern        func(terms []string, wholeWord bool) string
}
