package image

import (
	"bytes"
	"context"
	"io"
	"os/exec"
	"time"
)

const (
	ImageCommandTimeout         = 15 * time.Second
	imageCommandTimeout         = ImageCommandTimeout
	imagePushTimeout            = 5 * time.Minute
	MaxImageCommandOutput       = 8 << 20
	maxImageCommandOutput       = MaxImageCommandOutput
	maxDockerImageBatchSize     = 100
	MaxRegistryRepositories     = 10000
	maxRegistryRepositories     = MaxRegistryRepositories
	maxRegistryTags             = 10000
	maxRegistryBodySize         = 8 << 20
	maxImageCacheEntries        = 512
	maxImageCacheBytes          = 128 << 20
	maxImageCacheEntryBytes     = 2 << 20
	registryConcurrency         = 4
	imageDetailConcurrency      = 4
	backgroundDetailConcurrency = imageDetailConcurrency - 1
	prewarmQueueSize            = 128
	registryListTimeout         = 30 * time.Second
	registryTagTimeout          = 5 * time.Minute
)

type imageDetailRequestClass uint8

const (
	imageDetailForeground imageDetailRequestClass = iota
	imageDetailBackground
)

// ImageSource 描述单个镜像来源（本机、SSH 或 Registry），字段结构与根包 Config 中的 ImageSource 对齐。
type ImageSource struct {
	ID                   string
	Name                 string
	Kind                 string
	SSHProfileID         string
	DockerCommand        string
	SudoPassword         string
	SSHHost              string
	SSHPort              int
	SSHUsername          string
	SSHPassword          string
	SSHPrivateKey        string
	SSHPrivateKeyPath    string
	SSHKeyPassphrase     string
	SSHJump              []SSHConnection
	RegistryURL          string
	RegistryUsername     string
	RegistryPassword     string
	RegistryTransport    string
	RegistryCAPath       string
	RegistryCAPEM        string
	RegistryRepositories []string
	transportInferred    bool
}

// SSHProfile 描述全局复用的 SSH 连接配置。
type SSHProfile struct {
	ID              string
	Name            string
	Origin          string
	OriginAlias     string
	Host            string
	Port            int
	Username        string
	Password        string
	PrivateKey      string
	PrivateKeyPath  string
	KeyPassphrase   string
	JumpProfileID   string
	OriginUpdatedAt string
}

// SSHConnection 描述一次 SSH 拨号连接参数。
type SSHConnection struct {
	ID             string
	Host           string
	Port           int
	Username       string
	Password       string
	PrivateKey     string
	PrivateKeyPath string
	KeyPassphrase  string
}

// ConfigSnapshot 是镜像服务每次读取配置时使用的归一化配置快照。
type ConfigSnapshot struct {
	DockerCLIPath string
	Language      string
	ImageSources  []ImageSource
	SSHProfiles   []SSHProfile
}

// RemoteCommandEnv 是远端登录 shell 解析出的执行环境。
type RemoteCommandEnv struct {
	Path         string
	Cwd          string
	Commands     map[string]bool
	CommandPaths map[string]string
	ResolvedAt   time.Time
}

type DockerStatus struct {
	Available         bool   `json:"available"`
	CLIPath           string `json:"cliPath"`
	Version           string `json:"version"`
	Error             string `json:"error"`
	LocalArchitecture string `json:"localArchitecture"`
	Architecture      string `json:"architecture"`
}

// ConnectionTestStep 是「测试连接」面板的一步结果。Key 对应 locale 中的步骤名，
// Error 为空表示该步通过，Skipped 表示上一步已失败、本步未执行。
type ConnectionTestStep struct {
	Key     string `json:"key"`
	Error   string `json:"error"`
	Skipped bool   `json:"skipped"`
}

const (
	imageConnectionStepConnect = "connect"
	imageConnectionStepDaemon  = "daemon"
)

type DockerImage struct {
	ID         string             `json:"id"`
	Name       string             `json:"name"`
	Tags       []string           `json:"tags"`
	Repository string             `json:"repository"`
	Digest     string             `json:"digest"`
	MediaType  string             `json:"mediaType"`
	SizeType   string             `json:"sizeType"`
	Size       string             `json:"size"`
	SizeBytes  int64              `json:"sizeBytes"`
	CreatedAt  string             `json:"createdAt"`
	Platforms  []RegistryPlatform `json:"platforms"`
}

const (
	registryImageMetadataEventName      = "image-manager:registry-metadata"
	registryImageMetadataStateEventName = "image-manager:registry-metadata-state"
	registryImageMetadataStateLoading   = "loading"
	registryImageMetadataStateComplete  = "complete"
)

type registryImageMetadataEvent struct {
	SourceID  string             `json:"sourceID"`
	ImageID   string             `json:"imageID"`
	Digest    string             `json:"digest"`
	MediaType string             `json:"mediaType"`
	SizeType  string             `json:"sizeType"`
	Size      string             `json:"size"`
	SizeBytes int64              `json:"sizeBytes"`
	CreatedAt string             `json:"createdAt"`
	Platforms []RegistryPlatform `json:"platforms"`
}

type registryImageMetadataStateEvent struct {
	SourceID string `json:"sourceID"`
	State    string `json:"state"`
}

type DockerImageDetail struct {
	ID           string              `json:"id"`
	Name         string              `json:"name"`
	Tags         []string            `json:"tags"`
	Size         int64               `json:"size"`
	CreatedAt    string              `json:"createdAt"`
	Architecture string              `json:"architecture"`
	OS           string              `json:"os"`
	Labels       map[string]string   `json:"labels"`
	Command      []string            `json:"command"`
	Entrypoint   []string            `json:"entrypoint"`
	Repository   string              `json:"repository"`
	Digest       string              `json:"digest"`
	MediaType    string              `json:"mediaType"`
	SizeType     string              `json:"sizeType"`
	Manifest     *RegistryManifest   `json:"manifest"`
	Index        *RegistryIndex      `json:"index"`
	Metadata     DockerImageMetadata `json:"metadata"`
	Layers       []DockerImageLayer  `json:"layers"`
	Runtime      DockerRuntimeConfig `json:"runtime"`
	RawManifest  string              `json:"rawManifest"`
}

type DockerImageMetadata struct {
	CreatedAt     string   `json:"createdAt"`
	Architecture  string   `json:"architecture"`
	OS            string   `json:"os"`
	OSVersion     string   `json:"osVersion"`
	Variant       string   `json:"variant"`
	Author        string   `json:"author"`
	DockerVersion string   `json:"dockerVersion"`
	Container     string   `json:"container"`
	ConfigDigest  string   `json:"configDigest"`
	RootFSType    string   `json:"rootfsType"`
	DiffIDs       []string `json:"diffIDs"`
}

type DockerImageLayer struct {
	Size      int64  `json:"size"`
	Digest    string `json:"digest"`
	MediaType string `json:"mediaType"`
}

type DockerHealthcheck struct {
	Test        []string `json:"test"`
	Interval    string   `json:"interval"`
	Timeout     string   `json:"timeout"`
	StartPeriod string   `json:"startPeriod"`
	Retries     int      `json:"retries"`
}

type DockerRuntimeConfig struct {
	User            string             `json:"user"`
	WorkingDir      string             `json:"workingDir"`
	Env             []string           `json:"env"`
	ExposedPorts    []string           `json:"exposedPorts"`
	Volumes         []string           `json:"volumes"`
	StopSignal      string             `json:"stopSignal"`
	Shell           []string           `json:"shell"`
	Command         []string           `json:"command"`
	Entrypoint      []string           `json:"entrypoint"`
	Healthcheck     *DockerHealthcheck `json:"healthcheck"`
	TTY             bool               `json:"tty"`
	OpenStdin       bool               `json:"openStdin"`
	NetworkDisabled bool               `json:"networkDisabled"`
}

type RegistryDescriptor struct {
	MediaType string            `json:"mediaType"`
	Digest    string            `json:"digest"`
	Size      int64             `json:"size"`
	Platform  *RegistryPlatform `json:"platform"`
}

type RegistryPlatform struct {
	Architecture string `json:"architecture"`
	OS           string `json:"os"`
	Variant      string `json:"variant"`
}

type RegistryManifest struct {
	SchemaVersion int                  `json:"schemaVersion"`
	MediaType     string               `json:"mediaType"`
	Config        RegistryDescriptor   `json:"config"`
	Layers        []RegistryDescriptor `json:"layers"`
}

type RegistryIndex struct {
	SchemaVersion int                  `json:"schemaVersion"`
	MediaType     string               `json:"mediaType"`
	Manifests     []RegistryDescriptor `json:"manifests"`
}

type DockerOperationResult struct {
	Success bool   `json:"success"`
	Image   string `json:"image"`
	Output  string `json:"output"`
	Error   string `json:"error"`
}

// DockerImageReferenceChange 描述一个镜像引用变更。Source 和 Target
// 都是传给 Docker CLI 的独立镜像引用，不经过 shell 拼接。
type DockerImageReferenceChange struct {
	Source string `json:"source"`
	Target string `json:"target"`
}

type DockerImageOperationFailure struct {
	Image string `json:"image"`
	Error string `json:"error"`
}

type DockerImageBatchResult struct {
	Succeeded []string                      `json:"succeeded"`
	Failed    []DockerImageOperationFailure `json:"failed"`
}

type DockerDeleteFailure struct {
	ImageID string `json:"imageID"`
	Error   string `json:"error"`
}

// DockerDeleteTarget 固定删除确认时看到的镜像及其 digest。
type DockerDeleteTarget struct {
	ImageID        string `json:"imageID"`
	ExpectedDigest string `json:"expectedDigest,omitempty"`
}

type DockerDeleteResult struct {
	Deleted []string              `json:"deleted"`
	Failed  []DockerDeleteFailure `json:"failed"`
}

// ImageImportEntry 是包内一条引用；Image 标识 manifest 或 OCI 根描述符的位置。
type ImageImportEntry struct {
	Path        string   `json:"path"`
	Image       int      `json:"image"`
	Reference   string   `json:"reference"`
	Target      string   `json:"target"`
	Fingerprint string   `json:"fingerprint"`
	Platforms   []string `json:"platforms"`
	Conflict    bool     `json:"conflict"`
}

// ImagePullOptions 描述镜像拉取任务的临时选项，不写入来源配置。
type ImagePullOptions struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Platform string `json:"platform"`
	// Relay 为 true 时，SSH 来源改为在本机拉取并流式传输到目标（本机中转）。
	Relay bool `json:"relay"`
}

type ImageTask struct {
	ID             string `json:"id"`
	Type           string `json:"type"`
	SourceID       string `json:"sourceID"`
	ImageID        string `json:"imageID"`
	Status         string `json:"status"`
	Stage          string `json:"stage"`
	ProgressUnit   string `json:"progressUnit"`
	Completed      int64  `json:"completed"`
	Total          int64  `json:"total"`
	TotalEstimated bool   `json:"totalEstimated"`
	Bytes          int64  `json:"bytes"`
	Error          string `json:"error,omitempty"`
	Path           string `json:"path,omitempty"`
	CreatedAt      string `json:"createdAt"`
	UpdatedAt      string `json:"updatedAt"`
}

type ImageTaskSnapshot struct {
	Revision uint64      `json:"revision"`
	Tasks    []ImageTask `json:"tasks"`
}

type ImageExportResult struct {
	Started  int               `json:"started"`
	Snapshot ImageTaskSnapshot `json:"snapshot"`
}

// WatchDockerImagesEvent 是 image-manager:watch-docker-images 事件负载。
type WatchDockerImagesEvent struct {
	ClientID          string         `json:"clientID"`
	SourceID          string         `json:"sourceID"`
	Generation        uint64         `json:"generation,omitempty"`
	Revision          uint64         `json:"revision,omitempty"`
	Kind              string         `json:"kind,omitempty"`
	Images            []DockerImage  `json:"images,omitempty"`
	Image             *DockerImage   `json:"image,omitempty"`
	ImageID           string         `json:"imageID,omitempty"`
	ImageIDs          []string       `json:"imageIDs,omitempty"`
	Status            *DockerStatus  `json:"status,omitempty"`
	Progress          *WatchProgress `json:"progress,omitempty"`
	IsUpdating        *bool          `json:"isUpdating,omitempty"`
	IsInitialLoad     *bool          `json:"isInitialLoad,omitempty"`
	HasSnapshot       *bool          `json:"hasSnapshot,omitempty"`
	SnapshotUpdatedAt string         `json:"snapshotUpdatedAt,omitempty"`
	Error             string         `json:"error,omitempty"`
}

// WatchProgress 是后台扫描进度，stage 取值见 sync.go 常量。
type WatchProgress struct {
	Scanned int    `json:"scanned"`
	Total   int    `json:"total"`
	Stage   string `json:"stage,omitempty"`
}

type imageCommandRunner func(context.Context, string, ...string) ([]byte, error)

// LimitedBuffer 限制命令输出缓冲区大小，防止恶意或异常命令无限占用内存。
type LimitedBuffer struct {
	Limit int
	buf   bytes.Buffer
}

func (b *LimitedBuffer) Write(p []byte) (int, error) {
	if b.Limit > 0 && b.buf.Len() < b.Limit {
		remain := b.Limit - b.buf.Len()
		if len(p) > remain {
			_, _ = b.buf.Write(p[:remain])
		} else {
			_, _ = b.buf.Write(p)
		}
	}
	return len(p), nil
}

func (b *LimitedBuffer) String() string { return b.buf.String() }
func (b *LimitedBuffer) Bytes() []byte  { return b.buf.Bytes() }
func (b *LimitedBuffer) Len() int       { return b.buf.Len() }

// execCommandContext 用于在测试中替换子进程构造。
var execCommandContext = func(ctx context.Context, name string, args ...string) *exec.Cmd {
	return exec.CommandContext(ctx, name, args...)
}

// Dependencies 注入镜像域所需的配置、调度、事件、SSH 与平台能力。
type Dependencies struct {
	HasConfig            func() bool
	GetConfig            func() ConfigSnapshot
	OnConfigChange       func(func())
	ValidateImageSource  func(source ImageSource) (ImageSource, error)
	ResolveSSHProfile    func(source ImageSource, profile SSHProfile, profiles []SSHProfile) (ImageSource, error)
	NormalizeRegistryURL func(raw string) (string, bool)
	GetCacheDir          func() (string, error)

	AcquireTaskSlot func(ctx context.Context) (func(), error)
	EmitEvent       func(name string, data any)

	UserError            func(key string) error
	UserErrorCause       func(key string, err error) error
	UserErrorParams      func(key string, params map[string]any) error
	UserErrorParamsCause func(key string, params map[string]any, err error) error

	ShellQuote                      func(string) string
	ShellJoin                       func([]string) string
	BuildRemoteEnvProbeScript       func(commandNames []string) string
	ProbeRemoteCommandEnvWithRunner func(ctx context.Context, script string, run func(context.Context, string, ...string) ([]byte, error)) (RemoteCommandEnv, error)
	RunAuthenticatedSSH             func(ctx context.Context, source ImageSource, command, language string, args ...string) ([]byte, error)
	RunAuthenticatedSSHInputLine    func(ctx context.Context, source ImageSource, label, language string, src io.Reader, commandLine string) error
	RunAuthenticatedSSHWritersLine  func(ctx context.Context, source ImageSource, label, language, commandLine string, stdin io.Reader, stdout, stderr io.Writer) error
	RunAuthenticatedSSHLineCapture  func(ctx context.Context, source ImageSource, label, language, commandLine string, stdin io.Reader) (stdout, stderr []byte, err error)

	OpenLocalFolder     func(dir string) error
	PickImportFiles     func() ([]string, error)
	PickExportSaveFile  func(filename string) (string, error)
	PickExportDirectory func() (string, error)
}
