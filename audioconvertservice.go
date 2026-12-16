package main

import (
	"context"
	"errors"
	"net/http"

	"tinkerkit/internal/audioconvert"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	audioExportProgressEvent = "audio-convert:progress"
	audioPreviewURLPrefix    = audioconvert.PreviewURLPrefix
)

// 以下类型别名保持 Wails 导出签名与 frontend/bindings 完全一致。
type AudioToolAvailability = audioconvert.ToolAvailability
type AudioExportItem = audioconvert.ExportItem
type AudioExportRequest = audioconvert.ExportRequest
type AudioSourceFile = audioconvert.SourceFile
type AudioExportFailure = audioconvert.ExportFailure
type AudioExportItemResult = audioconvert.ExportItemResult
type AudioExportResult = audioconvert.ExportResult
type AudioPreviewRequest = audioconvert.PreviewRequest
type AudioPreview = audioconvert.Preview

type AudioConvertService struct {
	core *audioconvert.Service
}

func NewAudioConvertService() *AudioConvertService {
	return &AudioConvertService{
		core: audioconvert.NewService(audioconvert.Options{
			OpenFolder:    openLocalFolder,
			PickDirectory: chooseAudioDirectory,
			EmitProgress: func(progress audioconvert.ExportProgress) {
				if app := application.Get(); app != nil {
					app.Event.Emit(audioExportProgressEvent, progress)
				}
			},
		}),
	}
}

func toAudioMainError(err error) error {
	if err == nil {
		return nil
	}
	var le *audioconvert.LocalizedError
	if errors.As(err, &le) {
		return &localizedError{
			Key:    le.Key,
			Params: le.Params,
			Detail: le.Detail,
			cause:  le.Cause,
		}
	}
	return err
}

// ProbeTools 分别返回 PATH 中是否存在 ffmpeg 和 ffprobe。
func (s *AudioConvertService) ProbeTools() AudioToolAvailability {
	return s.core.ProbeTools()
}

// OpenConvertFolder 在系统文件管理器中打开一个来源或导出目录。
// 传入文件时打开其所在目录，传入目录时打开目录本身。只做只读动作，不影响导出状态。
func (s *AudioConvertService) OpenConvertFolder(path string) error {
	return toAudioMainError(s.core.OpenConvertFolder(path))
}

// CountAudiosInPath 对普通文件返回 0 或 1，对目录递归统计音频文件。
func (s *AudioConvertService) CountAudiosInPath(ctx context.Context, path string) (int, error) {
	count, err := s.core.CountAudiosInPath(ctx, path)
	return count, toAudioMainError(err)
}

// CountAudiosInFolder 递归统计一个目录中的音频文件。
func (s *AudioConvertService) CountAudiosInFolder(ctx context.Context, path string) (int, error) {
	count, err := s.core.CountAudiosInFolder(ctx, path)
	return count, toAudioMainError(err)
}

// ProbeInputKind 返回路径对应的来源类型 file 或 folder。符号链接不跟随。
func (s *AudioConvertService) ProbeInputKind(path string) (string, error) {
	kind, err := s.core.ProbeInputKind(path)
	return kind, toAudioMainError(err)
}

// ListAudios 枚举一个路径下的音频，供前端生成逐条音频行。
// 传入音频文件时返回一条（Root 为空）；传入文件夹时递归返回其中确认含音频流的文件。
func (s *AudioConvertService) ListAudios(ctx context.Context, path string) ([]AudioSourceFile, error) {
	files, err := s.core.ListAudios(ctx, path)
	return files, toAudioMainError(err)
}

// CancelExport 停止指定批次后续的探测和转换。原导出调用会等当前文件完成后返回已处理结果。
// runID 为空时取消正在运行的那一批。
func (s *AudioConvertService) CancelExport(runID string) {
	s.core.CancelExport(runID)
}

// ChooseDirectory 在 Go 侧发起系统目录面板，用户取消时返回空串与 nil。
// 面板不经过前端 Dialogs.OpenFile，避免它在 React 弹窗内被当作窗口模态 sheet 而静默失败。
func (s *AudioConvertService) ChooseDirectory(ctx context.Context) (string, error) {
	directory, err := s.core.ChooseDirectory(ctx)
	return directory, toAudioMainError(err)
}

// chooseAudioDirectory 发起系统目录面板。不 AttachToWindow：
// Wails 在 macOS 上会把挂了父窗口的面板作为 sheet 模态呈现，这里按需求保持非模态面板。
func chooseAudioDirectory() (string, error) {
	app := application.Get()
	if app == nil || app.Dialog == nil {
		return "", audioconvert.UserError("errors.common.notInitialized")
	}
	dialog := app.Dialog.OpenFile().CanChooseFiles(false).CanChooseDirectories(true).CanCreateDirectories(true)
	return dialog.PromptForSingleSelection()
}

// PreparePreview 返回一条音频的试听地址。
// source 直接映射原文件；adjusted 按导出参数转码到系统临时目录，不带音量滤镜。
func (s *AudioConvertService) PreparePreview(ctx context.Context, req AudioPreviewRequest) (AudioPreview, error) {
	preview, err := s.core.PreparePreview(ctx, req)
	return preview, toAudioMainError(err)
}

// ReleasePreviews 删除本次会话的全部试听临时文件并清空 token 映射。
// 应用退出时由 main 的 shutdown 钩子调用，离开标签时由前端调用。
func (s *AudioConvertService) ReleasePreviews(ctx context.Context) error {
	return toAudioMainError(s.core.ReleasePreviews(ctx))
}

// ConvertExport 顺序转换一批音频，每个 item 就是一首歌。
// 取消只停止尚未开始的文件，已开始的写完整。
func (s *AudioConvertService) ConvertExport(ctx context.Context, req AudioExportRequest) (AudioExportResult, error) {
	result, err := s.core.ConvertExport(ctx, req)
	return result, toAudioMainError(err)
}

// serveAudioPreview 输出 /audio-preview/<token> 指向的文件。
func (s *AudioConvertService) serveAudioPreview(w http.ResponseWriter, r *http.Request) {
	s.core.ServePreview(w, r)
}
