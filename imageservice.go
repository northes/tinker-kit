package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"path/filepath"
	"sync"

	"github.com/google/go-containerregistry/pkg/name"
	"github.com/wailsapp/wails/v3/pkg/application"
	"tinkerkit/internal/image"
)

const (
	imageCommandTimeout          = image.ImageCommandTimeout
	maxImageCommandOutput        = image.MaxImageCommandOutput
	maxRegistryRepositories      = image.MaxRegistryRepositories
	registryTransportTLSCustomCA = image.RegistryTransportTLSCustomCA
)

type DockerStatus = image.DockerStatus
type ConnectionTestStep = image.ConnectionTestStep
type DockerImage = image.DockerImage
type DockerImageDetail = image.DockerImageDetail
type DockerImageMetadata = image.DockerImageMetadata
type DockerImageLayer = image.DockerImageLayer
type DockerHealthcheck = image.DockerHealthcheck
type DockerRuntimeConfig = image.DockerRuntimeConfig
type RegistryDescriptor = image.RegistryDescriptor
type RegistryPlatform = image.RegistryPlatform
type RegistryManifest = image.RegistryManifest
type RegistryIndex = image.RegistryIndex
type DockerOperationResult = image.DockerOperationResult
type DockerImageReferenceChange = image.DockerImageReferenceChange
type DockerImageOperationFailure = image.DockerImageOperationFailure
type DockerImageBatchResult = image.DockerImageBatchResult
type DockerDeleteFailure = image.DockerDeleteFailure
type DockerDeleteTarget = image.DockerDeleteTarget
type DockerDeleteResult = image.DockerDeleteResult
type ImageImportEntry = image.ImageImportEntry
type ImagePullOptions = image.ImagePullOptions
type ImageTask = image.ImageTask
type ImageTaskSnapshot = image.ImageTaskSnapshot
type ImageExportResult = image.ImageExportResult
type WatchDockerImagesEvent = image.WatchDockerImagesEvent
type WatchProgress = image.WatchProgress

var (
	parseDockerImageSize  = image.ParseDockerImageSize
	validPathValue        = image.ValidPathValue
	validSSHHost          = image.ValidSSHHost
	registryTransportMode = image.RegistryTransportMode
	registrySchemeMatches = image.RegistrySchemeMatches
)

func toRootError(err error) error {
	if err == nil {
		return nil
	}
	type localizedProvider interface {
		LocalizedParts() (string, map[string]any, string, error)
	}
	var lp localizedProvider
	if errors.As(err, &lp) {
		key, params, detail, cause := lp.LocalizedParts()
		if cause != nil {
			if len(params) > 0 {
				return userErrorParamsCause(key, params, cause)
			}
			return userErrorCause(key, cause)
		}
		if detail != "" {
			return &localizedError{Key: key, Params: params, Detail: detail}
		}
		if len(params) > 0 {
			return userErrorParams(key, params)
		}
		return userError(key)
	}
	return err
}

func imageSSHCommandPrefix(source ImageSource) ([]string, error) {
	prefix, err := image.SSHCommandPrefix(toInternalImageSource(source))
	return prefix, toRootError(err)
}

func registryRepository(source ImageSource, repository string) (name.Repository, error) {
	repo, err := image.RegistryRepository(toInternalImageSource(source), repository)
	return repo, toRootError(err)
}

type limitedBuffer struct {
	limit int
	buf   bytes.Buffer
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.limit > 0 && b.buf.Len() < b.limit {
		remain := b.limit - b.buf.Len()
		if len(p) > remain {
			_, _ = b.buf.Write(p[:remain])
		} else {
			_, _ = b.buf.Write(p)
		}
	}
	return len(p), nil
}

func (b *limitedBuffer) String() string { return b.buf.String() }
func (b *limitedBuffer) Bytes() []byte  { return b.buf.Bytes() }
func (b *limitedBuffer) Len() int       { return b.buf.Len() }

// ImageService 是 Wails 暴露给前端的薄 facade，核心逻辑委托给 internal/image。
type ImageService struct {
	config        *ConfigService
	taskScheduler *taskScheduler
	eventEmitter  func(string, any)
	once          sync.Once
	impl          *image.Service
}

func NewImageService(config *ConfigService) *ImageService {
	s := &ImageService{config: config}
	s.ensureImpl()
	return s
}

func (s *ImageService) ensureImpl() *image.Service {
	if s == nil {
		return nil
	}
	s.once.Do(func() {
		if s.impl == nil {
			s.impl = image.NewService(buildImageDeps(s.config, s.taskScheduler, s.eventEmitter))
		}
	})
	return s.impl
}

func (s *ImageService) setTaskScheduler(scheduler *taskScheduler) {
	if s == nil {
		return
	}
	s.taskScheduler = scheduler
	if s.impl != nil {
		if scheduler == nil {
			s.impl.SetTaskSchedulerSlot(nil)
			return
		}
		s.impl.SetTaskSchedulerSlot(func(ctx context.Context) (func(), error) {
			if err := scheduler.Acquire(ctx); err != nil {
				return nil, err
			}
			return scheduler.Release, nil
		})
	}
}

func (s *ImageService) setEventEmitter(emitter func(string, any)) {
	if s == nil {
		return
	}
	s.eventEmitter = emitter
	if s.impl != nil {
		s.impl.SetEventEmitter(emitter)
	}
}

func (s *ImageService) shutdown() {
	if s != nil && s.impl != nil {
		s.impl.Shutdown()
	}
}

func buildImageDeps(config *ConfigService, scheduler *taskScheduler, emitter func(string, any)) image.Dependencies {
	var acquireSlot func(context.Context) (func(), error)
	if scheduler != nil {
		acquireSlot = func(ctx context.Context) (func(), error) {
			if err := scheduler.Acquire(ctx); err != nil {
				return nil, err
			}
			return scheduler.Release, nil
		}
	}
	var onConfigChange func(func())
	if config != nil {
		onConfigChange = func(fn func()) {
			config.setOnChange(func(Config) { fn() })
		}
	}
	return image.Dependencies{
		HasConfig: func() bool { return config != nil },
		GetConfig: func() image.ConfigSnapshot {
			if config == nil {
				return image.ConfigSnapshot{}
			}
			return toInternalConfigSnapshot(normalizeConfig(config.Get()))
		},
		OnConfigChange: onConfigChange,
		ValidateImageSource: func(source image.ImageSource) (image.ImageSource, error) {
			if config == nil {
				return image.ImageSource{}, userError("errors.common.configNotInitialized")
			}
			validated, err := config.ValidateImageSource(fromInternalImageSource(source))
			if err != nil {
				return image.ImageSource{}, err
			}
			return toInternalImageSource(validated), nil
		},
		ResolveSSHProfile: func(source image.ImageSource, profile image.SSHProfile, profiles []image.SSHProfile) (image.ImageSource, error) {
			resolved, err := imageSourceFromSSHProfile(
				fromInternalImageSource(source),
				fromInternalSSHProfile(profile),
				fromInternalSSHProfiles(profiles),
			)
			if err != nil {
				return image.ImageSource{}, err
			}
			return toInternalImageSource(resolved), nil
		},
		NormalizeRegistryURL: normalizeRegistryURL,
		GetCacheDir: func() (string, error) {
			return filepath.Join(appDataDir(), "image-cache"), nil
		},
		AcquireTaskSlot:      acquireSlot,
		EmitEvent:            emitter,
		UserError:            userError,
		UserErrorCause:       userErrorCause,
		UserErrorParams:      userErrorParams,
		UserErrorParamsCause: userErrorParamsCause,
		ShellQuote:           shellQuote,
		ShellJoin:            shellJoin,
		BuildRemoteEnvProbeScript: buildRemoteEnvProbeScript,
		ProbeRemoteCommandEnvWithRunner: func(ctx context.Context, script string, run func(context.Context, string, ...string) ([]byte, error)) (image.RemoteCommandEnv, error) {
			env, err := probeRemoteCommandEnvWithRunner(ctx, script, run)
			if err != nil {
				return image.RemoteCommandEnv{}, err
			}
			return image.RemoteCommandEnv{
				Path:         env.path,
				Cwd:          env.cwd,
				Commands:     env.commands,
				CommandPaths: env.commandPaths,
				ResolvedAt:   env.resolvedAt,
			}, nil
		},
		RunAuthenticatedSSH: func(ctx context.Context, source image.ImageSource, command, language string, args ...string) ([]byte, error) {
			return runAuthenticatedSSH(ctx, fromInternalImageSource(source), command, language, args...)
		},
		RunAuthenticatedSSHInputLine: func(ctx context.Context, source image.ImageSource, label, language string, src io.Reader, commandLine string) error {
			return runAuthenticatedSSHInputLine(ctx, fromInternalImageSource(source), label, language, src, commandLine)
		},
		RunAuthenticatedSSHWritersLine: func(ctx context.Context, source image.ImageSource, label, language, commandLine string, stdin io.Reader, stdout, stderr io.Writer) error {
			return runAuthenticatedSSHWritersLine(ctx, fromInternalImageSource(source), label, language, commandLine, stdin, stdout, stderr)
		},
		RunAuthenticatedSSHLineCapture: func(ctx context.Context, source image.ImageSource, label, language, commandLine string, stdin io.Reader) ([]byte, []byte, error) {
			return runAuthenticatedSSHLineCapture(ctx, fromInternalImageSource(source), label, language, commandLine, stdin)
		},
		OpenLocalFolder: openLocalFolder,
		PickImportFiles: func() ([]string, error) {
			app := application.Get()
			if app == nil || app.Dialog == nil {
				return nil, userError("errors.common.notInitialized")
			}
			dialog := app.Dialog.OpenFile().CanChooseDirectories(false).CanChooseFiles(true).AddFilter("Docker / OCI tar", "*.tar")
			if window := app.Window.Current(); window != nil {
				dialog.AttachToWindow(window)
			}
			return dialog.PromptForMultipleSelection()
		},
		PickExportSaveFile: func(filename string) (string, error) {
			app := application.Get()
			if app == nil || app.Dialog == nil {
				return "", userError("errors.common.notInitialized")
			}
			dialog := app.Dialog.SaveFile().SetFilename(filename).CanCreateDirectories(true).AddFilter("Tar archive", "*.tar")
			if window := app.Window.Current(); window != nil {
				dialog.AttachToWindow(window)
			}
			return dialog.PromptForSingleSelection()
		},
		PickExportDirectory: func() (string, error) {
			app := application.Get()
			if app == nil || app.Dialog == nil {
				return "", userError("errors.common.notInitialized")
			}
			dialog := app.Dialog.OpenFile().CanChooseDirectories(true).CanChooseFiles(false).CanCreateDirectories(true)
			if window := app.Window.Current(); window != nil {
				dialog.AttachToWindow(window)
			}
			return dialog.PromptForSingleSelection()
		},
	}
}

func imageSourceFromSSHProfile(source ImageSource, profile SSHProfile, profiles []SSHProfile) (ImageSource, error) {
	source.SSHHost = profile.Host
	source.SSHPort = profile.Port
	source.SSHUsername = profile.Username
	source.SSHPassword = profile.Password
	source.SSHPrivateKey = profile.PrivateKey
	source.SSHPrivateKeyPath = profile.PrivateKeyPath
	source.SSHKeyPassphrase = profile.KeyPassphrase
	jumps, err := sshJumpConnections(profiles, sshProfileToConnection(profile))
	if err != nil {
		return ImageSource{}, err
	}
	source.SSHJump = jumps
	return source, nil
}

func toInternalConfigSnapshot(cfg Config) image.ConfigSnapshot {
	sources := make([]image.ImageSource, len(cfg.ImageSources))
	for i, src := range cfg.ImageSources {
		sources[i] = toInternalImageSource(src)
	}
	profiles := make([]image.SSHProfile, len(cfg.SSHProfiles))
	for i, p := range cfg.SSHProfiles {
		profiles[i] = toInternalSSHProfile(p)
	}
	return image.ConfigSnapshot{
		DockerCLIPath: cfg.DockerCLIPath,
		Language:      cfg.Language,
		ImageSources:  sources,
		SSHProfiles:   profiles,
	}
}

func toInternalImageSource(s ImageSource) image.ImageSource {
	jumps := make([]image.SSHConnection, len(s.SSHJump))
	for i, j := range s.SSHJump {
		jumps[i] = image.SSHConnection{
			ID:             j.ID,
			Host:           j.Host,
			Port:           j.Port,
			Username:       j.Username,
			Password:       j.Password,
			PrivateKey:     j.PrivateKey,
			PrivateKeyPath: j.PrivateKeyPath,
			KeyPassphrase:  j.KeyPassphrase,
		}
	}
	return image.ImageSource{
		ID:                   s.ID,
		Name:                 s.Name,
		Kind:                 s.Kind,
		SSHProfileID:         s.SSHProfileID,
		DockerCommand:        s.DockerCommand,
		SudoPassword:         s.SudoPassword,
		SSHHost:              s.SSHHost,
		SSHPort:              s.SSHPort,
		SSHUsername:          s.SSHUsername,
		SSHPassword:          s.SSHPassword,
		SSHPrivateKey:        s.SSHPrivateKey,
		SSHPrivateKeyPath:    s.SSHPrivateKeyPath,
		SSHKeyPassphrase:     s.SSHKeyPassphrase,
		SSHJump:              jumps,
		RegistryURL:          s.RegistryURL,
		RegistryUsername:     s.RegistryUsername,
		RegistryPassword:     s.RegistryPassword,
		RegistryTransport:    s.RegistryTransport,
		RegistryCAPath:       s.RegistryCAPath,
		RegistryCAPEM:        s.RegistryCAPEM,
		RegistryRepositories: append([]string(nil), s.RegistryRepositories...),
	}
}

func fromInternalImageSource(s image.ImageSource) ImageSource {
	jumps := make([]SSHConnection, len(s.SSHJump))
	for i, j := range s.SSHJump {
		jumps[i] = SSHConnection{
			ID:             j.ID,
			Host:           j.Host,
			Port:           j.Port,
			Username:       j.Username,
			Password:       j.Password,
			PrivateKey:     j.PrivateKey,
			PrivateKeyPath: j.PrivateKeyPath,
			KeyPassphrase:  j.KeyPassphrase,
		}
	}
	return ImageSource{
		ID:                   s.ID,
		Name:                 s.Name,
		Kind:                 s.Kind,
		SSHProfileID:         s.SSHProfileID,
		DockerCommand:        s.DockerCommand,
		SudoPassword:         s.SudoPassword,
		SSHHost:              s.SSHHost,
		SSHPort:              s.SSHPort,
		SSHUsername:          s.SSHUsername,
		SSHPassword:          s.SSHPassword,
		SSHPrivateKey:        s.SSHPrivateKey,
		SSHPrivateKeyPath:    s.SSHPrivateKeyPath,
		SSHKeyPassphrase:     s.SSHKeyPassphrase,
		SSHJump:              jumps,
		RegistryURL:          s.RegistryURL,
		RegistryUsername:     s.RegistryUsername,
		RegistryPassword:     s.RegistryPassword,
		RegistryTransport:    s.RegistryTransport,
		RegistryCAPath:       s.RegistryCAPath,
		RegistryCAPEM:        s.RegistryCAPEM,
		RegistryRepositories: append([]string(nil), s.RegistryRepositories...),
	}
}

func toInternalSSHProfile(p SSHProfile) image.SSHProfile {
	return image.SSHProfile{
		ID:              p.ID,
		Name:            p.Name,
		Origin:          p.Origin,
		OriginAlias:     p.OriginAlias,
		Host:            p.Host,
		Port:            p.Port,
		Username:        p.Username,
		Password:        p.Password,
		PrivateKey:      p.PrivateKey,
		PrivateKeyPath:  p.PrivateKeyPath,
		KeyPassphrase:   p.KeyPassphrase,
		JumpProfileID:   p.JumpProfileID,
		OriginUpdatedAt: p.OriginUpdatedAt,
	}
}

func fromInternalSSHProfile(p image.SSHProfile) SSHProfile {
	return SSHProfile{
		ID:              p.ID,
		Name:            p.Name,
		Origin:          p.Origin,
		OriginAlias:     p.OriginAlias,
		Host:            p.Host,
		Port:            p.Port,
		Username:        p.Username,
		Password:        p.Password,
		PrivateKey:      p.PrivateKey,
		PrivateKeyPath:  p.PrivateKeyPath,
		KeyPassphrase:   p.KeyPassphrase,
		JumpProfileID:   p.JumpProfileID,
		OriginUpdatedAt: p.OriginUpdatedAt,
	}
}

func fromInternalSSHProfiles(profiles []image.SSHProfile) []SSHProfile {
	out := make([]SSHProfile, len(profiles))
	for i, p := range profiles {
		out[i] = fromInternalSSHProfile(p)
	}
	return out
}

func (s *ImageService) ServiceName() string { return "ImageService" }

func (s *ImageService) ImageBatchLimit() int {
	return s.ensureImpl().ImageBatchLimit()
}

func (s *ImageService) GetDockerStatus(sourceID string) DockerStatus {
	return s.ensureImpl().GetDockerStatus(sourceID)
}

func (s *ImageService) TestImageSourceConnection(source ImageSource) error {
	return s.ensureImpl().TestImageSourceConnection(toInternalImageSource(source))
}

func (s *ImageService) TestImageSourceConnectionSteps(ctx context.Context, source ImageSource) []ConnectionTestStep {
	return s.ensureImpl().TestImageSourceConnectionSteps(ctx, toInternalImageSource(source))
}

func (s *ImageService) ListDockerImages(sourceID string) ([]DockerImage, error) {
	return s.ensureImpl().ListDockerImages(sourceID)
}

func (s *ImageService) RefreshDockerImages(sourceID string, clientID string) error {
	return s.ensureImpl().RefreshDockerImages(sourceID, clientID)
}

func (s *ImageService) WatchDockerImages(ctx context.Context, sourceID string, clientID string) error {
	return s.ensureImpl().WatchDockerImages(ctx, sourceID, clientID)
}

func (s *ImageService) InspectDockerImage(ctx context.Context, sourceID string, imageID string) (DockerImageDetail, error) {
	return s.ensureImpl().InspectDockerImage(ctx, sourceID, imageID)
}

func (s *ImageService) PushDockerImage(sourceID string, image string) (DockerOperationResult, error) {
	return s.ensureImpl().PushDockerImage(sourceID, image)
}

func (s *ImageService) TagDockerImages(sourceID string, changes []DockerImageReferenceChange, removeSource bool) DockerImageBatchResult {
	return s.ensureImpl().TagDockerImages(sourceID, changes, removeSource)
}

func (s *ImageService) PushDockerImages(sourceID string, changes []DockerImageReferenceChange) DockerImageBatchResult {
	return s.ensureImpl().PushDockerImages(sourceID, changes)
}

func (s *ImageService) DeleteDockerImages(sourceID string, targets []DockerDeleteTarget, deleteManifest bool) DockerDeleteResult {
	return s.ensureImpl().DeleteDockerImages(sourceID, targets, deleteManifest)
}

func (s *ImageService) PrepareImageImports(ctx context.Context, sourceID string) ([]ImageImportEntry, error) {
	return s.ensureImpl().PrepareImageImports(ctx, sourceID)
}

func (s *ImageService) StartImageImports(sourceID string, entries []ImageImportEntry) (ImageExportResult, error) {
	return s.ensureImpl().StartImageImports(sourceID, entries)
}

func (s *ImageService) StartRegistryImagePulls(sourceID string, changes []DockerImageReferenceChange, options ImagePullOptions) (ImageExportResult, error) {
	return s.ensureImpl().StartRegistryImagePulls(sourceID, changes, options)
}

func (s *ImageService) ResolveImagePullPlatforms(ctx context.Context, sourceID, image string, options ImagePullOptions) ([]string, error) {
	return s.ensureImpl().ResolveImagePullPlatforms(ctx, sourceID, image, options)
}

func (s *ImageService) GetImageTasks() ImageTaskSnapshot {
	return s.ensureImpl().GetImageTasks()
}

func (s *ImageService) ClearImageTasks() ImageTaskSnapshot {
	return s.ensureImpl().ClearImageTasks()
}

func (s *ImageService) CancelImageTask(id string) error {
	return s.ensureImpl().CancelImageTask(id)
}

func (s *ImageService) RetryImageExport(id string) (ImageExportResult, error) {
	return s.ensureImpl().RetryImageExport(id)
}

func (s *ImageService) RetryImageTask(id string) (ImageExportResult, error) {
	return s.ensureImpl().RetryImageTask(id)
}

func (s *ImageService) OpenImageTaskFolder(id string) error {
	return s.ensureImpl().OpenImageTaskFolder(id)
}

func (s *ImageService) StartImageExport(sourceID, imageID string, estimatedSize int64) (ImageExportResult, error) {
	return s.ensureImpl().StartImageExport(sourceID, imageID, estimatedSize)
}

func (s *ImageService) StartImageExports(sourceID string, imageIDs []string, estimatedSizes []int64) (ImageExportResult, error) {
	return s.ensureImpl().StartImageExports(sourceID, imageIDs, estimatedSizes)
}

func (s *ImageService) StartImagePulls(sourceID string, images []string, options ImagePullOptions) (ImageExportResult, error) {
	return s.ensureImpl().StartImagePulls(sourceID, images, options)
}

func (s *ImageService) StartImageTagChanges(sourceID string, changes []DockerImageReferenceChange, removeSource bool) (ImageExportResult, error) {
	return s.ensureImpl().StartImageTagChanges(sourceID, changes, removeSource)
}
