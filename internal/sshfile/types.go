package sshfile

import (
	"context"
	"path"
	"strings"
	"sync"
	"time"

	internalssh "tinkerkit/internal/ssh"
)

const (
	fileTaskTypeUpload           = "upload"
	fileTaskTypeDownload         = "download"
	fileTaskTypeSize             = "size"
	fileTaskTypeCopy             = "copy"
	fileTaskTypeMove             = "move"
	fileTaskTypeExtract          = "extract"
	fileTaskTypeCompress         = "compress"
	fileTaskQueued               = "queued"
	fileTaskScanning             = "scanning"
	fileTaskRunning              = "running"
	fileTaskSuccess              = "success"
	fileTaskFailed               = "failed"
	fileTaskCanceled             = "canceled"
	fileTaskConflict             = "conflict"
	fileTasksEventName           = "ssh-files:tasks"
	directoryLoadingEventName    = "ssh-files:directory-loading"
	remoteSearchResultsEventName = "ssh-files:search-results"
)

const (
	remoteFileOperationCopy     = fileTaskTypeCopy
	remoteFileOperationMove     = fileTaskTypeMove
	remoteFileOperationRename   = "rename"
	remoteFileOperationDelete   = "delete"
	remoteFileOperationExtract  = fileTaskTypeExtract
	remoteFileOperationCompress = fileTaskTypeCompress
)

const (
	remoteFileConflictAsk       = "ask"
	remoteFileConflictOverwrite = "overwrite"
	remoteFileConflictKeepBoth  = "keep-both"
)

const (
	remoteFileSearchName           = "name"
	remoteFileSearchContent        = "content"
	remoteFileSearchScopeCurrent   = "current"
	remoteFileSearchScopeRecursive = "recursive"
	remoteFileSearchTimeout        = 5 * time.Minute
)

// FileSource 是 SSH 文件管理中的可浏览源；同一连接可被多个源引用。
type FileSource struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	SSHProfileID  string   `json:"sshProfileID"`
	DefaultPath   string   `json:"defaultPath"`
	FavoritePaths []string `json:"favoritePaths,omitempty"`
}

type RemoteFileEntry struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	IsDir      bool   `json:"isDir"`
	IsSymlink  bool   `json:"isSymlink"`
	Size       int64  `json:"size"`
	ModifiedAt string `json:"modifiedAt"`
	CreatedAt  string `json:"createdAt"`
}

// RemoteDirectoryListing 是一次远程目录读取结果，Path 为实际列出的绝对路径。
// 请求路径为空时 Path 为 SFTP 工作目录（通常是 SSH 登录目录），而不是 "/"。
type RemoteDirectoryListing struct {
	Path    string            `json:"path"`
	Entries []RemoteFileEntry `json:"entries"`
}

type RemoteFileOperationResult struct {
	Conflicts []string `json:"conflicts,omitempty"`
}

// ConfigSnapshot 是文件管理所需的配置只读快照。
type ConfigSnapshot struct {
	FileSources          []FileSource
	SSHProfiles          []internalssh.Profile
	Language             string
	TaskConcurrency      int
	TaskChunkConcurrency int
}

// ConfigStore 抽象配置持久化，由根包 ConfigService 实现。
type ConfigStore interface {
	Snapshot() ConfigSnapshot
	UpdateFileSources(mutator func(sources []FileSource, profiles []internalssh.Profile) ([]FileSource, error)) error
}

// State 允许根包 FileService 与核心引擎共享同一份会话和任务状态存储。
type State struct {
	SessionMu    *sync.Mutex
	Sessions     *map[string]*PersistentSFTPSession
	TaskMu       *sync.Mutex
	Tasks        *map[string]*FileTaskState
	TaskOrder    *[]string
	TaskRevision *uint64
}

type Options struct {
	Store                ConfigStore
	AcquireTaskSlot      func(ctx context.Context) (func(), error)
	EmitEvent            func(name string, payload any)
	ChooseDownloadTarget func(remotePaths []string, chooseDirectory bool) (string, error)
	OpenLocalFolder      func(path string) error
	State                *State
}

type Service struct {
	store                ConfigStore
	acquireTaskSlotFn    func(ctx context.Context) (func(), error)
	emitEvent            func(name string, payload any)
	chooseDownloadTarget func(remotePaths []string, chooseDirectory bool) (string, error)
	openLocalFolder      func(path string) error

	sessionMu    *sync.Mutex
	sessions     *map[string]*PersistentSFTPSession
	taskMu       *sync.Mutex
	tasks        *map[string]*FileTaskState
	taskOrder    *[]string
	taskRevision *uint64
}

func NewService(opts Options) *Service {
	state := opts.State
	if state == nil {
		sessionMu := sync.Mutex{}
		sessions := map[string]*PersistentSFTPSession{}
		taskMu := sync.Mutex{}
		tasks := map[string]*FileTaskState{}
		var taskOrder []string
		var taskRevision uint64
		state = &State{
			SessionMu:    &sessionMu,
			Sessions:     &sessions,
			TaskMu:       &taskMu,
			Tasks:        &tasks,
			TaskOrder:    &taskOrder,
			TaskRevision: &taskRevision,
		}
	} else {
		if state.SessionMu == nil {
			mu := sync.Mutex{}
			state.SessionMu = &mu
		}
		if state.Sessions == nil {
			sessions := map[string]*PersistentSFTPSession{}
			state.Sessions = &sessions
		} else if *state.Sessions == nil {
			*state.Sessions = map[string]*PersistentSFTPSession{}
		}
		if state.TaskMu == nil {
			mu := sync.Mutex{}
			state.TaskMu = &mu
		}
		if state.Tasks == nil {
			tasks := map[string]*FileTaskState{}
			state.Tasks = &tasks
		} else if *state.Tasks == nil {
			*state.Tasks = map[string]*FileTaskState{}
		}
		if state.TaskOrder == nil {
			var order []string
			state.TaskOrder = &order
		}
		if state.TaskRevision == nil {
			var rev uint64
			state.TaskRevision = &rev
		}
	}
	return &Service{
		store:                opts.Store,
		acquireTaskSlotFn:    opts.AcquireTaskSlot,
		emitEvent:            opts.EmitEvent,
		chooseDownloadTarget: opts.ChooseDownloadTarget,
		openLocalFolder:      opts.OpenLocalFolder,
		sessionMu:            state.SessionMu,
		sessions:             state.Sessions,
		taskMu:               state.TaskMu,
		tasks:                state.Tasks,
		taskOrder:            state.TaskOrder,
		taskRevision:         state.TaskRevision,
	}
}

func (s *Service) SetEventEmitter(emit func(string, any)) {
	if s != nil {
		s.emitEvent = emit
	}
}

func (s *Service) SetAcquireTaskSlot(fn func(ctx context.Context) (func(), error)) {
	if s != nil {
		s.acquireTaskSlotFn = fn
	}
}

func (s *Service) acquireTaskSlot(ctx context.Context, taskID string) (func(), bool) {
	if s == nil || s.acquireTaskSlotFn == nil {
		return func() {}, true
	}
	release, err := s.acquireTaskSlotFn(ctx)
	if err != nil {
		s.FinishFileTask(taskID, err)
		return nil, false
	}
	if release == nil {
		release = func() {}
	}
	return release, true
}

func (s *Service) configSnapshot() ConfigSnapshot {
	if s == nil || s.store == nil {
		return ConfigSnapshot{
			FileSources:          []FileSource{},
			SSHProfiles:          []internalssh.Profile{},
			TaskConcurrency:      2,
			TaskChunkConcurrency: 4,
		}
	}
	return s.store.Snapshot()
}

func CopyFileSources(items []FileSource) []FileSource {
	copied := append([]FileSource(nil), items...)
	for index := range copied {
		copied[index].FavoritePaths = append([]string(nil), items[index].FavoritePaths...)
	}
	return copied
}

func copyFileSources(items []FileSource) []FileSource { return CopyFileSources(items) }

func userError(key string) error { return internalssh.UserError(key) }

func userErrorParams(key string, params map[string]any) error {
	return internalssh.UserErrorParams(key, params)
}

func userErrorCause(key string, cause error) error {
	return internalssh.UserErrorCause(key, cause)
}

func userErrorParamsCause(key string, params map[string]any, cause error) error {
	return internalssh.UserErrorParamsCause(key, params, cause)
}

func localizedErrorKey(err error) string { return internalssh.LocalizedErrorKey(err) }

func clampTaskLimit(value int) int {
	if value < 1 {
		return 1
	}
	if value > 16 {
		return 16
	}
	return value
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

func validPathValue(p string, maxLength int) bool {
	if p == "" || len(p) > maxLength {
		return false
	}
	for _, r := range p {
		if r == '\x00' || r == '\n' || r == '\r' || r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func validSSHHost(host string) bool {
	if !validConfigValue(host, 255) || strings.HasPrefix(host, "-") {
		return false
	}
	for _, r := range host {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || strings.ContainsRune(".-:_[]", r) {
			continue
		}
		return false
	}
	return true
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
		favoritePath = NormalizedRemotePath(favoritePath)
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

func NormalizedRemotePath(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return "/"
	}
	if !strings.HasPrefix(value, "/") {
		value = "/" + value
	}
	return path.Clean(value)
}

func normalizedRemotePath(value string) string { return NormalizedRemotePath(value) }
