package main

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const audioExportProgressEvent = "audio-convert:progress"

type AudioToolAvailability struct {
	FFmpeg  bool `json:"ffmpeg"`
	FFprobe bool `json:"ffprobe"`
}

// AudioExportItem 是一条音频及其最终参数，继承已在配置层解析完成。
type AudioExportItem struct {
	Path        string `json:"path"` // 音频文件绝对路径
	Root        string `json:"root"` // 来源文件夹绝对路径；散文件为空
	Format      string `json:"format"`
	BitrateKbps int    `json:"bitrateKbps"` // 无损格式传 0
	SampleRate  int    `json:"sampleRate"`  // 0 表示跟随源
	Channels    int    `json:"channels"`    // 0 表示跟随源
	Volume      *int   `json:"volume"`      // 百分比：100 为原始音量，0 为静音；nil 按 100 处理
}

type AudioExportRequest struct {
	RunID         string            `json:"runID,omitempty"`
	Items         []AudioExportItem `json:"items"`
	OutputDir     string            `json:"outputDir"`
	KeepStructure bool              `json:"keepStructure"`
}

// AudioSourceFile 是导入路径枚举出的一条音频，用于生成逐条音频行。
type AudioSourceFile struct {
	Path         string `json:"path"`         // 音频文件绝对路径
	Root         string `json:"root"`         // 来源文件夹绝对路径；散文件为空
	RelativePath string `json:"relativePath"` // 相对 Root 的路径，散文件为文件名
	Name         string `json:"name"`         // 展示用文件名
}

type AudioExportFailure struct {
	RelativePath string `json:"relativePath"`
	Reason       string `json:"reason"`
}

// AudioExportItemResult 是单条音频的导出结果，失败时 OutputPath 为空。
type AudioExportItemResult struct {
	Path       string               `json:"path"`
	Total      int                  `json:"total"`
	Processed  int                  `json:"processed"`
	OutputPath string               `json:"outputPath,omitempty"`
	Renamed    bool                 `json:"renamed"`
	Failures   []AudioExportFailure `json:"failures"`
}

type AudioExportResult struct {
	Cancelled bool                    `json:"cancelled"`
	Items     []AudioExportItemResult `json:"items"`
}

type audioExportProgress struct {
	RunID     string `json:"runID"`
	ItemIndex int    `json:"itemIndex"`
	Processed int    `json:"processed"`
	Total     int    `json:"total"`
}

type AudioConvertService struct {
	lookPath      func(string) (string, error)
	command       func(context.Context, string, ...string) *exec.Cmd
	openFolder    func(string) error
	pickDirectory func() (string, error)
	probeWorkers  func(int) int
	emitProgress  func(audioExportProgress)
	exportSlot    chan struct{}
	mu            sync.Mutex
	runs          map[string]context.CancelFunc
	active        context.CancelFunc

	// 试听预览：临时目录与 token 映射独立于导出锁，导出进行中仍可试听。
	previewMu      sync.Mutex
	previewDir     string
	previewTokens  map[string]string
	previewCache   map[string]string
	previewPending map[string]*audioPreviewCall
}

func NewAudioConvertService() *AudioConvertService {
	return &AudioConvertService{
		lookPath:       exec.LookPath,
		command:        exec.CommandContext,
		openFolder:     openLocalFolder,
		pickDirectory:  chooseAudioDirectory,
		probeWorkers:   defaultAudioProbeWorkers,
		exportSlot:     make(chan struct{}, 1),
		runs:           make(map[string]context.CancelFunc),
		previewTokens:  make(map[string]string),
		previewCache:   make(map[string]string),
		previewPending: make(map[string]*audioPreviewCall),
		emitProgress: func(progress audioExportProgress) {
			if app := application.Get(); app != nil {
				app.Event.Emit(audioExportProgressEvent, progress)
			}
		},
	}
}

type audioToolPaths struct {
	ffmpeg  string
	ffprobe string
}

func (s *AudioConvertService) findTools() audioToolPaths {
	ffmpeg, ffmpegErr := s.lookPath("ffmpeg")
	ffprobe, ffprobeErr := s.lookPath("ffprobe")
	if ffmpegErr != nil {
		ffmpeg = ""
	}
	if ffprobeErr != nil {
		ffprobe = ""
	}
	return audioToolPaths{ffmpeg: ffmpeg, ffprobe: ffprobe}
}

func (p audioToolPaths) ready() bool { return p.ffmpeg != "" && p.ffprobe != "" }

// ProbeTools 分别返回 PATH 中是否存在 ffmpeg 和 ffprobe。
func (s *AudioConvertService) ProbeTools() AudioToolAvailability {
	paths := s.findTools()
	return AudioToolAvailability{FFmpeg: paths.ffmpeg != "", FFprobe: paths.ffprobe != ""}
}

// OpenConvertFolder 在系统文件管理器中打开一个来源或导出目录。
// 传入文件时打开其所在目录，传入目录时打开目录本身。只做只读动作，不影响导出状态。
func (s *AudioConvertService) OpenConvertFolder(path string) error {
	target := strings.TrimSpace(path)
	if target == "" {
		return userError("errors.audio.folderUnavailable")
	}
	if err := s.openFolder(target); err != nil {
		return userErrorCause("errors.audio.folderOpenFailed", err)
	}
	return nil
}

// CountAudiosInPath 对普通文件返回 0 或 1，对目录递归统计音频文件。
func (s *AudioConvertService) CountAudiosInPath(ctx context.Context, path string) (int, error) {
	return s.countAudios(ctx, path, "")
}

// CountAudiosInFolder 递归统计一个目录中的音频文件。
func (s *AudioConvertService) CountAudiosInFolder(ctx context.Context, path string) (int, error) {
	return s.countAudios(ctx, path, "folder")
}

// ProbeInputKind 返回路径对应的来源类型 file 或 folder。符号链接不跟随。
func (s *AudioConvertService) ProbeInputKind(path string) (string, error) {
	absolute, err := absoluteAudioPath(path)
	if err != nil {
		return "", userErrorCause("errors.audio.inputReadFailed", err)
	}
	info, err := os.Lstat(absolute)
	if err != nil {
		return "", userErrorCause("errors.audio.inputReadFailed", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return "", userError("errors.audio.inputTypeInvalid")
	}
	if info.IsDir() {
		return "folder", nil
	}
	if info.Mode().IsRegular() {
		return "file", nil
	}
	return "", userError("errors.audio.inputTypeInvalid")
}

func (s *AudioConvertService) countAudios(ctx context.Context, path, kind string) (int, error) {
	paths := s.findTools()
	if !paths.ready() {
		return 0, userError("errors.audio.toolsMissing")
	}
	count := 0
	err := s.visitAudios(ctx, paths.ffprobe, path, kind, func(audioInput) { count++ })
	return count, err
}

// ListAudios 枚举一个路径下的音频，供前端生成逐条音频行。
// 传入音频文件时返回一条（Root 为空）；传入文件夹时递归返回其中确认含音频流的文件。
func (s *AudioConvertService) ListAudios(ctx context.Context, path string) ([]AudioSourceFile, error) {
	tools := s.findTools()
	if !tools.ready() {
		return nil, userError("errors.audio.toolsMissing")
	}
	absolute, err := absoluteAudioPath(path)
	if err != nil {
		return nil, userErrorCause("errors.audio.inputReadFailed", err)
	}
	info, err := os.Lstat(absolute)
	if err != nil {
		return nil, userErrorCause("errors.audio.inputReadFailed", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return []AudioSourceFile{}, nil
	}
	root := ""
	if info.IsDir() {
		root = absolute
	}
	files := []AudioSourceFile{}
	err = s.visitAudios(ctx, tools.ffprobe, absolute, "", func(input audioInput) {
		files = append(files, AudioSourceFile{
			Path:         input.path,
			Root:         root,
			RelativePath: input.relativePath,
			Name:         filepath.Base(input.path),
		})
	})
	return files, err
}

type audioInput struct {
	path         string
	relativePath string
}

type audioCandidate struct {
	absolute string
	relative string
}

// defaultAudioProbeWorkers 取 min(NumCPU, 8)，且不超过候选数。
func defaultAudioProbeWorkers(jobs int) int {
	workers := runtime.NumCPU()
	if workers > 8 {
		workers = 8
	}
	if workers < 1 {
		workers = 1
	}
	if jobs > 0 && workers > jobs {
		workers = jobs
	}
	return workers
}

// visitAudios 只把确认含音频流的常规文件交给统计、枚举或导出。
// 明显不是音频的扩展名直接跳过；其余文件用有限工作池并发探测。符号链接不跟随。
// kind 为空时按路径本身判断 file/folder，传入 folder 时要求该路径是目录。
// 回调发生在全部探测结束之后，并按相对路径排序，因此顺序稳定。
// 取消或单个文件探测失败不会丢掉已经确认的结果。
func (s *AudioConvertService) visitAudios(ctx context.Context, ffprobe, target, kind string, visit func(audioInput)) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	path, err := absoluteAudioPath(target)
	if err != nil {
		return userErrorCause("errors.audio.inputReadFailed", err)
	}
	info, err := os.Lstat(path)
	if err != nil {
		return userErrorCause("errors.audio.inputReadFailed", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return nil
	}
	if kind == "" {
		if info.IsDir() {
			kind = "folder"
		} else if info.Mode().IsRegular() {
			kind = "file"
		}
	} else if kind == "file" && info.IsDir() {
		kind = "folder"
	}
	if (kind == "folder" && !info.IsDir()) || (kind == "file" && info.IsDir()) {
		return userError("errors.audio.inputTypeInvalid")
	}
	candidates, walkErr := collectAudioCandidates(ctx, path, info)
	if walkErr != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	inputs, probeErr := s.probeAudioCandidates(ctx, ffprobe, candidates)
	slices.SortFunc(inputs, func(a, b audioInput) int {
		return strings.Compare(a.relativePath, b.relativePath)
	})
	for _, input := range inputs {
		visit(input)
	}
	if walkErr != nil {
		return walkErr
	}
	return probeErr
}

func collectAudioCandidates(ctx context.Context, root string, info os.FileInfo) ([]audioCandidate, error) {
	if info.Mode().IsRegular() {
		relative := filepath.Base(root)
		if skipAudioProbeByExtension(relative) {
			return nil, nil
		}
		return []audioCandidate{{absolute: root, relative: relative}}, nil
	}
	if !info.IsDir() {
		return nil, nil
	}
	var candidates []audioCandidate
	err := filepath.WalkDir(root, func(current string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return userErrorCause("errors.audio.inputReadFailed", walkErr)
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		relative, err := filepath.Rel(root, current)
		if err != nil {
			return userErrorCause("errors.audio.inputReadFailed", err)
		}
		if skipAudioProbeByExtension(relative) {
			return nil
		}
		candidates = append(candidates, audioCandidate{absolute: current, relative: relative})
		return nil
	})
	return candidates, err
}

// probeAudioCandidates 并发探测候选文件。领取下一项前先看 ctx。
// 取消或探测失败都不会丢掉已经确认的结果；探测失败只停止尚未领取的任务。
func (s *AudioConvertService) probeAudioCandidates(ctx context.Context, ffprobe string, candidates []audioCandidate) ([]audioInput, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(candidates) == 0 {
		return nil, nil
	}
	workers := defaultAudioProbeWorkers(len(candidates))
	if s.probeWorkers != nil {
		workers = s.probeWorkers(len(candidates))
	}
	if workers < 1 {
		workers = 1
	}
	if workers > len(candidates) {
		workers = len(candidates)
	}

	jobs := make(chan audioCandidate)
	claimCtx, stopClaim := context.WithCancel(ctx)
	defer stopClaim()

	var (
		wg       sync.WaitGroup
		mu       sync.Mutex
		probeErr error
		found    []audioInput
	)
	setErr := func(err error) {
		if err == nil {
			return
		}
		mu.Lock()
		if probeErr == nil {
			probeErr = err
		}
		mu.Unlock()
		// 父 ctx 取消时子 ctx 会跟着结束。探测本身失败则停掉还没领取的任务。
		if ctx.Err() == nil {
			stopClaim()
		}
	}

	wg.Add(workers)
	for range workers {
		go func() {
			defer wg.Done()
			for {
				if claimCtx.Err() != nil {
					return
				}
				var (
					candidate audioCandidate
					ok        bool
				)
				select {
				case <-claimCtx.Done():
					return
				case candidate, ok = <-jobs:
					if !ok {
						return
					}
				}
				if claimCtx.Err() != nil {
					return
				}
				input, err := s.probeAudioFile(ctx, ffprobe, candidate)
				if err != nil {
					setErr(err)
					return
				}
				if input == nil {
					continue
				}
				mu.Lock()
				found = append(found, *input)
				mu.Unlock()
			}
		}()
	}

	finish := func() ([]audioInput, error) {
		close(jobs)
		wg.Wait()
		mu.Lock()
		err := probeErr
		mu.Unlock()
		return found, err
	}
	for _, candidate := range candidates {
		select {
		case <-claimCtx.Done():
			return finish()
		case jobs <- candidate:
		}
	}
	return finish()
}

func (s *AudioConvertService) probeAudioFile(ctx context.Context, ffprobe string, candidate audioCandidate) (*audioInput, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	output, err := s.command(ctx, ffprobe, audioFFprobeArgs(candidate.absolute)...).Output()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return nil, err
		}
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			// ffprobe 也用非零退出码报告不能识别为媒体的常规文件。
			return nil, nil
		}
		return nil, userErrorCause("errors.audio.probeFailed", err)
	}
	hasAudio, err := probeHasAudio(output)
	if err != nil {
		return nil, userErrorCause("errors.audio.probeFailed", err)
	}
	if !hasAudio {
		return nil, nil
	}
	return &audioInput{path: candidate.absolute, relativePath: candidate.relative}, nil
}

func absoluteAudioPath(path string) (string, error) {
	if path == "" {
		return "", fs.ErrInvalid
	}
	return filepath.Abs(path)
}

// CancelExport 停止指定批次后续的探测和转换。原导出调用会等当前文件完成后返回已处理结果。
// runID 为空时取消正在运行的那一批。
func (s *AudioConvertService) CancelExport(runID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cancel := s.active
	if runID != "" {
		cancel = s.runs[runID]
	}
	if cancel != nil {
		cancel()
	}
}
