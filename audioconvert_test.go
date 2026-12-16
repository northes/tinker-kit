package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestAudioConvertServiceFacade(t *testing.T) {
	service := NewAudioConvertService()

	if err := service.OpenConvertFolder(""); localizedErrorKey(err) != "errors.audio.folderUnavailable" {
		t.Fatalf("OpenConvertFolder(\"\") key = %q, want errors.audio.folderUnavailable", localizedErrorKey(err))
	}

	if _, err := service.ChooseDirectory(context.Background()); localizedErrorKey(err) != "errors.common.notInitialized" {
		t.Fatalf("ChooseDirectory() key = %q, want errors.common.notInitialized", localizedErrorKey(err))
	}

	fixture := filepath.Join(t.TempDir(), "song.mp3")
	if err := os.WriteFile(fixture, []byte("AUDIO"), 0o666); err != nil {
		t.Fatal(err)
	}
	preview, err := service.PreparePreview(context.Background(), AudioPreviewRequest{Path: fixture, Mode: "source"})
	if err != nil {
		t.Fatalf("PreparePreview error = %v", err)
	}
	recorder := httptest.NewRecorder()
	service.serveAudioPreview(recorder, httptest.NewRequest(http.MethodGet, preview.URL, nil))
	if recorder.Code != http.StatusOK || recorder.Body.String() != "AUDIO" {
		t.Fatalf("serveAudioPreview = (%d, %q)", recorder.Code, recorder.Body.String())
	}
	if err := service.ReleasePreviews(context.Background()); err != nil {
		t.Fatalf("ReleasePreviews error = %v", err)
	}
}
