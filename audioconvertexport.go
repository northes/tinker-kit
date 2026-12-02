package main

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

type audioExportPlan struct {
	inputs []audioInput
	// 保留子目录名，即使某个音频更换扩展名后和子目录重名。
	directories map[string]struct{}
}

// ConvertExport 顺序转换一批音频。取消只停止尚未开始的文件。
func (s *AudioConvertService) ConvertExport(ctx context.Context, req AudioExportRequest) (AudioExportResult, error) {
	format, err := req.validate()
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
			Path: item.Path, Files: []AudioExportFile{}, Failures: []AudioExportFailure{},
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

	// 所有输入在写出前确定，避免导出目录位于来源内时把本批刚转换的文件再读入。
	plans := make([]audioExportPlan, len(req.Items))
	for index := range req.Items {
		if ctx.Err() != nil {
			break
		}
		row := &result.Items[index]
		kind, err := s.ProbeInputKind(req.Items[index].Path)
		if err != nil {
			relative := filepath.Base(req.Items[index].Path)
			var userErr *localizedError
			if errors.As(err, &userErr) {
				row.fail(relative, err)
			} else {
				row.fail(relative, userErrorCause("errors.audio.inputReadFailed", err))
			}
			continue
		}
		req.Items[index].Type = kind
		item := req.Items[index]
		plan := &plans[index]
		err = s.visitAudios(ctx, paths.ffprobe, item, func(input audioInput) {
			plan.inputs = append(plan.inputs, input)
		})
		row.Total = len(plan.inputs)
		if err != nil && ctx.Err() == nil {
			relative := filepath.Base(item.Path)
			if item.Type == "folder" {
				relative = "."
			}
			row.fail(relative, err)
		}
		s.reportAudioProgress(req.RunID, index, row)
	}

	for index, plan := range plans {
		if ctx.Err() != nil {
			break
		}
		if len(plan.inputs) == 0 {
			continue
		}
		s.convertAudioRow(ctx, paths.ffmpeg, outputDir, req, format, index, plan, &result.Items[index])
	}
	result.Cancelled = ctx.Err() != nil
	return result, nil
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

func (s *AudioConvertService) convertAudioRow(ctx context.Context, ffmpeg, outputDir string, req AudioExportRequest, format audioFormat, index int, plan audioExportPlan, row *AudioExportItemResult) {
	if req.Items[index].Type == "folder" {
		stem := filepath.Base(req.Items[index].Path) + "-" + req.Format
		dir, renamed, err := claimAudioPath(outputDir, stem, "", func(path string) error {
			return os.Mkdir(path, 0o777)
		})
		if err != nil {
			row.fail(".", userErrorCause("errors.audio.outputPrepareFailed", err))
			return
		}
		row.OutputDir, row.Renamed = dir, renamed
		outputDir = dir
		plan.directories = make(map[string]struct{})
		for _, input := range plan.inputs {
			for dir := filepath.Dir(input.relativePath); dir != "."; dir = filepath.Dir(dir) {
				plan.directories[filepath.Join(outputDir, dir)] = struct{}{}
			}
		}
	}

	for _, input := range plan.inputs {
		if ctx.Err() != nil {
			break
		}
		file, err := s.convertAudioFile(ctx, ffmpeg, outputDir, req, format, input, plan.directories)
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			break
		}
		if err != nil {
			row.fail(input.relativePath, err)
		} else {
			row.Files = append(row.Files, file)
		}
		row.Processed++
		s.reportAudioProgress(req.RunID, index, row)
	}
}

func (s *AudioConvertService) convertAudioFile(ctx context.Context, ffmpeg, outputDir string, req AudioExportRequest, format audioFormat, input audioInput, directories map[string]struct{}) (AudioExportFile, error) {
	info, err := os.Lstat(input.path)
	if err != nil || !info.Mode().IsRegular() {
		return AudioExportFile{}, userErrorCause("errors.audio.inputReadFailed", err)
	}
	dir := filepath.Join(outputDir, filepath.Dir(input.relativePath))
	if err := os.MkdirAll(dir, 0o777); err != nil {
		return AudioExportFile{}, userErrorCause("errors.audio.outputPrepareFailed", err)
	}
	staging, err := os.MkdirTemp(dir, ".audio-convert-")
	if err != nil {
		return AudioExportFile{}, userErrorCause("errors.audio.outputPrepareFailed", err)
	}
	defer os.RemoveAll(staging)
	tempPath := filepath.Join(staging, "output"+format.ext)
	if err := ctx.Err(); err != nil {
		return AudioExportFile{}, err
	}
	// 整个已开始的文件，包括成功后的发布，继续执行到完成。
	args := audioFFmpegArgs(input.path, tempPath, req, format)
	stderr, err := s.command(context.WithoutCancel(ctx), ffmpeg, args...).CombinedOutput()
	if err != nil {
		return AudioExportFile{}, audioConversionError(stderr, err)
	}

	converted, err := os.Open(tempPath)
	if err != nil {
		return AudioExportFile{}, userErrorCause("errors.audio.outputWriteFailed", err)
	}
	defer converted.Close()
	path, renamed, err := claimAudioPath(dir, audioOutputStem(input.relativePath), format.ext, func(path string) error {
		if _, reserved := directories[path]; reserved {
			return fs.ErrExist
		}
		return writeAudioOutput(path, converted)
	})
	if err != nil {
		return AudioExportFile{}, userErrorCause("errors.audio.outputWriteFailed", err)
	}
	return AudioExportFile{RelativePath: input.relativePath, OutputPath: path, Renamed: renamed}, nil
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
