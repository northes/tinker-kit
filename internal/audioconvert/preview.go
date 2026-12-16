package audioconvert

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// previewCall 合并同一缓存键的并发请求：首个请求转码，其余等待结果。
type previewCall struct {
	done    chan struct{}
	preview Preview
	err     error
}

// previewFile 是一次转码产出的临时文件。
type previewFile struct {
	token    string
	fileName string
}

// audioPreviewContentTypes 显式列出试听用到的音频类型，避免依赖系统 mime 表。
var audioPreviewContentTypes = map[string]string{
	".mp3":  "audio/mpeg",
	".m4a":  "audio/mp4",
	".wav":  "audio/wav",
	".flac": "audio/flac",
	".ogg":  "audio/ogg",
	".opus": "audio/ogg",
	".aiff": "audio/aiff",
	".aif":  "audio/aiff",
	".ac3":  "audio/ac3",
	".wma":  "audio/x-ms-wma",
}

// ChooseDirectory 发起系统目录面板，用户取消时返回空串与 nil。
func (s *Service) ChooseDirectory(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if s.pickDirectory == nil {
		return "", userError("errors.common.notInitialized")
	}
	directory, err := s.pickDirectory()
	if err != nil {
		var localized *LocalizedError
		if errors.As(err, &localized) {
			return "", err
		}
		return "", userErrorCause("errors.audio.folderPickFailed", err)
	}
	return directory, nil
}

// PreparePreview 返回一条音频的试听地址。
// source 直接映射原文件；adjusted 按导出参数转码到系统临时目录，不带音量滤镜。
func (s *Service) PreparePreview(ctx context.Context, req PreviewRequest) (Preview, error) {
	if err := ctx.Err(); err != nil {
		return Preview{}, err
	}
	absolute, err := absoluteAudioPath(req.Path)
	if err != nil {
		return Preview{}, userErrorCause("errors.audio.inputReadFailed", err)
	}
	info, err := os.Lstat(absolute)
	if err != nil {
		return Preview{}, userErrorCause("errors.audio.inputReadFailed", err)
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return Preview{}, userError("errors.audio.inputTypeInvalid")
	}
	switch strings.ToLower(strings.TrimSpace(req.Mode)) {
	case "source":
		return s.previewSource(absolute, info)
	case "adjusted":
		return s.previewAdjusted(ctx, absolute, info, req)
	default:
		return Preview{}, userErrorParams("errors.audio.previewModeInvalid", map[string]any{"mode": req.Mode})
	}
}

// previewSource 把原文件注册成一个不透明 token，不复制内容。
func (s *Service) previewSource(path string, info os.FileInfo) (Preview, error) {
	key := strings.Join([]string{
		"source", path,
		strconv.FormatInt(info.ModTime().UnixNano(), 10),
		strconv.FormatInt(info.Size(), 10),
	}, "\x00")

	s.previewMu.Lock()
	defer s.previewMu.Unlock()
	s.ensurePreviewMaps()
	if token := s.previewCache[key]; token != "" {
		if _, alive := s.previewTokens[token]; alive {
			return Preview{URL: PreviewURLPrefix + token, Cached: true}, nil
		}
		delete(s.previewCache, key)
	}
	token, err := newAudioPreviewToken()
	if err != nil {
		return Preview{}, userErrorCause("errors.audio.previewFailed", err)
	}
	s.previewTokens[token] = path
	s.previewCache[key] = token
	return Preview{URL: PreviewURLPrefix + token}, nil
}

// previewAdjusted 按导出参数转码；缓存键包含源文件身份与全部转码参数。
func (s *Service) previewAdjusted(ctx context.Context, path string, info os.FileInfo, req PreviewRequest) (Preview, error) {
	item := ExportItem{
		Path:        path,
		Format:      req.Format,
		BitrateKbps: req.BitrateKbps,
		SampleRate:  req.SampleRate,
		Channels:    req.Channels,
	}
	format, err := item.validate()
	if err != nil {
		return Preview{}, err
	}
	key := strings.Join([]string{
		"adjusted", path,
		strconv.FormatInt(info.ModTime().UnixNano(), 10),
		strconv.FormatInt(info.Size(), 10),
		item.Format, strconv.Itoa(item.BitrateKbps), strconv.Itoa(item.SampleRate), strconv.Itoa(item.Channels),
	}, "\x00")

	s.previewMu.Lock()
	s.ensurePreviewMaps()
	if token := s.previewCache[key]; token != "" {
		if _, alive := s.previewTokens[token]; alive {
			s.previewMu.Unlock()
			return Preview{URL: PreviewURLPrefix + token, Cached: true}, nil
		}
		delete(s.previewCache, key)
	}
	if pending := s.previewPending[key]; pending != nil {
		s.previewMu.Unlock()
		select {
		case <-pending.done:
			return pending.preview, pending.err
		case <-ctx.Done():
			return Preview{}, ctx.Err()
		}
	}
	dir, err := s.previewDirectoryLocked()
	if err != nil {
		s.previewMu.Unlock()
		return Preview{}, err
	}
	pending := &previewCall{done: make(chan struct{})}
	s.previewPending[key] = pending
	s.previewMu.Unlock()

	file, convertErr := s.convertPreviewFile(ctx, dir, path, item, format)

	s.previewMu.Lock()
	delete(s.previewPending, key)
	switch {
	case convertErr != nil:
		pending.err = convertErr
	case s.previewDir != dir:
		// 转码期间预览目录被释放，丢弃结果并清理残留文件。
		_ = os.Remove(filepath.Join(dir, file.fileName))
		pending.err = userError("errors.audio.previewExpired")
	default:
		s.previewTokens[file.token] = filepath.Join(dir, file.fileName)
		s.previewCache[key] = file.token
		pending.preview = Preview{URL: PreviewURLPrefix + file.token}
	}
	s.previewMu.Unlock()

	close(pending.done)
	if pending.err != nil {
		return Preview{}, pending.err
	}
	return pending.preview, nil
}

// previewDirectoryLocked 惰性创建试听临时目录；调用方需持有 previewMu。
func (s *Service) previewDirectoryLocked() (string, error) {
	if s.previewDir != "" {
		return s.previewDir, nil
	}
	dir, err := os.MkdirTemp("", "tinkerkit-audio-preview-")
	if err != nil {
		return "", userErrorCause("errors.audio.previewFailed", err)
	}
	s.previewDir = dir
	return dir, nil
}

func (s *Service) ensurePreviewMaps() {
	if s.previewTokens == nil {
		s.previewTokens = make(map[string]string)
	}
	if s.previewCache == nil {
		s.previewCache = make(map[string]string)
	}
	if s.previewPending == nil {
		s.previewPending = make(map[string]*previewCall)
	}
}

// convertPreviewFile 用与导出一致的参数转码到临时目录，但不加音量滤镜。
func (s *Service) convertPreviewFile(ctx context.Context, dir, source string, item ExportItem, format audioFormat) (previewFile, error) {
	paths := s.findTools()
	if !paths.ready() {
		return previewFile{}, userError("errors.audio.toolsMissing")
	}
	token, err := newAudioPreviewToken()
	if err != nil {
		return previewFile{}, userErrorCause("errors.audio.previewFailed", err)
	}
	fileName := token + format.ext
	output := filepath.Join(dir, fileName)
	args := audioFFmpegArgsWithVolume(source, output, item, format, false)
	stderr, err := s.command(ctx, paths.ffmpeg, args...).CombinedOutput()
	if err != nil {
		_ = os.Remove(output)
		if ctx.Err() != nil {
			return previewFile{}, ctx.Err()
		}
		if detail := audioStderrDetail(stderr); detail != "" {
			return previewFile{}, &LocalizedError{Key: "errors.audio.previewFailed", Detail: detail, Cause: err}
		}
		return previewFile{}, userErrorCause("errors.audio.previewFailed", err)
	}
	return previewFile{token: token, fileName: fileName}, nil
}

// ReleasePreviews 删除本次会话的全部试听临时文件并清空 token 映射。
func (s *Service) ReleasePreviews(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	s.previewMu.Lock()
	dir := s.previewDir
	s.previewDir = ""
	s.previewTokens = make(map[string]string)
	s.previewCache = make(map[string]string)
	s.previewPending = make(map[string]*previewCall)
	s.previewMu.Unlock()
	if dir == "" {
		return nil
	}
	if err := os.RemoveAll(dir); err != nil {
		return userErrorCause("errors.audio.previewReleaseFailed", err)
	}
	return nil
}

// ServePreview 输出 /audio-preview/<token> 指向的文件。
// token 只能命中服务维护的映射，因此不接受任意路径，天然防目录穿越。
// http.ServeContent 负责 Range、If-Modified-Since 等条件请求。
func (s *Service) ServePreview(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !strings.HasPrefix(r.URL.Path, PreviewURLPrefix) {
		http.NotFound(w, r)
		return
	}
	token := strings.TrimPrefix(r.URL.Path, PreviewURLPrefix)
	if token == "" || strings.Contains(token, "/") {
		http.NotFound(w, r)
		return
	}
	s.previewMu.Lock()
	path, ok := s.previewTokens[token]
	s.previewMu.Unlock()
	if !ok {
		http.NotFound(w, r)
		return
	}
	file, err := os.Open(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if contentType := audioPreviewContentType(path); contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	http.ServeContent(w, r, filepath.Base(path), info.ModTime(), file)
}

func audioPreviewContentType(path string) string {
	ext := strings.ToLower(filepath.Ext(path))
	if contentType, ok := audioPreviewContentTypes[ext]; ok {
		return contentType
	}
	return mime.TypeByExtension(ext)
}

// newAudioPreviewToken 生成不可猜的 token，URL 中不暴露原始路径。
func newAudioPreviewToken() (string, error) {
	raw := make([]byte, 18)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}
