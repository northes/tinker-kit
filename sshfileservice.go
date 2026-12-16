package main

import (
	"context"
	"path/filepath"
	"sync"

	internalssh "tinkerkit/internal/ssh"
	"tinkerkit/internal/sshfile"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type RemoteImageFile = sshfile.RemoteImageFile
type FileTask = sshfile.FileTask
type FileTaskSnapshot = sshfile.FileTaskSnapshot
type RemoteFileEntry = sshfile.RemoteFileEntry
type RemoteDirectoryListing = sshfile.RemoteDirectoryListing
type RemoteFileOperationResult = sshfile.RemoteFileOperationResult
type RemoteSearchBatch = sshfile.RemoteSearchBatch
type RemoteTextFile = sshfile.RemoteTextFile
type persistentSFTPSession = sshfile.PersistentSFTPSession
type fileTaskState = sshfile.FileTaskState

var fileServiceCores sync.Map

func toSSHFileSource(s FileSource) sshfile.FileSource {
	return sshfile.FileSource{
		ID:            s.ID,
		Name:          s.Name,
		SSHProfileID:  s.SSHProfileID,
		DefaultPath:   s.DefaultPath,
		FavoritePaths: append([]string(nil), s.FavoritePaths...),
	}
}

func fromSSHFileSource(s sshfile.FileSource) FileSource {
	return FileSource{
		ID:            s.ID,
		Name:          s.Name,
		SSHProfileID:  s.SSHProfileID,
		DefaultPath:   s.DefaultPath,
		FavoritePaths: append([]string(nil), s.FavoritePaths...),
	}
}

func toSSHFileSources(items []FileSource) []sshfile.FileSource {
	if items == nil {
		return nil
	}
	out := make([]sshfile.FileSource, len(items))
	for i, item := range items {
		out[i] = toSSHFileSource(item)
	}
	return out
}

func fromSSHFileSources(items []sshfile.FileSource) []FileSource {
	if items == nil {
		return nil
	}
	out := make([]FileSource, len(items))
	for i, item := range items {
		out[i] = fromSSHFileSource(item)
	}
	return out
}

type fileConfigStore struct {
	config *ConfigService
}

func (s *fileConfigStore) Snapshot() sshfile.ConfigSnapshot {
	if s == nil || s.config == nil {
		cfg := defaultConfig()
		return sshfile.ConfigSnapshot{
			FileSources:          toSSHFileSources(cfg.FileSources),
			SSHProfiles:          toSSHProfiles(cfg.SSHProfiles),
			Language:             cfg.Language,
			TaskConcurrency:      cfg.TaskConcurrency,
			TaskChunkConcurrency: cfg.TaskChunkConcurrency,
		}
	}
	cfg := s.config.Get()
	return sshfile.ConfigSnapshot{
		FileSources:          toSSHFileSources(cfg.FileSources),
		SSHProfiles:          toSSHProfiles(cfg.SSHProfiles),
		Language:             cfg.Language,
		TaskConcurrency:      cfg.TaskConcurrency,
		TaskChunkConcurrency: cfg.TaskChunkConcurrency,
	}
}

func (s *fileConfigStore) UpdateFileSources(mutator func(sources []sshfile.FileSource, profiles []internalssh.Profile) ([]sshfile.FileSource, error)) error {
	if s == nil || s.config == nil {
		return userError("errors.common.configNotInitialized")
	}
	return s.config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		next, err := mutator(toSSHFileSources(cfg.FileSources), toSSHProfiles(cfg.SSHProfiles))
		if err != nil {
			return toSSHMainError(err)
		}
		cfg.FileSources = fromSSHFileSources(next)
		return nil
	})
}

func chooseDownloadTargetDialog(remotePaths []string, chooseDirectory bool) (string, error) {
	app := application.Get()
	if app == nil || app.Dialog == nil {
		return "", userError("errors.common.notInitialized")
	}
	window := app.Window.Current()
	if len(remotePaths) == 1 && !chooseDirectory {
		filename := filepath.Base(remotePaths[0])
		dialog := app.Dialog.SaveFile().SetFilename(filename).CanCreateDirectories(true)
		if window != nil {
			dialog.AttachToWindow(window)
		}
		return dialog.PromptForSingleSelection()
	}
	dialog := app.Dialog.OpenFile().CanChooseFiles(false).CanChooseDirectories(true).CanCreateDirectories(true)
	if window != nil {
		dialog.AttachToWindow(window)
	}
	return dialog.PromptForSingleSelection()
}

func (s *FileService) sshFileCore() *sshfile.Service {
	if s == nil {
		return sshfile.NewService(sshfile.Options{})
	}
	if existing, ok := fileServiceCores.Load(s); ok {
		core := existing.(*sshfile.Service)
		if s.emitEvent != nil {
			core.SetEventEmitter(s.emitEvent)
		}
		return core
	}
	var store sshfile.ConfigStore
	if s.config != nil {
		store = &fileConfigStore{config: s.config}
	}
	var acquireFn func(ctx context.Context) (func(), error)
	if s.taskScheduler != nil {
		sched := s.taskScheduler
		acquireFn = func(ctx context.Context) (func(), error) {
			if err := sched.Acquire(ctx); err != nil {
				return nil, err
			}
			return sched.Release, nil
		}
	}
	core := sshfile.NewService(sshfile.Options{
		Store:                store,
		AcquireTaskSlot:      acquireFn,
		EmitEvent:            s.emitEvent,
		ChooseDownloadTarget: chooseDownloadTargetDialog,
		OpenLocalFolder:      openLocalFolder,
		State: &sshfile.State{
			SessionMu:    &s.sessionMu,
			Sessions:     &s.sessions,
			TaskMu:       &s.taskMu,
			Tasks:        &s.tasks,
			TaskOrder:    &s.taskOrder,
			TaskRevision: &s.taskRevision,
		},
	})
	actual, _ := fileServiceCores.LoadOrStore(s, core)
	return actual.(*sshfile.Service)
}

func (s *FileService) setEventEmitter(emit func(string, any)) {
	s.emitEvent = emit
	if existing, ok := fileServiceCores.Load(s); ok {
		existing.(*sshfile.Service).SetEventEmitter(emit)
	}
}

func (s *FileService) shutdown() {
	if s == nil {
		return
	}
	s.sshFileCore().Shutdown()
}

func (s *FileService) finishFileTask(taskID string, err error) {
	s.sshFileCore().FinishFileTask(taskID, err)
}

func copyFileSources(items []FileSource) []FileSource {
	return fromSSHFileSources(sshfile.CopyFileSources(toSSHFileSources(items)))
}

func normalizedRemotePath(value string) string {
	return sshfile.NormalizedRemotePath(value)
}

func (s *FileService) GetFileSources() []FileSource {
	return fromSSHFileSources(s.sshFileCore().GetFileSources())
}

func (s *FileService) SaveFileSources(sources []FileSource) error {
	return toSSHMainError(s.sshFileCore().SaveFileSources(toSSHFileSources(sources)))
}

func (s *FileService) ListRemoteFiles(ctx context.Context, sourceID, currentPath string, showHidden bool, requestID string) (RemoteDirectoryListing, error) {
	listing, err := s.sshFileCore().ListRemoteFiles(ctx, sourceID, currentPath, showHidden, requestID)
	return listing, toSSHMainError(err)
}

func (s *FileService) GetRemoteCreationTimes(ctx context.Context, sourceID string, remotePaths []string) (map[string]string, error) {
	times, err := s.sshFileCore().GetRemoteCreationTimes(ctx, sourceID, remotePaths)
	return times, toSSHMainError(err)
}

func (s *FileService) GetRemoteFileEntry(ctx context.Context, sourceID, remotePath string) (RemoteFileEntry, error) {
	entry, err := s.sshFileCore().GetRemoteFileEntry(ctx, sourceID, remotePath)
	return entry, toSSHMainError(err)
}

func (s *FileService) TestSSHFileConnection(ctx context.Context, connection SSHConnection, defaultPath string) error {
	return toSSHMainError(s.sshFileCore().TestSSHFileConnection(ctx, toSSHConnection(connection), defaultPath))
}

func (s *FileService) CreateRemoteDirectory(ctx context.Context, sourceID, remotePath string) error {
	return toSSHMainError(s.sshFileCore().CreateRemoteDirectory(ctx, sourceID, remotePath))
}

func (s *FileService) StartFileUpload(sourceID string, localPaths []string, remotePath string) (FileTaskSnapshot, error) {
	snap, err := s.sshFileCore().StartFileUpload(sourceID, localPaths, remotePath)
	return snap, toSSHMainError(err)
}

func (s *FileService) StartFileDownload(sourceID string, remotePaths []string) (FileTaskSnapshot, error) {
	snap, err := s.sshFileCore().StartFileDownload(sourceID, remotePaths)
	return snap, toSSHMainError(err)
}

func (s *FileService) OperateRemoteFiles(sourceID, operation string, remotePaths []string, target, conflictPolicy string) (RemoteFileOperationResult, error) {
	res, err := s.sshFileCore().OperateRemoteFiles(sourceID, operation, remotePaths, target, conflictPolicy)
	return res, toSSHMainError(err)
}

func (s *FileService) SearchRemoteFiles(ctx context.Context, sourceID, currentPath, query, mode, scope string, showHidden bool, requestID string) ([]RemoteFileEntry, error) {
	entries, err := s.sshFileCore().SearchRemoteFiles(ctx, sourceID, currentPath, query, mode, scope, showHidden, requestID)
	return entries, toSSHMainError(err)
}

func (s *FileService) CreateRemoteTextFile(ctx context.Context, sourceID, remotePath string) error {
	return toSSHMainError(s.sshFileCore().CreateRemoteTextFile(ctx, sourceID, remotePath))
}

func (s *FileService) ReadRemoteTextFile(ctx context.Context, sourceID, remotePath string, tailLines int) (RemoteTextFile, error) {
	file, err := s.sshFileCore().ReadRemoteTextFile(ctx, sourceID, remotePath, tailLines)
	return file, toSSHMainError(err)
}

func (s *FileService) SaveRemoteTextFile(ctx context.Context, sourceID, remotePath, content, revision string) (string, error) {
	rev, err := s.sshFileCore().SaveRemoteTextFile(ctx, sourceID, remotePath, content, revision)
	return rev, toSSHMainError(err)
}

func (s *FileService) ReadRemoteImageFile(ctx context.Context, sourceID, remotePath string) (RemoteImageFile, error) {
	file, err := s.sshFileCore().ReadRemoteImageFile(ctx, sourceID, remotePath)
	return file, toSSHMainError(err)
}

func (s *FileService) GetFileTasks() FileTaskSnapshot {
	return s.sshFileCore().GetFileTasks()
}

func (s *FileService) ClearFileTasks() FileTaskSnapshot {
	return s.sshFileCore().ClearFileTasks()
}

func (s *FileService) CancelFileTask(id string) error {
	return toSSHMainError(s.sshFileCore().CancelFileTask(id))
}

func (s *FileService) RetryFileTask(id string) (FileTaskSnapshot, error) {
	snap, err := s.sshFileCore().RetryFileTask(id)
	return snap, toSSHMainError(err)
}

func (s *FileService) OpenFileTaskFolder(id string) error {
	return toSSHMainError(s.sshFileCore().OpenFileTaskFolder(id))
}

func (s *FileService) StartRemoteFileOperation(sourceID, operation string, remotePaths []string, target, conflictPolicy string) (FileTaskSnapshot, error) {
	snap, err := s.sshFileCore().StartRemoteFileOperation(sourceID, operation, remotePaths, target, conflictPolicy)
	return snap, toSSHMainError(err)
}

func (s *FileService) ResolveRemoteFileTask(id, conflictPolicy string) (FileTaskSnapshot, error) {
	snap, err := s.sshFileCore().ResolveRemoteFileTask(id, conflictPolicy)
	return snap, toSSHMainError(err)
}

func (s *FileService) CalculateRemoteSize(sourceID, remotePath string) (FileTaskSnapshot, error) {
	snap, err := s.sshFileCore().CalculateRemoteSize(sourceID, remotePath)
	return snap, toSSHMainError(err)
}
