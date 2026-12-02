package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestConvertExportFolderWithWrongItemType(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	writeAudioFixture(t, filepath.Join(album, "a.mp3"), "AUDIO")
	output := t.TempDir()

	request := AudioExportRequest{
		Items:       []AudioExportItem{{Type: "file", Path: album}},
		OutputDir:   output,
		Format:      "mp3",
		BitrateKbps: 128,
	}
	result, err := service.ConvertExport(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	row := result.Items[0]
	if row.Total != 1 || row.Processed != 1 || len(row.Failures) != 0 {
		t.Fatalf("row = %+v", row)
	}
	exportDir := filepath.Join(output, "Album-mp3")
	if row.OutputDir != exportDir {
		t.Fatalf("output dir = %q want %q", row.OutputDir, exportDir)
	}
}

func TestConvertExportFolderKeepsStructureAndRenames(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	writeAudioFixture(t, filepath.Join(album, "sub", "a.mp3"), "AUDIO one")
	writeAudioFixture(t, filepath.Join(album, "b.dat"), "AUDIO two")
	writeAudioFixture(t, filepath.Join(album, "notes.txt"), "text")
	output := t.TempDir()

	request := AudioExportRequest{Items: []AudioExportItem{{Type: "folder", Path: album}}, OutputDir: output, Format: "mp3", BitrateKbps: 128}
	result, err := service.ConvertExport(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	if result.Cancelled || len(result.Items) != 1 {
		t.Fatalf("result = %+v", result)
	}
	row := result.Items[0]
	if row.Total != 2 || row.Processed != 2 || len(row.Failures) != 0 || len(row.Files) != 2 {
		t.Fatalf("row = %+v", row)
	}
	exportDir := filepath.Join(output, "Album-mp3")
	if row.OutputDir != exportDir || row.Renamed {
		t.Fatalf("output dir = %q renamed=%v", row.OutputDir, row.Renamed)
	}
	for _, relative := range []string{"sub/a.mp3", "b.mp3"} {
		content, err := os.ReadFile(filepath.Join(exportDir, relative))
		if err != nil {
			t.Fatalf("%s: %v", relative, err)
		}
		if string(content) != "CONVERTED" {
			t.Fatalf("%s content = %q", relative, content)
		}
	}
	if _, err := os.Stat(filepath.Join(exportDir, "notes.txt")); !os.IsNotExist(err) {
		t.Fatalf("non-audio file must be skipped: %v", err)
	}

	second, err := service.ConvertExport(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(output, "Album-mp3-2"); second.Items[0].OutputDir != want || !second.Items[0].Renamed {
		t.Fatalf("second export dir = %q renamed=%v", second.Items[0].OutputDir, second.Items[0].Renamed)
	}
}

func TestConvertExportFlattensFilesAndIncrementsNames(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	first := writeAudioFixture(t, filepath.Join(root, "one", "song.mp3"), "AUDIO one")
	second := writeAudioFixture(t, filepath.Join(root, "two", "song.mp3"), "AUDIO two")
	output := t.TempDir()
	if err := os.WriteFile(filepath.Join(output, "song.flac"), []byte("existing"), 0o666); err != nil {
		t.Fatal(err)
	}

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:     []AudioExportItem{{Type: "file", Path: first}, {Type: "file", Path: second}},
		OutputDir: output, Format: "flac",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 2 {
		t.Fatalf("items = %+v", result.Items)
	}
	firstRow, secondRow := result.Items[0], result.Items[1]
	if want := filepath.Join(output, "song-2.flac"); firstRow.Files[0].OutputPath != want || !firstRow.Files[0].Renamed {
		t.Fatalf("first row = %+v, want %q", firstRow.Files, want)
	}
	if want := filepath.Join(output, "song-3.flac"); secondRow.Files[0].OutputPath != want || !secondRow.Files[0].Renamed {
		t.Fatalf("second row = %+v, want %q", secondRow.Files, want)
	}
	if content, err := os.ReadFile(filepath.Join(output, "song.flac")); err != nil || string(content) != "existing" {
		t.Fatalf("existing file must be untouched: %q %v", content, err)
	}
}

func TestConvertExportRecordsFailuresAndKeepsQueue(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	broken := writeAudioFixture(t, filepath.Join(root, "broken.mp3"), "AUDIO FAIL")
	healthy := writeAudioFixture(t, filepath.Join(root, "ok.mp3"), "AUDIO")
	output := t.TempDir()

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:     []AudioExportItem{{Type: "file", Path: broken}, {Type: "file", Path: healthy}},
		OutputDir: output, Format: "wav",
	})
	if err != nil {
		t.Fatal(err)
	}
	brokenRow := result.Items[0]
	if len(brokenRow.Failures) != 1 || brokenRow.Failures[0].RelativePath != "broken.mp3" || brokenRow.Failures[0].Reason == "" {
		t.Fatalf("broken row = %+v", brokenRow)
	}
	if len(brokenRow.Files) != 0 {
		t.Fatalf("failed conversion must not publish a file: %+v", brokenRow.Files)
	}
	if entries, err := os.ReadDir(output); err != nil || len(entries) != 1 {
		t.Fatalf("output entries = %v err=%v (staging must be cleaned)", entries, err)
	}
	if len(result.Items[1].Files) != 1 {
		t.Fatalf("healthy file must still convert: %+v", result.Items[1])
	}
}

func TestConvertExportCancelsQueueWithoutLosingFinishedFile(t *testing.T) {
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	writeAudioFixture(t, filepath.Join(album, "a.mp3"), "AUDIO one")
	writeAudioFixture(t, filepath.Join(album, "b.mp3"), "AUDIO two")
	output := t.TempDir()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	service := newTestAudioServiceWithEmitter(t, func(progress audioExportProgress) {
		if progress.Processed == 1 {
			cancel()
		}
	})

	result, err := service.ConvertExport(ctx, AudioExportRequest{
		Items:     []AudioExportItem{{Type: "folder", Path: album}},
		OutputDir: output, Format: "mp3",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Cancelled {
		t.Fatal("result must report cancellation")
	}
	row := result.Items[0]
	if row.Total != 2 || row.Processed != 1 || len(row.Files) != 1 || len(row.Failures) != 0 {
		t.Fatalf("row = %+v", row)
	}
	if _, err := os.Stat(filepath.Join(output, "Album-mp3", "a.mp3")); err != nil {
		t.Fatalf("finished file must be kept: %v", err)
	}
	if _, err := os.Stat(filepath.Join(output, "Album-mp3", "b.mp3")); !os.IsNotExist(err) {
		t.Fatalf("queued file must be skipped: %v", err)
	}
}

func TestConvertExportCancelBeforeStart(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	file := writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	result, err := service.ConvertExport(ctx, AudioExportRequest{
		Items:     []AudioExportItem{{Type: "file", Path: file}},
		OutputDir: t.TempDir(), Format: "mp3",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Cancelled {
		t.Fatal("canceled context must be reported")
	}
	if len(result.Items) != 1 || result.Items[0].Processed != 0 || result.Items[0].Total != 0 {
		t.Fatalf("items = %+v", result.Items)
	}
}

func TestConvertExportSkipsFoldersWithoutAudio(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	empty := filepath.Join(root, "Empty")
	writeAudioFixture(t, filepath.Join(empty, "readme.txt"), "text")
	output := t.TempDir()

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:     []AudioExportItem{{Type: "folder", Path: empty}},
		OutputDir: output, Format: "mp3",
	})
	if err != nil {
		t.Fatal(err)
	}
	if row := result.Items[0]; row.Total != 0 || row.OutputDir != "" || len(row.Failures) != 0 {
		t.Fatalf("row = %+v", row)
	}
	if entries, err := os.ReadDir(output); err != nil || len(entries) != 0 {
		t.Fatalf("no directory may be created: %v %v", entries, err)
	}
}

func TestConvertExportRejectsInvalidRequests(t *testing.T) {
	service := newTestAudioService(t)
	output := t.TempDir()
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{{Type: "file", Path: "/nope"}}, OutputDir: output, Format: "aac"}); localizedErrorKey(err) != "errors.audio.formatUnsupported" {
		t.Fatalf("invalid format error = %v", err)
	}
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{{Type: "file", Path: "/nope"}}, OutputDir: filepath.Join(output, "missing"), Format: "mp3"}); localizedErrorKey(err) != "errors.audio.outputDirInvalid" {
		t.Fatalf("missing output dir error = %v", err)
	}
	file := writeAudioFixture(t, filepath.Join(t.TempDir(), "a.mp3"), "AUDIO")
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{{Type: "file", Path: file}}, OutputDir: file, Format: "mp3"}); localizedErrorKey(err) != "errors.audio.outputDirInvalid" {
		t.Fatalf("file as output dir error = %v", err)
	}

	service.mu.Lock()
	service.runs["busy"] = func() {}
	service.mu.Unlock()
	_, err := service.ConvertExport(context.Background(), AudioExportRequest{RunID: "busy", Items: []AudioExportItem{{Type: "file", Path: file}}, OutputDir: output, Format: "mp3"})
	if localizedErrorKey(err) != "errors.audio.exportAlreadyRunning" {
		t.Fatalf("duplicate run error = %v", err)
	}
}

func TestConvertExportRecordsUnreadableInputOnRow(t *testing.T) {
	service := newTestAudioService(t)
	output := t.TempDir()
	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:     []AudioExportItem{{Type: "file", Path: filepath.Join(t.TempDir(), "missing.mp3")}},
		OutputDir: output, Format: "mp3",
	})
	if err != nil {
		t.Fatal(err)
	}
	row := result.Items[0]
	if len(row.Failures) != 1 || row.Failures[0].RelativePath != "missing.mp3" {
		t.Fatalf("row = %+v", row)
	}
}

func TestCancelExportStopsRunningBatchByRunID(t *testing.T) {
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	writeAudioFixture(t, filepath.Join(album, "a.mp3"), "AUDIO one")
	writeAudioFixture(t, filepath.Join(album, "b.mp3"), "AUDIO two")
	output := t.TempDir()

	var service *AudioConvertService
	service = newTestAudioServiceWithEmitter(t, func(progress audioExportProgress) {
		if progress.RunID == "batch" && progress.Processed == 1 {
			service.CancelExport("batch")
		}
	})
	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		RunID: "batch", Items: []AudioExportItem{{Type: "folder", Path: album}},
		OutputDir: output, Format: "mp3",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Cancelled || result.Items[0].Processed != 1 {
		t.Fatalf("result = %+v", result)
	}
	service.mu.Lock()
	active, runs := service.active, len(service.runs)
	service.mu.Unlock()
	if active != nil || runs != 0 {
		t.Fatalf("registration must be released: active=%v runs=%d", active != nil, runs)
	}
}
