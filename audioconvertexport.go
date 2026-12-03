package main

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// audioFilePlan 是一条音频的落盘位置，全部落点在写出前确定。
type audioFilePlan struct {
	source string // 音频文件绝对路径
	dir    string // 目标子目录绝对路径
	stem   string // 去扩展名后的文件名
}

type audioExportLayout struct {
	files []audioFilePlan
	// 预留本批要用到的子目录名，即使某个音频更换扩展名后和子目录重名。
	directories map[string]struct{}
}

// ConvertExport 顺序转换一批音频，每个 item 就是一首歌。
// 取消只停止尚未开始的文件，已开始的写完整。
func (s *AudioConvertService) ConvertExport(ctx context.Context, req AudioExportRequest) (AudioExportResult, error) {
	formats, err := req.validate()
	if err != nil {
		return AudioExportResult{}, err
	}
	paths := s.findTools()
	if !paths.ready() {
		return AudioExportResult{}, userError("errors.audio.toolsMissing")
	}
	outputDir, err := audioExportDirectory(req.OutputDir)
	if err != nil {
		return AudioExportResult{}, err
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	if req.RunID != "" {
		s.mu.Lock()
		if s.runs[req.RunID] != nil {
			s.mu.Unlock()
			return AudioExportResult{}, userError("errors.audio.exportAlreadyRunning")
		}
		s.runs[req.RunID] = cancel
		s.mu.Unlock()
		defer func() {
			s.mu.Lock()
			delete(s.runs, req.RunID)
			s.mu.Unlock()
		}()
	}

	result := AudioExportResult{Items: make([]AudioExportItemResult, len(req.Items))}
	for index, item := range req.Items {
		result.Items[index] = AudioExportItemResult{
			Path: item.Path, Total: 1, Failures: []AudioExportFailure{},
		}
	}
	if ctx.Err() != nil {
		result.Cancelled = true
		return result, nil
	}
	select {
	case <-ctx.Done():
		result.Cancelled = true
		return result, nil
	case s.exportSlot <- struct{}{}:
		defer func() { <-s.exportSlot }()
	}
	s.mu.Lock()
	s.active = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.active = nil
		s.mu.Unlock()
	}()

	// 所有落点在写出前确定，避免导出目录位于来源内时把本批刚转换的文件再读入。
	layout := buildAudioExportLayout(req.Items, outputDir, req.KeepStructure)
	for index := range req.Items {
		if ctx.Err() != nil {
			break
		}
		row := &result.Items[index]
		s.reportAudioProgress(req.RunID, index, row)
		outputPath, renamed, err := s.convertAudioItem(ctx, paths.ffmpeg, layout.files[index], req.Items[index], formats[index], layout.directories)
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			break
		}
		if err != nil {
			row.fail(filepath.Base(req.Items[index].Path), err)
		} else {
			row.OutputPath, row.Renamed = outputPath, renamed
		}
		row.Processed = 1
		s.reportAudioProgress(req.RunID, index, row)
	}
	result.Cancelled = ctx.Err() != nil
	return result, nil
}

// buildAudioExportLayout 依据 KeepStructure 与 Root 计算每条音频的目标子目录与文件名。
func buildAudioExportLayout(items []AudioExportItem, outputDir string, keepStructure bool) audioExportLayout {
	layout := audioExportLayout{
		files:       make([]audioFilePlan, len(items)),
		directories: make(map[string]struct{}),
	}
	for index, item := range items {
		source := item.Path
		if absolute, err := absoluteAudioPath(item.Path); err == nil {
			source = absolute
		}
		plan := audioFilePlan{
			source: source,
			dir:    outputDir,
			stem:   audioOutputStem(item.Path),
		}
		if keepStructure && item.Root != "" {
			if dir, ok := audioStructureDirectory(outputDir, item.Root, source); ok {
				plan.dir = dir
			}
		}
		layout.files[index] = plan
		for dir := plan.dir; dir != outputDir && dir != "." && dir != string(filepath.Separator); dir = filepath.Dir(dir) {
			layout.directories[dir] = struct{}{}
		}
	}
	return layout
}

// audioStructureDirectory 返回保留结构时的目标子目录；无法相对 Root 定位时退回平铺。
func audioStructureDirectory(outputDir, root, source string) (string, bool) {
	absoluteRoot, err := absoluteAudioPath(root)
	if err != nil {
		return "", false
	}
	relative, err := filepath.Rel(absoluteRoot, source)
	if err != nil || !audioRelativeInside(relative) {
		return "", false
	}
	return filepath.Join(outputDir, filepath.Base(absoluteRoot), filepath.Dir(relative)), true
}

// audioRelativeInside 报告相对路径是否确实位于来源文件夹内部。
func audioRelativeInside(relative string) bool {
	return relative != "" && relative != "." && relative != ".." &&
		!strings.HasPrefix(relative, ".."+string(filepath.Separator)) &&
		!filepath.IsAbs(relative)
}

func audioExportDirectory(path string) (string, error) {
	output, err := absoluteAudioPath(path)
	if err != nil {
		return "", userErrorCause("errors.audio.outputDirInvalid", err)
	}
	info, err := os.Stat(output)
	if err != nil {
		return "", userErrorCause("errors.audio.outputDirInvalid", err)
	}
	if !info.IsDir() {
		return "", userError("errors.audio.outputDirInvalid")
	}
	return output, nil
}

func (row *AudioExportItemResult) fail(relative string, err error) {
	row.Failures = append(row.Failures, AudioExportFailure{RelativePath: relative, Reason: err.Error()})
}

func (s *AudioConvertService) reportAudioProgress(runID string, index int, row *AudioExportItemResult) {
	s.emitProgress(audioExportProgress{RunID: runID, ItemIndex: index, Processed: row.Processed, Total: row.Total})
}

// convertAudioItem 转换一首歌并独占发布结果，返回最终路径与是否因重名改号。
func (s *AudioConvertService) convertAudioItem(ctx context.Context, ffmpeg string, plan audioFilePlan, item AudioExportItem, format audioFormat, directories map[string]struct{}) (string, bool, error) {
	if err := ctx.Err(); err != nil {
		return "", false, err
	}
	info, err := os.Lstat(plan.source)
	if err != nil || !info.Mode().IsRegular() {
		return "", false, userErrorCause("errors.audio.inputReadFailed", err)
	}
	if err := os.MkdirAll(plan.dir, 0o777); err != nil {
		return "", false, userErrorCause("errors.audio.outputPrepareFailed", err)
	}
	staging, err := os.MkdirTemp(plan.dir, ".audio-convert-")
	if err != nil {
		return "", false, userErrorCause("errors.audio.outputPrepareFailed", err)
	}
	defer os.RemoveAll(staging)
	tempPath := filepath.Join(staging, "output"+format.ext)
	// 整个已开始的文件，包括成功后的发布，继续执行到完成。
	args := audioFFmpegArgs(plan.source, tempPath, item, format)
	stderr, err := s.command(context.WithoutCancel(ctx), ffmpeg, args...).CombinedOutput()
	if err != nil {
		return "", false, audioConversionError(stderr, err)
	}

	converted, err := os.Open(tempPath)
	if err != nil {
		return "", false, userErrorCause("errors.audio.outputWriteFailed", err)
	}
	defer converted.Close()
	path, renamed, err := claimAudioPath(plan.dir, plan.stem, format.ext, func(path string) error {
		if _, reserved := directories[path]; reserved {
			return fs.ErrExist
		}
		return writeAudioOutput(path, converted)
	})
	if err != nil {
		return "", false, userErrorCause("errors.audio.outputWriteFailed", err)
	}
	return path, renamed, nil
}

// writeAudioOutput 独占创建成品，避免覆盖源文件和在导出期间出现的重名文件。
func writeAudioOutput(path string, converted *os.File) error {
	if _, err := converted.Seek(0, io.SeekStart); err != nil {
		return err
	}
	output, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o666)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(output, converted)
	if err := errors.Join(copyErr, output.Close()); err != nil {
		return errors.Join(err, os.Remove(path))
	}
	return nil
}
