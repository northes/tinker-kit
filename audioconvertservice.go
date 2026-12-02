package main

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const audioExportProgressEvent = "audio-convert:progress"

type AudioToolAvailability struct {
	FFmpeg  bool `json:"ffmpeg"`
	FFprobe bool `json:"ffprobe"`
}

type AudioExportItem struct {
	Type string `json:"type"`
	Path string `json:"path"`
}

type AudioExportRequest struct {
	RunID       string            `json:"runID,omitempty"`
	Items       []AudioExportItem `json:"items"`
	OutputDir   string            `json:"outputDir"`
	Format      string            `json:"format"`
	BitrateKbps int               `json:"bitrateKbps"`
	SampleRate  int               `json:"sampleRate"`
	Channels    int               `json:"channels"`
}

type AudioExportFailure struct {
	RelativePath string `json:"relativePath"`
	Reason       string `json:"reason"`
}

type AudioExportFile struct {
	RelativePath string `json:"relativePath"`
	OutputPath   string `json:"outputPath"`
	Renamed      bool   `json:"renamed"`
}

type AudioExportItemResult struct {
	Path      string               `json:"path"`
	Total     int                  `json:"total"`
	Processed int                  `json:"processed"`
	OutputDir string               `json:"outputDir,omitempty"`
	Renamed   bool                 `json:"renamed"`
	Files     []AudioExportFile    `json:"files"`
	Failures  []AudioExportFailure `json:"failures"`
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
	lookPath     func(string) (string, error)
	command      func(context.Context, string, ...string) *exec.Cmd
	emitProgress func(audioExportProgress)
	exportSlot   chan struct{}
	mu           sync.Mutex
	runs         map[string]context.CancelFunc
	active       context.CancelFunc
}

func NewAudioConvertService() *AudioConvertService {
	return &AudioConvertService{
		lookPath:   exec.LookPath,
		command:    exec.CommandContext,
		exportSlot: make(chan struct{}, 1),
		runs:       make(map[string]context.CancelFunc),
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

// CountAudiosInPath 对普通文件返回 0 或 1，对目录递归统计音频文件。
func (s *AudioConvertService) CountAudiosInPath(ctx context.Context, path string) (int, error) {
	return s.countAudios(ctx, path, "")
}

// CountAudiosInFolder 递归统计一个目录中的音频文件。
func (s *AudioConvertService) CountAudiosInFolder(ctx context.Context, path string) (int, error) {
	return s.countAudios(ctx, path, "folder")
}

func (s *AudioConvertService) countAudios(ctx context.Context, path, kind string) (int, error) {
	paths := s.findTools()
	if !paths.ready() {
		return 0, userError("errors.audio.toolsMissing")
	}
	count := 0
	err := s.visitAudios(ctx, paths.ffprobe, AudioExportItem{Type: kind, Path: path}, func(audioInput) { count++ })
	return count, err
}

type audioInput struct {
	path         string
	relativePath string
}

// visitAudios 只把 ffprobe 确认的常规文件交给统计或导出。WalkDir 不会进入符号链接。
func (s *AudioConvertService) visitAudios(ctx context.Context, ffprobe string, item AudioExportItem, visit func(audioInput)) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	path, err := absoluteAudioPath(item.Path)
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
	if (item.Type == "folder" && !info.IsDir()) || (item.Type == "file" && info.IsDir()) {
		return userError("errors.audio.inputTypeInvalid")
	}
	probe := func(absolute, relative string) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		output, err := s.command(ctx, ffprobe, audioFFprobeArgs(absolute)...).Output()
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			var exitErr *exec.ExitError
			if errors.As(err, &exitErr) {
				// ffprobe 也用非零退出码报告不能识别为媒体的常规文件。
				return nil
			}
			return userErrorCause("errors.audio.probeFailed", err)
		}
		hasAudio, err := probeHasAudio(output)
		if err != nil {
			return userErrorCause("errors.audio.probeFailed", err)
		}
		if hasAudio {
			visit(audioInput{path: absolute, relativePath: relative})
		}
		return nil
	}
	if info.Mode().IsRegular() {
		return probe(path, filepath.Base(path))
	}
	if !info.IsDir() {
		return nil
	}
	return filepath.WalkDir(path, func(current string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return userErrorCause("errors.audio.inputReadFailed", walkErr)
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		relative, err := filepath.Rel(path, current)
		if err != nil {
			return userErrorCause("errors.audio.inputReadFailed", err)
		}
		return probe(current, relative)
	})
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
