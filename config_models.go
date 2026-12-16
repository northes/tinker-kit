package main

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
)

type Config struct {
	TrayMatchEnabled     bool     `json:"trayMatchEnabled"`
	TrayMatchTools       []string `json:"trayMatchTools"`
	AutoCheckUpdates     bool     `json:"autoCheckUpdates"`
	TaskConcurrency      int      `json:"taskConcurrency"`
	TaskChunkConcurrency int      `json:"taskChunkConcurrency"`
	TaskNotificationMode string   `json:"taskNotificationMode"`
	Language             string   `json:"language"`
	// TabCloseActivation 是关掉当前标签后激活哪一个：previous、next 或 recent。
	TabCloseActivation string `json:"tabCloseActivation"`
	// TabCloseButton 是关闭按钮可见方式：always、hover 或 never。
	TabCloseButton string `json:"tabCloseButton"`
	// ShowTabIcons 为真时，标签在名称左侧显示图标，全部标签使用同一档更宽的宽度。
	ShowTabIcons bool `json:"showTabIcons"`
	// TabWidthMode 是标签宽度方式：fixed 为固定宽度，auto 为随最长标题自适应。
	TabWidthMode string `json:"tabWidthMode"`
	// TabWidth 是标签的基础宽度像素；打开标签图标时实际宽度再 +20px。
	TabWidth     int                 `json:"tabWidth"`
	SidebarTools []SidebarToolConfig `json:"sidebarTools"`
	ThemeMode    string              `json:"themeMode"`
	LightTheme   string              `json:"lightTheme"`
	DarkTheme    string              `json:"darkTheme"`
	// WindowOpacity 是整窗背景透明度，整数百分比 30–100。只在 macOS 应用。
	WindowOpacity int `json:"windowOpacity"`
	// WindowBlur 为真时窗口背后是毛玻璃，为假时是清晰桌面。只在 macOS 应用。
	WindowBlur              bool                  `json:"windowBlur"`
	DiffClipboardTargetMode string                `json:"diffClipboardTargetMode"`
	CodeEditorFontSize      int                   `json:"codeEditorFontSize"`
	TimeResultOrder         []string              `json:"timeResultOrder"`
	HiddenTimeResults       []string              `json:"hiddenTimeResults"`
	TimeWeekStart           string                `json:"timeWeekStart"`
	NtpServers              []string              `json:"ntpServers"`
	NetworkTestSettings     NetworkTestSettings   `json:"networkTestSettings"`
	NetworkTestSources      []NetworkTestSource   `json:"networkTestSources"`
	JsonAutoFormatOnFill    bool                  `json:"jsonAutoFormatOnFill"`
	TextAlwaysShowSearch    bool                  `json:"textAlwaysShowSearch"`
	TextGeneratorSources    []TextGeneratorSource `json:"textGeneratorSources"`
	DockerCLIPath           string                `json:"dockerCLIPath"`
	ImageSources            []ImageSource         `json:"imageSources"`
	SSHProfiles             []SSHProfile          `json:"sshProfiles"`
	FileSources             []FileSource          `json:"fileSources"`
	ServiceTargets          []ServiceTarget       `json:"serviceTargets"`
	ServiceLogHighlight     bool                  `json:"serviceLogHighlightLevels"`
	ServiceLogCollapseLines int                   `json:"serviceLogCollapseLines"`
	PortSources             []PortSource          `json:"portSources"`
	// PortForwardSources 是端口转发自己的来源。与占用的 PortSources 分开，旧配置缺这个字段时只有本机。
	PortForwardSources []PortSource        `json:"portForwardSources"`
	PortForwards       []PortForwardConfig `json:"portForwards"`
	PortColumnWidths   PortColumnWidths    `json:"portColumnWidths"`
}

// PortColumnWidths 保存端口工具两张表格的列宽（px，按列定义顺序）。
// Ports 按主机（PortSource ID）分别保存，Forwards 对应不分主机的端口转发表。
type PortColumnWidths struct {
	Ports    map[string][]int `json:"ports"`
	Forwards []int            `json:"forwards"`
}

type SidebarToolConfig struct {
	ID      string `json:"id"`
	Enabled bool   `json:"enabled"`
}

// NetworkTestSettings 保存网络测试工具当前使用的请求、超时和高级选项。
type NetworkTestSettings struct {
	Payload        string `json:"payload"`
	TimeoutSeconds int    `json:"timeoutSeconds"`
	SkipTLSVerify  bool   `json:"skipTLSVerify"`
	MaxRedirects   int    `json:"maxRedirects"`
	Method         string `json:"method"`
	Headers        string `json:"headers"`
	Body           string `json:"body"`
	HasBody        bool   `json:"hasBody"`
	UserAgent      string `json:"userAgent"`
	ProxyType      string `json:"proxyType"`
	ProxyAddress   string `json:"proxyAddress"`
	DNSMode        string `json:"dnsMode"`
	DNSAddress     string `json:"dnsAddress"`
	InterfaceName  string `json:"interfaceName"`
}

// NetworkTestSource 是网络测试工具自己的执行来源；SSH 凭据只引用全局 SSHProfile。
type NetworkTestSource struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Kind         string `json:"kind"`
	SSHProfileID string `json:"sshProfileID"`
}

func defaultNetworkTestSettings() NetworkTestSettings {
	return NetworkTestSettings{
		Payload:        "ping",
		TimeoutSeconds: 30,
		MaxRedirects:   10,
		Method:         "GET",
		// UserAgent 留空表示使用工具默认的标识（defaultNetworkTestUserAgent）：不把默认值复制进
		// 配置，将来默认值变化时已保存的设置不会把它固定住。
		DNSMode: "system",
	}
}

// 服务日志折叠行数：单条日志渲染超过该行数时折叠，可在日志高级设置里选择或输入。
const (
	defaultServiceLogCollapseLines = 5
	minServiceLogCollapseLines     = 1
	maxServiceLogCollapseLines     = 200
)

var defaultSidebarToolIDs = []string{"json", "time-convert", "date-calculator", "real-time", "text", "base64", "jwt", "url", "qrcode", "image", "audio-convert", "diff", "text-generator", "image-manager", "ssh-files", "service-manager", "ports", "port-forwards", "network-test"}

type TextGeneratorSource struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Content string `json:"content"`
	Mode    string `json:"mode"`
}

type ImageSource struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Kind         string `json:"kind"`
	SSHProfileID string `json:"sshProfileID"`
	// DockerCommand 是 SSH 来源上远端 docker 的可选命令前缀；留空则探测登录 shell PATH。
	DockerCommand     string `json:"dockerCommand"`
	SudoPassword      string `json:"sudoPassword"`
	SSHHost           string `json:"-"`
	SSHPort           int    `json:"-"`
	SSHUsername       string `json:"-"`
	SSHPassword       string `json:"-"`
	SSHPrivateKey     string `json:"-"`
	SSHPrivateKeyPath string `json:"-"`
	SSHKeyPassphrase  string `json:"-"`
	// SSHJump 是已展开的跳板机链（最外层在前），连接时先经这些主机转发。
	SSHJump              []SSHConnection `json:"-"`
	RegistryURL          string          `json:"registryURL"`
	RegistryUsername     string          `json:"registryUsername"`
	RegistryPassword     string          `json:"registryPassword"`
	RegistryTransport    string          `json:"registryTransport"`
	RegistryCAPath       string          `json:"registryCAPath"`
	RegistryCAPEM        string          `json:"registryCAPEM"`
	RegistryRepositories []string        `json:"registryRepositories,omitempty"`
	// transportInferred 标记由镜像引用反推、没有用户声明传输模式的来源。
	// 这类来源不强制 scheme，交给库先试 https、失败再回退 http。
	transportInferred bool
}

// SSHProfile 是应用全局复用的 SSH 连接配置。JumpProfileID 指向另一条配置，
// 表示该配置只经那台机器可达；跳板机自身的连接参数与认证仍保存在被引用配置里。
type SSHProfile struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Origin          string `json:"origin"`
	OriginAlias     string `json:"originAlias"`
	Host            string `json:"host"`
	Port            int    `json:"port"`
	Username        string `json:"username"`
	Password        string `json:"password"`
	PrivateKey      string `json:"privateKey"`
	PrivateKeyPath  string `json:"privateKeyPath"`
	KeyPassphrase   string `json:"keyPassphrase"`
	JumpProfileID   string `json:"jumpProfileID"`
	OriginUpdatedAt string `json:"originUpdatedAt"`
}

// SSHConnection 是一次 SSH 拨号的连接参数，也是跳板机链每一跳的单位。
// 文件源只引用 SSH 配置 ID，避免重复保存凭据。
type SSHConnection struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Mode           string `json:"mode"`
	Alias          string `json:"alias"`
	Host           string `json:"host"`
	Port           int    `json:"port"`
	Username       string `json:"username"`
	Password       string `json:"password"`
	PrivateKey     string `json:"privateKey"`
	PrivateKeyPath string `json:"privateKeyPath"`
	KeyPassphrase  string `json:"keyPassphrase"`
	JumpProfileID  string `json:"jumpProfileID"`
}

// FileSource 是 SSH 文件管理中的可浏览源；同一连接可被多个源引用。
type FileSource struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	SSHProfileID  string   `json:"sshProfileID"`
	DefaultPath   string   `json:"defaultPath"`
	FavoritePaths []string `json:"favoritePaths,omitempty"`
}

const localImageSourceID = "local"

const (
	defaultWindowOpacity = 100
	minWindowOpacity     = 30
	maxWindowOpacity     = 100
)

// tabWidthOptions 是标签固定宽度的合法档位（基础像素，不含图标额外增加的 20px）。
var tabWidthOptions = []int{112, 128, 148, 168, 196}

const appDataDirName = "TinkerKit"

func defaultImageSources() []ImageSource {
	return []ImageSource{{ID: localImageSourceID, Name: "本机", Kind: "local"}}
}

func defaultServiceTargets() []ServiceTarget {
	return []ServiceTarget{{ID: "local", Name: "本机", Kind: "local"}}
}

func defaultPortSources() []PortSource {
	return []PortSource{{ID: "local", Name: "本机", Kind: "local"}}
}

func defaultSidebarTools() []SidebarToolConfig {
	tools := make([]SidebarToolConfig, 0, len(defaultSidebarToolIDs))
	for _, id := range defaultSidebarToolIDs {
		tools = append(tools, SidebarToolConfig{ID: id, Enabled: true})
	}
	return tools
}

// insertPortForwardsToolAfterPorts 把缺失的端口转发插到端口占用后面。
// 缺失工具默认追加到末尾；这个工具要跟着用户已经排好的 ports，不能因为后加就掉到列表尾部。
func insertPortForwardsToolAfterPorts(tools []SidebarToolConfig) []SidebarToolConfig {
	inserted := make([]SidebarToolConfig, 0, len(tools)+1)
	for _, tool := range tools {
		inserted = append(inserted, tool)
		if tool.ID == "ports" {
			inserted = append(inserted, SidebarToolConfig{ID: "port-forwards", Enabled: true})
		}
	}
	return inserted
}

func defaultConfig() Config {
	return Config{TrayMatchEnabled: true, TrayMatchTools: []string{"json", "time-convert", "text", "base64", "diff", "jwt", "url"}, AutoCheckUpdates: true, TaskConcurrency: 4, TaskChunkConcurrency: 4, TaskNotificationMode: "unfocused", Language: "zh-CN", TabCloseActivation: "recent", TabCloseButton: "always", ShowTabIcons: false, TabWidthMode: "fixed", TabWidth: 128, SidebarTools: defaultSidebarTools(), ThemeMode: "dark", LightTheme: "default-light", DarkTheme: "default-dark", WindowOpacity: defaultWindowOpacity, WindowBlur: true, DiffClipboardTargetMode: "alternate", CodeEditorFontSize: 16, TimeResultOrder: []string{"local", "dateTime", "dateOnly", "timeOnly", "zonedIso8601", "rfc3339", "utc", "compact", "underscore", "unixSeconds", "unixMilliseconds", "unixNanoseconds"}, TimeWeekStart: "monday", NtpServers: defaultNtpServers(), NetworkTestSettings: defaultNetworkTestSettings(), NetworkTestSources: defaultNetworkTestSources(), JsonAutoFormatOnFill: true, ImageSources: defaultImageSources(), SSHProfiles: []SSHProfile{}, FileSources: []FileSource{}, ServiceTargets: defaultServiceTargets(), ServiceLogHighlight: true, ServiceLogCollapseLines: defaultServiceLogCollapseLines, PortSources: defaultPortSources(), PortForwardSources: defaultPortSources(), PortForwards: []PortForwardConfig{}, PortColumnWidths: PortColumnWidths{Ports: map[string][]int{}}}
}

func userConfigBaseDir() string {
	if dir, err := os.UserConfigDir(); err == nil {
		return dir
	}
	return os.TempDir()
}

func appDataDir() string { return filepath.Join(userConfigBaseDir(), appDataDirName) }

func configPath() string { return filepath.Join(appDataDir(), "config.json") }

func cloneConfig(cfg Config) Config {
	cfg.TrayMatchTools = slices.Clone(cfg.TrayMatchTools)
	cfg.SidebarTools = slices.Clone(cfg.SidebarTools)
	cfg.TimeResultOrder = slices.Clone(cfg.TimeResultOrder)
	cfg.HiddenTimeResults = slices.Clone(cfg.HiddenTimeResults)
	cfg.NtpServers = slices.Clone(cfg.NtpServers)
	cfg.NetworkTestSources = slices.Clone(cfg.NetworkTestSources)
	cfg.TextGeneratorSources = slices.Clone(cfg.TextGeneratorSources)
	cfg.ImageSources = slices.Clone(cfg.ImageSources)
	cfg.SSHProfiles = slices.Clone(cfg.SSHProfiles)
	cfg.FileSources = slices.Clone(cfg.FileSources)
	cfg.ServiceTargets = slices.Clone(cfg.ServiceTargets)
	cfg.PortSources = slices.Clone(cfg.PortSources)
	cfg.PortForwardSources = slices.Clone(cfg.PortForwardSources)
	cfg.PortForwards = slices.Clone(cfg.PortForwards)
	cfg.PortColumnWidths.Forwards = slices.Clone(cfg.PortColumnWidths.Forwards)
	if cfg.PortColumnWidths.Ports != nil {
		ports := make(map[string][]int, len(cfg.PortColumnWidths.Ports))
		for k, v := range cfg.PortColumnWidths.Ports {
			ports[k] = slices.Clone(v)
		}
		cfg.PortColumnWidths.Ports = ports
	}
	return cfg
}

func absInt(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

func stringSlicesEqual(a []string, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// imageSourcesEqual 逐字段比较镜像来源；带跳板机链的来源含切片字段，无法直接比较。
func imageSourcesEqual(a []ImageSource, b []ImageSource) bool {
	return reflect.DeepEqual(a, b)
}

func validConfigValue(value string, maxLength int) bool {
	if value == "" || len(value) > maxLength {
		return false
	}
	for _, r := range value {
		if r == '\x00' || r == '\n' || r == '\r' || r == '\t' || r == ' ' || r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func validTextValue(value string, maxLength int) bool {
	if value == "" || len(value) > maxLength {
		return false
	}
	for _, r := range value {
		if r == '\x00' || r == '\n' || r == '\r' || r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func validSecretValue(value string, maxLength int) bool {
	if len(value) > maxLength {
		return false
	}
	return !strings.ContainsRune(value, '\x00')
}
