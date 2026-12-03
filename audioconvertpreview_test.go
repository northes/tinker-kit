package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

// audioCommandRecorder 记录被调用的 ffmpeg/ffprobe 参数，用于断言预览不重复转码、不带音量滤镜。
type audioCommandRecorder struct {
	mu    sync.Mutex
	calls [][]string
}

func (r *audioCommandRecorder) record(name string, args []string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.calls = append(r.calls, append([]string{filepath.Base(name)}, args...))
}

func (r *audioCommandRecorder) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.calls)
}

func (r *audioCommandRecorder) snapshot() [][]string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.calls)
}

func newRecordingAudioService(t *testing.T, recorder *audioCommandRecorder) *AudioConvertService {
	t.Helper()
	service := NewAudioConvertService()
	service.lookPath = func(name string) (string, error) { return "/usr/bin/" + name, nil }
	service.command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		recorder.record(name, args)
		commandArgs := append([]string{"-test.run=TestAudioToolHelperProcess", "--", filepath.Base(name)}, args...)
		cmd := exec.CommandContext(ctx, os.Args[0], commandArgs...)
		cmd.Env = append(os.Environ(), "AUDIO_HELPER=1")
		return cmd
	}
	return service
}

func previewTokenFromURL(t *testing.T, url string) string {
	t.Helper()
	if !strings.HasPrefix(url, audioPreviewURLPrefix) {
		t.Fatalf("url %q missing prefix %q", url, audioPreviewURLPrefix)
	}
	return strings.TrimPrefix(url, audioPreviewURLPrefix)
}

func previewFilePath(service *AudioConvertService, token string) (string, bool) {
	service.previewMu.Lock()
	defer service.previewMu.Unlock()
	path, ok := service.previewTokens[token]
	return path, ok
}

func TestChooseDirectoryCancelReturnsEmpty(t *testing.T) {
	service := NewAudioConvertService()
	service.pickDirectory = func() (string, error) { return "", nil }
	directory, err := service.ChooseDirectory(context.Background())
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if directory != "" {
		t.Fatalf("directory = %q, want empty", directory)
	}
}

func TestChooseDirectoryReturnsPickedPath(t *testing.T) {
	service := NewAudioConvertService()
	service.pickDirectory = func() (string, error) { return "/tmp/music", nil }
	directory, err := service.ChooseDirectory(context.Background())
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if directory != "/tmp/music" {
		t.Fatalf("directory = %q", directory)
	}
}

func TestChooseDirectoryWrapsFailure(t *testing.T) {
	service := NewAudioConvertService()
	service.pickDirectory = func() (string, error) { return "", errors.New("boom") }
	_, err := service.ChooseDirectory(context.Background())
	if key := localizedErrorKey(err); key != "errors.audio.folderPickFailed" {
		t.Fatalf("error = %v (key %q)", err, key)
	}
}

func TestChooseDirectoryHonorsCanceledContext(t *testing.T) {
	service := NewAudioConvertService()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := service.ChooseDirectory(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
}

func TestPreparePreviewSourceServesOriginal(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.mp3"), "AUDIO source")
	service := NewAudioConvertService()
	// 源模式不需要 ffmpeg/ffprobe。
	service.lookPath = func(string) (string, error) { return "", errors.New("missing") }

	preview, err := service.PreparePreview(context.Background(), AudioPreviewRequest{Path: fixture, Mode: "source"})
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if !strings.HasPrefix(preview.URL, audioPreviewURLPrefix) {
		t.Fatalf("url = %q", preview.URL)
	}
	if preview.Cached {
		t.Fatalf("first request must not be cached")
	}
	if strings.Contains(preview.URL, "song") {
		t.Fatalf("url leaks the original path: %q", preview.URL)
	}

	again, err := service.PreparePreview(context.Background(), AudioPreviewRequest{Path: fixture, Mode: "source"})
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if !again.Cached || again.URL != preview.URL {
		t.Fatalf("second request = %+v, want cached %q", again, preview.URL)
	}

	recorder := httptest.NewRecorder()
	service.serveAudioPreview(recorder, httptest.NewRequest(http.MethodGet, preview.URL, nil))
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d", recorder.Code)
	}
	if recorder.Body.String() != "AUDIO source" {
		t.Fatalf("body = %q", recorder.Body.String())
	}
	if contentType := recorder.Header().Get("Content-Type"); contentType != "audio/mpeg" {
		t.Fatalf("content type = %q", contentType)
	}
}

func TestPreparePreviewSourceRejectsMissingFile(t *testing.T) {
	service := NewAudioConvertService()
	_, err := service.PreparePreview(context.Background(), AudioPreviewRequest{
		Path: filepath.Join(t.TempDir(), "missing.mp3"), Mode: "source",
	})
	if key := localizedErrorKey(err); key != "errors.audio.inputReadFailed" {
		t.Fatalf("error = %v (key %q)", err, key)
	}
}

func TestPreparePreviewRejectsInvalidMode(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.mp3"), "AUDIO")
	service := NewAudioConvertService()
	_, err := service.PreparePreview(context.Background(), AudioPreviewRequest{Path: fixture, Mode: "stream"})
	if key := localizedErrorKey(err); key != "errors.audio.previewModeInvalid" {
		t.Fatalf("error = %v (key %q)", err, key)
	}
}

func TestPreparePreviewAdjustedCachesByParameters(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.flac"), "AUDIO input")
	recorder := &audioCommandRecorder{}
	service := newRecordingAudioService(t, recorder)
	request := AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "mp3", BitrateKbps: 256, SampleRate: 44100, Channels: 1,
	}

	first, err := service.PreparePreview(context.Background(), request)
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if first.Cached {
		t.Fatalf("first request must not be cached")
	}
	token := previewTokenFromURL(t, first.URL)
	path, ok := previewFilePath(service, token)
	if !ok {
		t.Fatalf("token %q not registered", token)
	}
	if filepath.Ext(path) != ".mp3" {
		t.Fatalf("preview file = %q", path)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read preview: %v", err)
	}
	if string(content) != "CONVERTED" {
		t.Fatalf("preview content = %q", content)
	}

	second, err := service.PreparePreview(context.Background(), request)
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if !second.Cached || second.URL != first.URL {
		t.Fatalf("second request = %+v, want cached %q", second, first.URL)
	}
	if recorder.count() != 1 {
		t.Fatalf("ffmpeg calls = %d, want 1", recorder.count())
	}

	changed := request
	changed.SampleRate = 48000
	third, err := service.PreparePreview(context.Background(), changed)
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if third.Cached || third.URL == first.URL {
		t.Fatalf("changed parameters must re-encode: %+v", third)
	}
	if recorder.count() != 2 {
		t.Fatalf("ffmpeg calls = %d, want 2", recorder.count())
	}

	// 源文件变化（大小/mtime）同样使缓存失效。
	if err := os.WriteFile(fixture, []byte("AUDIO input changed"), 0o666); err != nil {
		t.Fatalf("rewrite fixture: %v", err)
	}
	fourth, err := service.PreparePreview(context.Background(), request)
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if fourth.Cached || fourth.URL == first.URL {
		t.Fatalf("changed source must re-encode: %+v", fourth)
	}
	if recorder.count() != 3 {
		t.Fatalf("ffmpeg calls = %d, want 3", recorder.count())
	}
}

func TestPreparePreviewAdjustedArgumentsSkipVolume(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.flac"), "AUDIO input")
	recorder := &audioCommandRecorder{}
	service := newRecordingAudioService(t, recorder)
	_, err := service.PreparePreview(context.Background(), AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "ogg", BitrateKbps: 128, SampleRate: 48000, Channels: 2,
	})
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	calls := recorder.snapshot()
	if len(calls) != 1 {
		t.Fatalf("calls = %v", calls)
	}
	args := calls[0]
	assertAudioArgs(t, args, "-b:a", "128k")
	assertAudioArgs(t, args, "-ar", "48000")
	assertAudioArgs(t, args, "-ac", "2")
	assertAudioArgs(t, args, "-minrate", "128k")
	if slices.Contains(args, "-af") {
		t.Fatalf("preview must not apply the volume filter: %v", args)
	}
}

func TestPreparePreviewAdjustedFollowsSourceWhenZero(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.wav"), "AUDIO input")
	recorder := &audioCommandRecorder{}
	service := newRecordingAudioService(t, recorder)
	if _, err := service.PreparePreview(context.Background(), AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "flac",
	}); err != nil {
		t.Fatalf("error = %v", err)
	}
	args := recorder.snapshot()[0]
	if slices.Contains(args, "-ar") || slices.Contains(args, "-ac") || slices.Contains(args, "-b:a") {
		t.Fatalf("zero parameters must follow the source: %v", args)
	}
}

func TestPreparePreviewAdjustedRejectsInvalidParameters(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.flac"), "AUDIO input")
	service := NewAudioConvertService()
	_, err := service.PreparePreview(context.Background(), AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "wav", BitrateKbps: 320,
	})
	if key := localizedErrorKey(err); key != "errors.audio.bitrateInvalid" {
		t.Fatalf("error = %v (key %q)", err, key)
	}
}

func TestPreparePreviewAdjustedMergesConcurrentRequests(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.flac"), "AUDIO input")
	recorder := &audioCommandRecorder{}
	service := newRecordingAudioService(t, recorder)
	request := AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "mp3", BitrateKbps: 192,
	}

	const callers = 8
	var (
		wg      sync.WaitGroup
		mu      sync.Mutex
		results []AudioPreview
		errs    []error
	)
	wg.Add(callers)
	for range callers {
		go func() {
			defer wg.Done()
			preview, err := service.PreparePreview(context.Background(), request)
			mu.Lock()
			results = append(results, preview)
			errs = append(errs, err)
			mu.Unlock()
		}()
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatalf("error = %v", err)
		}
	}
	for _, result := range results[1:] {
		if result.URL != results[0].URL {
			t.Fatalf("concurrent requests got different URLs: %+v", results)
		}
	}
	if recorder.count() != 1 {
		t.Fatalf("ffmpeg calls = %d, want 1", recorder.count())
	}
}

func TestPreparePreviewRunsWhileExportSlotBusy(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.flac"), "AUDIO input")
	recorder := &audioCommandRecorder{}
	service := newRecordingAudioService(t, recorder)
	service.exportSlot <- struct{}{}
	defer func() { <-service.exportSlot }()

	if _, err := service.PreparePreview(context.Background(), AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "mp3", BitrateKbps: 192,
	}); err != nil {
		t.Fatalf("preview must not wait for export: %v", err)
	}
}

func TestServeAudioPreviewSupportsRange(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.flac"), "AUDIO input")
	recorder := &audioCommandRecorder{}
	service := newRecordingAudioService(t, recorder)
	preview, err := service.PreparePreview(context.Background(), AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "mp3", BitrateKbps: 192,
	})
	if err != nil {
		t.Fatalf("error = %v", err)
	}

	request := httptest.NewRequest(http.MethodGet, preview.URL, nil)
	request.Header.Set("Range", "bytes=0-3")
	recorderHTTP := httptest.NewRecorder()
	service.serveAudioPreview(recorderHTTP, request)
	if recorderHTTP.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, want 206", recorderHTTP.Code)
	}
	if body := recorderHTTP.Body.String(); body != "CONV" {
		t.Fatalf("body = %q", body)
	}
	if contentRange := recorderHTTP.Header().Get("Content-Range"); contentRange != "bytes 0-3/9" {
		t.Fatalf("content range = %q", contentRange)
	}
}

func TestServeAudioPreviewRejectsUnknownAndTraversalTokens(t *testing.T) {
	service := NewAudioConvertService()
	cases := []string{
		audioPreviewURLPrefix + "missing",
		audioPreviewURLPrefix + "..%2F..%2Fetc%2Fpasswd",
		audioPreviewURLPrefix + "a/b",
		"/other/token",
	}
	for _, target := range cases {
		recorderHTTP := httptest.NewRecorder()
		service.serveAudioPreview(recorderHTTP, httptest.NewRequest(http.MethodGet, target, nil))
		if recorderHTTP.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404", target, recorderHTTP.Code)
		}
	}
}

func TestReleasePreviewsCleansTempFiles(t *testing.T) {
	fixture := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.flac"), "AUDIO input")
	recorder := &audioCommandRecorder{}
	service := newRecordingAudioService(t, recorder)
	if _, err := service.PreparePreview(context.Background(), AudioPreviewRequest{Path: fixture, Mode: "source"}); err != nil {
		t.Fatalf("source preview: %v", err)
	}
	if _, err := service.PreparePreview(context.Background(), AudioPreviewRequest{
		Path: fixture, Mode: "adjusted", Format: "mp3", BitrateKbps: 192,
	}); err != nil {
		t.Fatalf("adjusted preview: %v", err)
	}
	service.previewMu.Lock()
	dir := service.previewDir
	tokenCount := len(service.previewTokens)
	service.previewMu.Unlock()
	if dir == "" || tokenCount != 2 {
		t.Fatalf("dir = %q tokens = %d", dir, tokenCount)
	}

	if err := service.ReleasePreviews(context.Background()); err != nil {
		t.Fatalf("release: %v", err)
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("preview dir still exists: %v", err)
	}
	service.previewMu.Lock()
	remaining := len(service.previewTokens) + len(service.previewCache) + len(service.previewPending)
	service.previewMu.Unlock()
	if remaining != 0 {
		t.Fatalf("preview maps not cleared: %d entries", remaining)
	}
	if err := service.ReleasePreviews(context.Background()); err != nil {
		t.Fatalf("second release: %v", err)
	}

	// 释放后仍可重新创建预览目录。
	if _, err := service.PreparePreview(context.Background(), AudioPreviewRequest{Path: fixture, Mode: "source"}); err != nil {
		t.Fatalf("preview after release: %v", err)
	}
}
