package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/wailsapp/wails/v3/pkg/application"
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
	JsonAutoFormatOnFill bool `json:"jsonAutoFormatOnFill"`
	TextAlwaysShowSearch bool `json:"textAlwaysShowSearch"`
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
	SSHJump           []SSHConnection `json:"-"`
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

func normalizeThemeID(theme string, defaultID string) string {
	if theme != defaultID {
		return defaultID
	}
	return theme
}

const (
	defaultWindowOpacity = 100
	minWindowOpacity     = 30
	maxWindowOpacity     = 100
)

// tabWidthOptions 是标签固定宽度的合法档位（基础像素，不含图标额外增加的 20px）。
var tabWidthOptions = []int{112, 128, 148, 168, 196}

// normalizeTabWidth 把标签宽度归到最近的合法档位。非正数按最小档位处理。
func normalizeTabWidth(value int) int {
	nearest := tabWidthOptions[0]
	for _, option := range tabWidthOptions[1:] {
		if absInt(value-option) < absInt(value-nearest) {
			nearest = option
		}
	}
	return nearest
}

func absInt(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

// normalizeWindowOpacity 把透明度收到 30–100。缺字段不会走到这里：读取时先填入 defaultConfig 的 100。
func normalizeWindowOpacity(value int) int {
	if value < minWindowOpacity {
		return minWindowOpacity
	}
	if value > maxWindowOpacity {
		return maxWindowOpacity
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

func normalizeRegistryURL(value string) (string, bool) {
	value = strings.TrimSpace(value)
	u, err := url.Parse(value)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	if u.Path != "" && u.Path != "/" {
		return "", false
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), true
}

// validateRegistryCustomCA 只检查自定义 CA 的形状：路径不读盘，PEM 只确认能存进配置。
func validateRegistryCustomCA(source ImageSource) error {
	if source.RegistryCAPath == "" && source.RegistryCAPEM == "" {
		return userError("errors.config.registryCustomCARequired")
	}
	if source.RegistryCAPath != "" && (!validPathValue(source.RegistryCAPath, 4096) || strings.HasPrefix(source.RegistryCAPath, "-")) {
		return userError("errors.config.registryCAPathInvalid")
	}
	if source.RegistryCAPEM != "" && (!utf8.ValidString(source.RegistryCAPEM) || !validSecretValue(source.RegistryCAPEM, 1<<20)) {
		return userError("errors.config.registryCAPEMInvalid")
	}
	return nil
}

func validImageSourceID(value string) bool {
	if prefix, suffix, ok := strings.Cut(value, ":"); ok {
		if suffix == "" || (prefix != "ssh" && prefix != "registry") {
			return false
		}
		if prefix == "ssh" {
			return validSSHHost(suffix)
		}
		return validSourceSuffix(suffix)
	}
	if !validConfigValue(value, 64) {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			continue
		}
		return false
	}
	return true
}

func validSourceSuffix(value string) bool {
	if !validConfigValue(value, 60) {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || strings.ContainsRune("-_.", r) {
			continue
		}
		return false
	}
	return true
}

// normalizeImageSource 规范化单个镜像来源并判断其合法性，是来源校验/规范化的唯一权威，
// 供批量 normalizeImageSources 与 Save 的提交验证共用。seen 用于跨来源去重（成功时写入），
// hasLocal 用于本地来源追踪（Save 校验时传 nil）。无法合法化的来源返回非 nil error。
func normalizeImageSource(
	source ImageSource,
	seen map[string]bool,
	hasLocal *bool,
	sshProfileNames map[string]string,
) (ImageSource, error) {
	source.ID = strings.TrimSpace(source.ID)
	source.Name = strings.TrimSpace(source.Name)
	source.Kind = strings.TrimSpace(strings.ToLower(source.Kind))
	source.SSHProfileID = strings.TrimSpace(source.SSHProfileID)
	source.SSHHost = strings.TrimSpace(source.SSHHost)
	source.SSHUsername = strings.TrimSpace(source.SSHUsername)
	source.RegistryURL = strings.TrimSpace(source.RegistryURL)
	source.RegistryUsername = strings.TrimSpace(source.RegistryUsername)
	source.RegistryTransport = strings.TrimSpace(source.RegistryTransport)
	source.RegistryCAPath = strings.TrimSpace(source.RegistryCAPath)
	source.RegistryCAPEM = strings.TrimSpace(source.RegistryCAPEM)
	if source.Kind == "" && (source.ID == "" || source.ID == localImageSourceID) {
		source.Kind = "local"
	}
	switch source.Kind {
	case "local":
		if source.ID != localImageSourceID {
			return ImageSource{}, userError("errors.config.localImageSourceIDInvalid")
		}
		if seen[source.ID] {
			return ImageSource{}, userErrorParams("errors.config.imageSourceIDDuplicate", map[string]any{"id": source.ID})
		}
		if source.Name == "" {
			source.Name = "本机"
		}
		if !validTextValue(source.Name, 128) {
			return ImageSource{}, userError("errors.config.localImageSourceNameInvalid")
		}
		source.SSHHost = ""
		source.SSHPort = 0
		source.SSHUsername = ""
		source.SSHPassword = ""
		source.SSHPrivateKey = ""
		source.SSHPrivateKeyPath = ""
		source.SSHKeyPassphrase = ""
		source.SSHProfileID = ""
		source.RegistryURL = ""
		source.RegistryUsername = ""
		source.RegistryPassword = ""
		source.RegistryTransport = ""
		source.RegistryCAPath = ""
		source.RegistryCAPEM = ""
		source.RegistryRepositories = nil
		source.DockerCommand = ""
		source.SudoPassword = ""
		if hasLocal != nil {
			*hasLocal = true
		}
	case "ssh":
		if source.ID == localImageSourceID {
			return ImageSource{}, userError("errors.config.sshImageSourceIDForbiddenLocal")
		}
		if !validImageSourceID(source.ID) {
			return ImageSource{}, userError("errors.config.sshImageSourceIDInvalid")
		}
		if seen[source.ID] {
			return ImageSource{}, userErrorParams("errors.config.imageSourceIDDuplicate", map[string]any{"id": source.ID})
		}
		prefix, err := imageSSHCommandPrefix(source)
		if err != nil {
			return ImageSource{}, err
		}
		source.DockerCommand = strings.Join(prefix, " ")
		if source.SSHProfileID != "" {
			if !validConfigValue(source.SSHProfileID, 128) {
				return ImageSource{}, userError("errors.config.sshProfileIDInvalid")
			}
			if source.Name == "" {
				if name := sshProfileNames[source.SSHProfileID]; name != "" {
					source.Name = name
				} else {
					source.Name = source.SSHProfileID
				}
			}
			if !validTextValue(source.Name, 128) {
				return ImageSource{}, userError("errors.config.sshImageSourceNameInvalid")
			}
			source.SSHHost = ""
			source.SSHPort = 0
			source.SSHUsername = ""
			source.SSHPassword = ""
			source.SSHPrivateKey = ""
			source.SSHPrivateKeyPath = ""
			source.SSHKeyPassphrase = ""
			source.RegistryURL = ""
			source.RegistryUsername = ""
			source.RegistryPassword = ""
			source.RegistryTransport = ""
			source.RegistryCAPath = ""
			source.RegistryCAPEM = ""
			source.RegistryRepositories = nil
			break
		}
		// SSH 来源必须引用 SSHProfiles；未绑定配置的来源不保留。
		if !validSSHHost(source.SSHHost) {
			return ImageSource{}, userError("errors.config.sshHostInvalid")
		}
		if source.SSHPort < 0 || source.SSHPort > 65535 {
			return ImageSource{}, userError("errors.config.sshPortOutOfRange")
		}
		if source.SSHUsername != "" && (!validConfigValue(source.SSHUsername, 256) || strings.HasPrefix(source.SSHUsername, "-")) {
			return ImageSource{}, userError("errors.config.sshUsernameInvalid")
		}
		if !validSecretValue(source.SSHPassword, 4096) {
			return ImageSource{}, userError("errors.config.sshPasswordInvalid")
		}
		if !validSecretValue(source.SSHPrivateKey, 128<<10) {
			return ImageSource{}, userError("errors.config.sshPrivateKeyInvalid")
		}
		if source.SSHPrivateKeyPath != "" && (!validPathValue(source.SSHPrivateKeyPath, 4096) || strings.HasPrefix(source.SSHPrivateKeyPath, "-")) {
			return ImageSource{}, userError("errors.config.sshPrivateKeyPathInvalid")
		}
		if !validSecretValue(source.SSHKeyPassphrase, 4096) {
			return ImageSource{}, userError("errors.config.sshKeyPassphraseInvalid")
		}
		if source.SSHKeyPassphrase != "" && source.SSHPrivateKey == "" && source.SSHPrivateKeyPath == "" {
			return ImageSource{}, userError("errors.config.sshKeyPassphraseWithoutKey")
		}
		if source.SSHPort == 0 {
			source.SSHPort = 22
		}
		if source.Name == "" {
			source.Name = source.SSHHost
		}
		if !validTextValue(source.Name, 128) {
			return ImageSource{}, userError("errors.config.sshImageSourceNameInvalid")
		}
		source.RegistryURL = ""
		source.RegistryUsername = ""
		source.RegistryPassword = ""
		source.RegistryTransport = ""
		source.RegistryCAPath = ""
		source.RegistryCAPEM = ""
		source.RegistryRepositories = nil
	case "registry":
		if source.ID == localImageSourceID {
			return ImageSource{}, userError("errors.config.registryImageSourceIDForbiddenLocal")
		}
		if !validImageSourceID(source.ID) {
			return ImageSource{}, userError("errors.config.registryImageSourceIDInvalid")
		}
		if seen[source.ID] {
			return ImageSource{}, userErrorParams("errors.config.imageSourceIDDuplicate", map[string]any{"id": source.ID})
		}
		mode, ok := registryTransportMode(source.RegistryTransport)
		if !ok {
			return ImageSource{}, userError("errors.config.registryTransportInvalid")
		}
		source.RegistryTransport = mode
		source.RegistryURL, ok = normalizeRegistryURL(source.RegistryURL)
		if !ok {
			return ImageSource{}, userError("errors.config.registryURLInvalid")
		}
		scheme := "https"
		if strings.HasPrefix(source.RegistryURL, "http://") {
			scheme = "http"
		}
		if !registrySchemeMatches(mode, scheme) {
			return ImageSource{}, userError("errors.config.registryURLSchemeMismatch")
		}
		if !validSecretValue(source.RegistryPassword, 4096) {
			return ImageSource{}, userError("errors.config.registryPasswordInvalid")
		}
		if source.RegistryPassword != "" && source.RegistryUsername == "" {
			return ImageSource{}, userError("errors.config.registryPasswordWithoutUsername")
		}
		if source.RegistryUsername != "" && !validTextValue(source.RegistryUsername, 256) {
			return ImageSource{}, userError("errors.config.registryUsernameInvalid")
		}
		if source.Name == "" {
			source.Name = source.RegistryURL
		}
		if !validTextValue(source.Name, 128) {
			return ImageSource{}, userError("errors.config.registryImageSourceNameInvalid")
		}
		if mode != registryTransportTLSCustomCA {
			source.RegistryCAPath = ""
			source.RegistryCAPEM = ""
		} else if err := validateRegistryCustomCA(source); err != nil {
			return ImageSource{}, err
		}
		repositories, err := normalizeRegistryRepositories(source)
		if err != nil {
			return ImageSource{}, err
		}
		source.RegistryRepositories = repositories
		source.SSHHost = ""
		source.SSHPort = 0
		source.SSHUsername = ""
		source.SSHPassword = ""
		source.SSHPrivateKey = ""
		source.SSHPrivateKeyPath = ""
		source.SSHKeyPassphrase = ""
		source.SSHProfileID = ""
		source.DockerCommand = ""
		source.SudoPassword = ""
	default:
		return ImageSource{}, userErrorParams("errors.config.imageSourceKindUnknown", map[string]any{"kind": source.Kind})
	}
	seen[source.ID] = true
	return source, nil
}

func normalizeRegistryRepositories(source ImageSource) ([]string, error) {
	if len(source.RegistryRepositories) == 0 {
		return nil, nil
	}
	seen := make(map[string]bool, len(source.RegistryRepositories))
	result := make([]string, 0, len(source.RegistryRepositories))
	for _, raw := range source.RegistryRepositories {
		repo := strings.Trim(strings.TrimSpace(raw), "/")
		if repo == "" {
			continue
		}
		if strings.ContainsAny(repo, ":@ \t\r\n\x00") {
			return nil, userErrorParams("errors.config.registryRepositoryInvalid", map[string]any{"repository": repo})
		}
		if _, err := registryRepository(source, repo); err != nil {
			return nil, userErrorParams("errors.config.registryRepositoryInvalid", map[string]any{"repository": repo})
		}
		if seen[repo] {
			continue
		}
		if len(result) >= maxRegistryRepositories {
			return nil, userError("errors.image.registryRepositoryLimitExceeded")
		}
		seen[repo] = true
		result = append(result, repo)
	}
	if len(result) == 0 {
		return nil, nil
	}
	return result, nil
}

// sshProfileNameMap 建立 SSH 配置 ID 到名称的映射，供镜像来源默认名称使用。
func sshProfileNameMap(profiles []SSHProfile) map[string]string {
	names := make(map[string]string, len(profiles))
	for _, profile := range profiles {
		if name := strings.TrimSpace(profile.Name); name != "" {
			names[profile.ID] = name
		}
	}
	return names
}

func normalizeImageSources(
	sources []ImageSource,
	sshProfileNames map[string]string,
) []ImageSource {
	result := make([]ImageSource, 0, len(sources)+1)
	seen := make(map[string]bool, len(sources)+1)
	hasLocal := false
	for _, source := range sources {
		if normalized, err := normalizeImageSource(source, seen, &hasLocal, sshProfileNames); err == nil {
			result = append(result, normalized)
		}
	}
	if !hasLocal {
		result = append([]ImageSource{{ID: localImageSourceID, Name: "本机", Kind: "local"}}, result...)
	}
	return result
}

// normalizeServiceTargets 保证本机目标唯一且始终存在，保留来源顺序并清理重复或非法的目标；
// 已失效的 SSH 引用会被保留，交由界面展示并修复（与镜像/文件来源一致）。
func normalizeServiceTargets(
	targets []ServiceTarget,
	sshProfileNames map[string]string,
) []ServiceTarget {
	result := make([]ServiceTarget, 0, len(targets)+1)
	seen := make(map[string]bool, len(targets)+1)
	hasLocal := false
	for _, target := range targets {
		target.ID = strings.TrimSpace(target.ID)
		target.Name = strings.TrimSpace(target.Name)
		target.Kind = strings.TrimSpace(strings.ToLower(target.Kind))
		target.SSHProfileID = strings.TrimSpace(target.SSHProfileID)
		if target.ID == "local" || target.Kind == "local" {
			if !hasLocal {
				result = append(result, defaultServiceTargets()[0])
				seen["local"] = true
				hasLocal = true
			}
			continue
		}
		if target.Kind != "ssh" {
			continue
		}
		if target.SSHProfileID == "" {
			continue
		}
		target.ID = "ssh:" + target.SSHProfileID
		target.Kind = "ssh"
		if seen[target.ID] {
			continue
		}
		seen[target.ID] = true
		if name := sshProfileNames[target.SSHProfileID]; name != "" && target.Name == "" {
			target.Name = name
		}
		if target.Name == "" {
			target.Name = target.SSHProfileID
		}
		result = append(result, target)
	}
	if !hasLocal {
		result = append([]ServiceTarget{defaultServiceTargets()[0]}, result...)
	}
	return result
}

// imageSourceIdentifier 返回用于错误提示的来源标识，优先 Name，其次 ID、Kind。
func imageSourceIdentifier(source ImageSource) string {
	if name := strings.TrimSpace(source.Name); name != "" {
		return name
	}
	if id := strings.TrimSpace(source.ID); id != "" {
		return id
	}
	return strings.TrimSpace(source.Kind)
}

// imageSourceValidationError 依据来源标识构造镜像来源校验错误。
// 标识缺失（来源字段全空）时使用不带名称的文案，避免在参数里出现未翻译的占位文本。
func imageSourceValidationError(index int, source ImageSource, cause error) error {
	if identifier := imageSourceIdentifier(source); identifier != "" {
		return userErrorParamsCause("errors.config.imageSourceInvalid", map[string]any{"index": index, "name": identifier}, cause)
	}
	return userErrorParamsCause("errors.config.imageSourceInvalidUnnamed", map[string]any{"index": index}, cause)
}

// validateImageSourcesForSave 严格校验客户端提交的镜像来源；任一来源无法合法规范化
// 即返回错误，并携带来源标识（优先 Name/ID）与序号。与 normalizeImageSources 共用
// normalizeImageSource 同一套校验规则，避免复制。
func validateImageSourcesForSave(sources []ImageSource) error {
	seen := make(map[string]bool, len(sources))
	for i, source := range sources {
		if _, err := normalizeImageSource(source, seen, nil, nil); err != nil {
			return imageSourceValidationError(i+1, source, err)
		}
	}
	return nil
}

// ValidateImageSource 校验并规范化单个镜像来源，但不会写入配置。
// 编辑镜像来源时用它尽早反馈输入错误，最终 Save 仍会校验完整列表。
func (s *ConfigService) ValidateImageSource(source ImageSource) (ImageSource, error) {
	profiles := s.GetSSHProfiles()
	normalized, err := normalizeImageSource(
		source,
		make(map[string]bool, 1),
		nil,
		sshProfileNameMap(profiles),
	)
	if err != nil || normalized.Kind != "ssh" || normalized.SSHProfileID == "" {
		return normalized, err
	}
	for _, profile := range profiles {
		if profile.ID == normalized.SSHProfileID {
			return normalized, nil
		}
	}
	return ImageSource{}, userErrorParams("errors.config.imageSourceSSHProfileNotFound", map[string]any{"name": imageSourceIdentifier(normalized)})
}

func normalizeDockerCLIPath(path string) string {
	path = strings.TrimSpace(path)
	if path == "" || !validPathValue(path, 4096) || strings.HasPrefix(path, "-") {
		return ""
	}
	return path
}

func normalizeFavoritePaths(paths []string) []string {
	const maxFavoritePaths = 128
	normalized := make([]string, 0, min(len(paths), maxFavoritePaths))
	seen := make(map[string]struct{}, len(paths))
	for _, favoritePath := range paths {
		favoritePath = strings.TrimSpace(favoritePath)
		if favoritePath == "" || !validPathValue(favoritePath, 4096) {
			continue
		}
		favoritePath = normalizedRemotePath(favoritePath)
		if _, ok := seen[favoritePath]; ok {
			continue
		}
		seen[favoritePath] = struct{}{}
		normalized = append(normalized, favoritePath)
		if len(normalized) == maxFavoritePaths {
			break
		}
	}
	return normalized
}

func normalizeConfig(cfg Config) Config {
	if cfg.TaskConcurrency < 1 || cfg.TaskConcurrency > 16 {
		cfg.TaskConcurrency = 4
	}
	if cfg.TaskChunkConcurrency < 1 || cfg.TaskChunkConcurrency > 16 {
		cfg.TaskChunkConcurrency = 4
	}
	// 缺失或越界（含旧配置文件里的 0）都回退默认值，避免出现折叠 0 行的非法状态。
	if cfg.ServiceLogCollapseLines < minServiceLogCollapseLines || cfg.ServiceLogCollapseLines > maxServiceLogCollapseLines {
		cfg.ServiceLogCollapseLines = defaultServiceLogCollapseLines
	}
	switch cfg.TaskNotificationMode {
	case "off", "always", "unfocused":
	default:
		cfg.TaskNotificationMode = "unfocused"
	}
	switch cfg.TabCloseActivation {
	case "previous", "next", "recent":
	default:
		cfg.TabCloseActivation = "recent"
	}
	switch cfg.TabCloseButton {
	case "always", "hover", "never":
	default:
		cfg.TabCloseButton = "always"
	}
	switch cfg.TabWidthMode {
	case "fixed", "auto":
	default:
		cfg.TabWidthMode = "fixed"
	}
	// 自适应模式只影响渲染，仍保留存储的档位，切回固定时继续用它。
	cfg.TabWidth = normalizeTabWidth(cfg.TabWidth)
	cfg.TextGeneratorSources = normalizeTextGeneratorSources(cfg.TextGeneratorSources)
	cfg.DockerCLIPath = normalizeDockerCLIPath(cfg.DockerCLIPath)
	cfg.SSHProfiles = normalizeSSHProfiles(cfg.SSHProfiles)
	cfg.NetworkTestSources = normalizeNetworkTestSources(cfg.NetworkTestSources, sshProfileNameMap(cfg.SSHProfiles))
	cfg.ImageSources = normalizeImageSources(cfg.ImageSources, sshProfileNameMap(cfg.SSHProfiles))
	if cfg.FileSources == nil {
		cfg.FileSources = []FileSource{}
	}
	for index := range cfg.FileSources {
		cfg.FileSources[index].FavoritePaths = normalizeFavoritePaths(cfg.FileSources[index].FavoritePaths)
		cfg.FileSources[index].SSHProfileID = strings.TrimSpace(cfg.FileSources[index].SSHProfileID)
	}
	cfg.ServiceTargets = normalizeServiceTargets(cfg.ServiceTargets, sshProfileNameMap(cfg.SSHProfiles))
	cfg.PortSources = normalizePortSources(cfg.PortSources, sshProfileNameMap(cfg.SSHProfiles))
	// 转发来源单独规范化：缺字段或空列表只补本机，不从占用来源复制 SSH。
	cfg.PortForwardSources = normalizePortSources(cfg.PortForwardSources, sshProfileNameMap(cfg.SSHProfiles))
	cfg.PortForwards = normalizePortForwards(cfg.PortForwards)
	cfg.PortColumnWidths = normalizePortColumnWidths(cfg.PortColumnWidths, cfg.PortSources)
	validSidebarTool := make(map[string]bool, len(defaultSidebarToolIDs))
	for _, id := range defaultSidebarToolIDs {
		validSidebarTool[id] = true
	}
	if cfg.SidebarTools == nil {
		cfg.SidebarTools = defaultSidebarTools()
	} else {
		tools := make([]SidebarToolConfig, 0, len(defaultSidebarToolIDs))
		seen := make(map[string]bool, len(defaultSidebarToolIDs))
		for _, tool := range cfg.SidebarTools {
			if validSidebarTool[tool.ID] && !seen[tool.ID] {
				tools = append(tools, tool)
				seen[tool.ID] = true
			}
		}
		for _, id := range defaultSidebarToolIDs {
			// 先按原规则补齐其余缺失工具（包括缺失的 ports），port-forwards 留到下面插到 ports 后面。
			if id == "port-forwards" || seen[id] {
				continue
			}
			tools = append(tools, SidebarToolConfig{ID: id, Enabled: true})
			seen[id] = true
		}
		if !seen["port-forwards"] {
			tools = insertPortForwardsToolAfterPorts(tools)
		}
		cfg.SidebarTools = tools
	}
	trayTools := []string{"json", "time-convert", "text", "base64", "diff", "jwt", "url"}
	validTrayTool := make(map[string]bool, len(trayTools))
	for _, id := range trayTools {
		validTrayTool[id] = true
	}
	if cfg.TrayMatchTools == nil {
		cfg.TrayMatchTools = append([]string(nil), trayTools...)
	} else {
		matched := make([]string, 0, len(cfg.TrayMatchTools))
		seen := make(map[string]bool, len(trayTools))
		for _, id := range cfg.TrayMatchTools {
			if validTrayTool[id] && !seen[id] {
				matched = append(matched, id)
				seen[id] = true
			}
		}
		if len(matched) == 0 {
			matched = append([]string(nil), trayTools...)
		}
		cfg.TrayMatchTools = matched
	}
	if cfg.DiffClipboardTargetMode == "" {
		cfg.DiffClipboardTargetMode = "alternate"
	}
	if cfg.DiffClipboardTargetMode == "off" {
		matched := cfg.TrayMatchTools[:0]
		for _, id := range cfg.TrayMatchTools {
			if id != "diff" {
				matched = append(matched, id)
			}
		}
		if len(matched) == 0 {
			matched = []string{"json", "time-convert", "text", "base64", "jwt", "url"}
		}
		cfg.TrayMatchTools = matched
	}
	switch cfg.ThemeMode {
	case "light", "dark", "system":
	default:
		cfg.ThemeMode = "dark"
	}
	cfg.LightTheme = normalizeThemeID(cfg.LightTheme, "default-light")
	cfg.DarkTheme = normalizeThemeID(cfg.DarkTheme, "default-dark")
	cfg.WindowOpacity = normalizeWindowOpacity(cfg.WindowOpacity)
	switch cfg.DiffClipboardTargetMode {
	case "off", "alternate", "before", "after":
	default:
		cfg.DiffClipboardTargetMode = "alternate"
	}
	switch cfg.CodeEditorFontSize {
	case 12, 14, 16, 18:
	default:
		cfg.CodeEditorFontSize = 16
	}
	timeResults := []string{"local", "dateTime", "dateOnly", "timeOnly", "zonedIso8601", "rfc3339", "utc", "compact", "underscore", "unixSeconds", "unixMilliseconds", "unixNanoseconds"}
	validTimeResult := make(map[string]bool, len(timeResults))
	for _, id := range timeResults {
		validTimeResult[id] = true
	}
	seenTimeResult := make(map[string]bool, len(timeResults))
	order := make([]string, 0, len(timeResults))
	for _, id := range cfg.TimeResultOrder {
		if validTimeResult[id] && !seenTimeResult[id] {
			order = append(order, id)
			seenTimeResult[id] = true
		}
	}
	for _, id := range timeResults {
		if !seenTimeResult[id] {
			order = append(order, id)
		}
	}
	cfg.TimeResultOrder = order
	hidden := make([]string, 0, len(cfg.HiddenTimeResults))
	seenHidden := make(map[string]bool, len(timeResults))
	for _, id := range cfg.HiddenTimeResults {
		if validTimeResult[id] && !seenHidden[id] {
			hidden = append(hidden, id)
			seenHidden[id] = true
		}
	}
	cfg.HiddenTimeResults = hidden
	switch cfg.TimeWeekStart {
	case "monday", "sunday":
	default:
		cfg.TimeWeekStart = "monday"
	}
	cfg.NtpServers = normalizeNtpServers(cfg.NtpServers)
	cfg.NetworkTestSettings = normalizeNetworkTestSettings(cfg.NetworkTestSettings)
	return cfg
}

func normalizeNetworkTestSettings(settings NetworkTestSettings) NetworkTestSettings {
	if settings.TimeoutSeconds < 1 || settings.TimeoutSeconds > 300 {
		settings.TimeoutSeconds = 30
	}
	if settings.MaxRedirects < 0 || settings.MaxRedirects > 10 {
		settings.MaxRedirects = 10
	}
	settings.Method = strings.TrimSpace(settings.Method)
	if settings.Method == "" {
		settings.Method = "GET"
	}
	// User-Agent 会原样写进请求报文：去掉首尾空白与 CR/LF，其余按用户输入保留。
	settings.UserAgent = sanitizeHeaderValue(strings.TrimSpace(settings.UserAgent))
	switch settings.ProxyType {
	case "", "system", "http", "socks5":
	default:
		settings.ProxyType = ""
		settings.ProxyAddress = ""
	}
	switch settings.DNSMode {
	case "system", "custom", "proxy":
	default:
		settings.DNSMode = "system"
		settings.DNSAddress = ""
	}
	if settings.DNSMode == "proxy" && settings.ProxyType != "socks5" && settings.ProxyType != "system" {
		settings.DNSMode = "system"
	}
	return settings
}

func normalizeTextGeneratorSources(sources []TextGeneratorSource) []TextGeneratorSource {
	if sources == nil {
		return []TextGeneratorSource{}
	}
	result := make([]TextGeneratorSource, 0, len(sources))
	seen := make(map[string]bool, len(sources))
	for _, source := range sources {
		source.ID = strings.TrimSpace(source.ID)
		source.Name = strings.TrimSpace(source.Name)
		if source.ID == "" || source.Name == "" || source.Content == "" || seen[source.ID] {
			continue
		}
		if source.Mode != "line" {
			source.Mode = "character"
		}
		seen[source.ID] = true
		result = append(result, source)
	}
	return result
}

const appDataDirName = "TinkerKit"

func userConfigBaseDir() string {
	if dir, err := os.UserConfigDir(); err == nil {
		return dir
	}
	return os.TempDir()
}

func appDataDir() string { return filepath.Join(userConfigBaseDir(), appDataDirName) }

func configPath() string { return filepath.Join(appDataDir(), "config.json") }

type ConfigService struct {
	mu       sync.Mutex
	path     string
	cfg      Config
	onChange func(Config)
}

func NewConfigService() *ConfigService {
	cfg := defaultConfig()
	path := configPath()
	if b, err := os.ReadFile(path); err == nil {
		if unmarshalErr := json.Unmarshal(b, &cfg); unmarshalErr != nil {
			backupPath := fmt.Sprintf("%s.corrupt-%s", path, time.Now().Format("20060102150405"))
			if writeErr := writeConfigAtomically(backupPath, b); writeErr != nil {
				log.Printf("[config] failed to parse %s (%v); backup failed (%v)", path, unmarshalErr, writeErr)
			} else {
				log.Printf("[config] failed to parse %s (%v); backed up to %s", path, unmarshalErr, backupPath)
			}
			cfg = defaultConfig()
		}
	}
	cfg = normalizeConfig(cfg)
	return &ConfigService{path: path, cfg: cfg}
}

func (s *ConfigService) ServiceName() string { return "ConfigService" }
func (s *ConfigService) GetAppName() string  { return appName }
func (s *ConfigService) Get() Config {
	s.mu.Lock()
	defer s.mu.Unlock()
	return cloneConfig(s.cfg)
}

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

// GetNetworkTestSettings 返回网络测试工具保存的配置。
func (s *ConfigService) GetNetworkTestSettings() NetworkTestSettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cfg.NetworkTestSettings
}

// SaveNetworkTestSettings 只更新网络测试工具拥有的配置项。
func (s *ConfigService) SaveNetworkTestSettings(settings NetworkTestSettings) error {
	return s.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		cfg.NetworkTestSettings = settings
		return nil
	})
}

// IsAutostartEnabled 返回当前平台是否已将 TinkerKit 登记为登录时启动。
func (s *ConfigService) IsAutostartEnabled() (bool, error) {
	app := application.Get()
	if app == nil || app.Autostart == nil {
		return false, userError("errors.common.notInitialized")
	}
	return app.Autostart.IsEnabled()
}

// SetAutostart 为当前用户登记或移除 TinkerKit 的登录启动项。
func (s *ConfigService) SetAutostart(enabled bool) error {
	app := application.Get()
	if app == nil || app.Autostart == nil {
		return userError("errors.common.notInitialized")
	}
	if enabled {
		return app.Autostart.Enable()
	}
	return app.Autostart.Disable()
}

// ExportConfig 将当前规范化配置写入用户选择的 JSON 文件。
func (s *ConfigService) ExportConfig() (string, error) {
	app := application.Get()
	if app == nil || app.Dialog == nil {
		return "", userError("errors.common.notInitialized")
	}
	dialog := app.Dialog.SaveFile().SetFilename("tinkerkit-config.json").CanCreateDirectories(true).AddFilter("JSON", "*.json")
	if window := app.Window.Current(); window != nil {
		dialog.AttachToWindow(window)
	}
	path, err := dialog.PromptForSingleSelection()
	if err != nil {
		return "", userErrorCause("errors.config.exportFailed", err)
	}
	if path == "" {
		return "", nil
	}
	data, err := s.exportConfigJSON()
	if err != nil {
		return "", userErrorCause("errors.config.exportFailed", err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return "", userErrorCause("errors.config.exportFailed", err)
	}
	if err := os.Chmod(path, 0o600); err != nil {
		return "", userErrorCause("errors.config.exportFailed", err)
	}
	return path, nil
}

func (s *ConfigService) exportConfigJSON() ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return json.MarshalIndent(s.cfg, "", "  ")
}

// ImportConfig 选择、校验并整体替换应用配置；取消选择时返回当前配置且不产生写入。
func (s *ConfigService) ImportConfig() (*Config, error) {
	app := application.Get()
	if app == nil || app.Dialog == nil {
		return nil, userError("errors.common.notInitialized")
	}
	dialog := app.Dialog.OpenFile().CanChooseFiles(true).CanChooseDirectories(false).AddFilter("JSON", "*.json")
	if window := app.Window.Current(); window != nil {
		dialog.AttachToWindow(window)
	}
	path, err := dialog.PromptForSingleSelection()
	if err != nil {
		return nil, userErrorCause("errors.config.importFailed", err)
	}
	if path == "" {
		return nil, nil
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, userErrorCause("errors.config.importFailed", err)
	}
	defer file.Close()
	const maxConfigImportBytes = 10 << 20
	data, err := io.ReadAll(io.LimitReader(file, maxConfigImportBytes+1))
	if err != nil {
		return nil, userErrorCause("errors.config.importFailed", err)
	}
	if len(data) > maxConfigImportBytes {
		return nil, userError("errors.config.importTooLarge")
	}
	cfg, err := decodeImportedConfig(data)
	if err != nil {
		return nil, err
	}
	if err := s.replaceConfig(cfg); err != nil {
		return nil, err
	}
	current := s.Get()
	return &current, nil
}

// ResetConfig 恢复所有配置项的默认值并立即通知配置消费者。
func (s *ConfigService) ResetConfig() (Config, error) {
	cfg := defaultConfig()
	if err := s.replaceConfig(cfg); err != nil {
		return Config{}, err
	}
	return s.Get(), nil
}

func decodeImportedConfig(data []byte) (Config, error) {
	cfg := defaultConfig()
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	if err := decoder.Decode(&cfg); err != nil {
		return Config{}, userErrorCause("errors.config.invalidImport", err)
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		if err == nil {
			err = fmt.Errorf("multiple JSON values")
		}
		return Config{}, userErrorCause("errors.config.invalidImport", err)
	}
	if err := validateImportedConfig(cfg); err != nil {
		return Config{}, userErrorCause("errors.config.invalidImport", err)
	}
	return normalizeConfig(cfg), nil
}

func validateImportedConfig(cfg Config) error {
	if err := validateConfigForSave(cfg); err != nil {
		return err
	}
	profiles := make(map[string]struct{}, len(cfg.SSHProfiles))
	for _, profile := range cfg.SSHProfiles {
		profiles[profile.ID] = struct{}{}
	}
	for _, source := range cfg.FileSources {
		if !validConfigValue(strings.TrimSpace(source.ID), 128) || !validTextValue(strings.TrimSpace(source.Name), 256) || !validConfigValue(strings.TrimSpace(source.SSHProfileID), 128) {
			return fmt.Errorf("invalid file source")
		}
		if source.DefaultPath != "" && !validPathValue(source.DefaultPath, 4096) {
			return fmt.Errorf("invalid file source default path")
		}
		if _, ok := profiles[strings.TrimSpace(source.SSHProfileID)]; !ok {
			return fmt.Errorf("file source references missing SSH profile")
		}
	}
	for _, target := range cfg.ServiceTargets {
		kind := strings.ToLower(strings.TrimSpace(target.Kind))
		if kind == "" && strings.TrimSpace(target.ID) == "local" {
			kind = "local"
		}
		if kind != "local" && kind != "ssh" {
			return fmt.Errorf("invalid service target kind")
		}
		if kind == "ssh" {
			profileID := strings.TrimSpace(target.SSHProfileID)
			if _, ok := profiles[profileID]; !ok {
				return fmt.Errorf("service target references missing SSH profile")
			}
		}
	}
	if err := validateUniqueConfigIDs("file source", idsOfFileSources(cfg.FileSources)); err != nil {
		return err
	}
	if err := validateUniqueConfigIDs("service target", idsOfServiceTargets(cfg.ServiceTargets)); err != nil {
		return err
	}
	if err := validateUniqueConfigIDs("port source", idsOfPortSources(cfg.PortSources)); err != nil {
		return err
	}
	if err := validateUniqueConfigIDs("port forward source", idsOfPortSources(cfg.PortForwardSources)); err != nil {
		return err
	}
	// 转发的 sourceID 可以不在占用来源里，也可以不在转发来源里。旧配置这种悬空引用要原样保留，不能拒绝整份导入。
	forwardIDs := make([]string, len(cfg.PortForwards))
	for index, forward := range cfg.PortForwards {
		forwardIDs[index] = forward.ID
		if _, err := normalizeForward(PortForwardRequest{
			Name: forward.Name, SourceID: forward.SourceID, Direction: forward.Direction,
			ListenHost: forward.ListenHost, ListenPort: forward.ListenPort,
			TargetHost: forward.TargetHost, TargetPort: forward.TargetPort,
		}); err != nil {
			return err
		}
	}
	if err := validateUniqueConfigIDs("port forward", forwardIDs); err != nil {
		return err
	}
	for _, source := range cfg.PortSources {
		kind := strings.ToLower(strings.TrimSpace(source.Kind))
		if strings.TrimSpace(source.ID) == "local" || kind == "local" {
			continue
		}
		if kind != "ssh" || !validConfigValue(strings.TrimSpace(source.ID), 128) || !validTextValue(strings.TrimSpace(source.Name), 128) {
			return fmt.Errorf("invalid port source")
		}
		if kind == "ssh" {
			if _, ok := profiles[strings.TrimSpace(source.SSHProfileID)]; !ok {
				return fmt.Errorf("port source references missing SSH profile")
			}
		}
	}
	for _, source := range cfg.PortForwardSources {
		kind := strings.ToLower(strings.TrimSpace(source.Kind))
		if strings.TrimSpace(source.ID) == "local" || kind == "local" {
			continue
		}
		if kind != "ssh" || !validConfigValue(strings.TrimSpace(source.ID), 128) || !validTextValue(strings.TrimSpace(source.Name), 128) {
			return fmt.Errorf("invalid port forward source")
		}
		if _, ok := profiles[strings.TrimSpace(source.SSHProfileID)]; !ok {
			return fmt.Errorf("port forward source references missing SSH profile")
		}
	}
	return nil
}

func validateUniqueConfigIDs(kind string, ids []string) error {
	seen := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			return fmt.Errorf("duplicate %s ID %q", kind, id)
		}
		seen[id] = struct{}{}
	}
	return nil
}

func idsOfFileSources(items []FileSource) []string {
	ids := make([]string, len(items))
	for i, item := range items {
		ids[i] = item.ID
	}
	return ids
}

func idsOfServiceTargets(items []ServiceTarget) []string {
	ids := make([]string, len(items))
	for i, item := range items {
		ids[i] = item.ID
	}
	return ids
}

func idsOfPortSources(items []PortSource) []string {
	ids := make([]string, len(items))
	for i, item := range items {
		ids[i] = item.ID
	}
	return ids
}

func (s *ConfigService) replaceConfig(cfg Config) error {
	if err := validateImportedConfig(cfg); err != nil {
		return userErrorCause("errors.config.invalidImport", err)
	}
	cfg = normalizeConfig(cfg)
	b, err := marshalConfig(cfg)
	if err != nil {
		return userErrorCause("errors.config.saveFailed", err)
	}
	s.mu.Lock()
	if err := writeConfigAtomically(s.path, b); err != nil {
		s.mu.Unlock()
		return userErrorCause("errors.config.saveFailed", err)
	}
	s.cfg = cfg
	onChange := s.onChange
	s.mu.Unlock()
	if onChange != nil {
		onChange(cfg)
	}
	return nil
}

// SetTaskSettings 更新后台任务调度与通知设置，并返回规范化后的应用配置。
func (s *ConfigService) SetTaskSettings(taskConcurrency, chunkConcurrency int, notificationMode string) (Config, error) {
	s.mu.Lock()
	cfg := s.cfg
	cfg.TaskConcurrency = taskConcurrency
	cfg.TaskChunkConcurrency = chunkConcurrency
	cfg.TaskNotificationMode = notificationMode
	cfg = normalizeConfig(cfg)
	b, err := marshalConfig(cfg)
	if err == nil {
		err = writeConfigAtomically(s.path, b)
	}
	if err != nil {
		s.mu.Unlock()
		return Config{}, err
	}
	s.cfg = cfg
	onChange := s.onChange
	s.mu.Unlock()
	if onChange != nil {
		onChange(cfg)
	}
	return cfg, nil
}

// ResolveSSHHostKeyPrompt 响应前端显示的 SSH 主机指纹确认。
func (s *ConfigService) ResolveSSHHostKeyPrompt(promptID string, accepted bool) error {
	return resolveSSHHostKeyPrompt(promptID, accepted)
}

// GetSSHKnownHosts 返回应用内保存的 SSH 主机指纹记录。
func (s *ConfigService) GetSSHKnownHosts() ([]SSHKnownHost, error) {
	return applicationSSHKnownHostStore().list()
}

// UpdateSSHKnownHost 更新应用内保存的 SSH 主机指纹记录。
func (s *ConfigService) UpdateSSHKnownHost(entry SSHKnownHost) (SSHKnownHost, error) {
	return applicationSSHKnownHostStore().update(entry)
}

// DeleteSSHKnownHost 删除应用内保存的 SSH 主机指纹记录。
func (s *ConfigService) DeleteSSHKnownHost(id string) error {
	return applicationSSHKnownHostStore().delete(id)
}

func (s *ConfigService) setOnChange(callback func(Config)) {
	s.mu.Lock()
	previous := s.onChange
	if previous == nil {
		s.onChange = callback
	} else if callback != nil {
		s.onChange = func(cfg Config) {
			previous(cfg)
			callback(cfg)
		}
	}
	s.mu.Unlock()
}

func (s *ConfigService) Save(cfg Config) error {
	s.mu.Lock()
	// SSH 配置和文件来源由各自的定向服务负责；保留内存值，避免设置页旧快照
	// 覆盖其他入口刚刚修改的配置或来源。
	cfg.SSHProfiles = copySSHProfiles(s.cfg.SSHProfiles)
	cfg.FileSources = copyFileSources(s.cfg.FileSources)
	cfg.ServiceTargets = copyServiceTargets(s.cfg.ServiceTargets)
	cfg.PortSources = append([]PortSource(nil), s.cfg.PortSources...)
	cfg.PortForwardSources = append([]PortSource(nil), s.cfg.PortForwardSources...)
	cfg.PortForwards = append([]PortForwardConfig(nil), s.cfg.PortForwards...)
	cfg.NetworkTestSources = append([]NetworkTestSource(nil), s.cfg.NetworkTestSources...)
	// 网络测试工具通过定向接口维护设置，避免设置页旧快照覆盖新值。
	cfg.NetworkTestSettings = s.cfg.NetworkTestSettings
	// 删除 SSH 配置后，工具引用可以暂时悬空；镜像/文件来源定向接口会在写入新引用前
	// 校验配置，而设置页快照仍应能保存无关设置，交由界面修复悬空来源。
	if err := validateConfigForSave(cfg, true); err != nil {
		s.mu.Unlock()
		return err
	}
	cfg = normalizeConfig(cfg)
	b, err := marshalConfig(cfg)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if err := writeConfigAtomically(s.path, b); err != nil {
		s.mu.Unlock()
		return err
	}
	s.cfg = cfg
	onChange := s.onChange
	s.mu.Unlock()
	if onChange != nil {
		onChange(cfg)
	}
	return nil
}

// SaveImageSources 只持久化镜像管理拥有的设置，包括来源自己的 sudo 密码。
// SSH 来源在原子写入时必须引用现有全局 SSH 配置，SSH 登录凭据仍由该配置管理。
func (s *ConfigService) SaveImageSources(dockerCLIPath string, imageSources []ImageSource) error {
	imageSources = append([]ImageSource(nil), imageSources...)
	return s.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		seen := make(map[string]bool, len(imageSources))
		normalized := make([]ImageSource, 0, len(imageSources))
		profiles := make(map[string]struct{}, len(cfg.SSHProfiles))
		for _, profile := range cfg.SSHProfiles {
			profiles[profile.ID] = struct{}{}
		}
		profileNames := sshProfileNameMap(cfg.SSHProfiles)
		for index, source := range imageSources {
			item, err := normalizeImageSource(source, seen, nil, profileNames)
			if err != nil {
				return imageSourceValidationError(index+1, source, err)
			}
			if item.Kind == "ssh" {
				if item.SSHProfileID == "" {
					return userErrorParams("errors.config.imageSourceMissingSSHProfile", map[string]any{"name": imageSourceIdentifier(item)})
				}
				if _, ok := profiles[item.SSHProfileID]; !ok {
					return userErrorParams("errors.config.imageSourceSSHProfileNotFound", map[string]any{"name": imageSourceIdentifier(item)})
				}
			}
			normalized = append(normalized, item)
		}
		cfg.DockerCLIPath = dockerCLIPath
		cfg.ImageSources = normalized
		return nil
	})
}

func writeConfigAtomically(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tinkerkit-config-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}()
	if err := tmp.Chmod(0o600); err != nil {
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	return nil
}
func (s *ConfigService) SaveBase64File(path string, data string) error {
	if path == "" {
		return errors.New("missing save path")
	}
	if comma := strings.IndexByte(data, ','); strings.HasPrefix(data, "data:") && comma >= 0 {
		data = data[comma+1:]
	}
	data = strings.Map(func(r rune) rune {
		switch r {
		case ' ', '\t', '\r', '\n':
			return -1
		case '-':
			return '+'
		case '_':
			return '/'
		default:
			return r
		}
	}, data)
	if rem := len(data) % 4; rem != 0 {
		data += strings.Repeat("=", 4-rem)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tinkerkit-save-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)
	reader := base64.NewDecoder(base64.StdEncoding, strings.NewReader(data))
	written, copyErr := io.Copy(tmp, io.LimitReader(reader, (100<<20)+1))
	closeErr := tmp.Close()
	if copyErr != nil {
		return copyErr
	}
	if closeErr != nil {
		return closeErr
	}
	if written > 100<<20 {
		return userError("errors.config.decodedFileTooLarge")
	}
	if err := os.Chmod(tmpPath, 0o600); err != nil {
		return err
	}
	return os.Rename(tmpPath, path)
}
