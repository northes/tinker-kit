package main

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// audioItem 构造一条带最终参数的音频导出项，无损格式不带比特率。
func audioItem(path, root, format string) AudioExportItem {
	item := AudioExportItem{Path: path, Root: root, Format: format}
	if !audioFormats[format].lossless {
		item.BitrateKbps = 128
	}
	return item
}

func TestConvertExportKeepsStructureUnderRootFolder(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	nested := writeAudioFixture(t, filepath.Join(album, "sub", "a.mp3"), "AUDIO one")
	loose := writeAudioFixture(t, filepath.Join(album, "b.dat"), "AUDIO two")
	writeAudioFixture(t, filepath.Join(album, "notes.txt"), "text")
	output := t.TempDir()

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:         []AudioExportItem{audioItem(nested, album, "flac"), audioItem(loose, album, "flac")},
		OutputDir:     output,
		KeepStructure: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Cancelled || len(result.Items) != 2 {
		t.Fatalf("result = %+v", result)
	}
	for index, want := range []string{
		filepath.Join(output, "Album", "sub", "a.flac"),
		filepath.Join(output, "Album", "b.flac"),
	} {
		row := result.Items[index]
		if row.Total != 1 || row.Processed != 1 || len(row.Failures) != 0 || row.Renamed {
			t.Fatalf("row %d = %+v", index, row)
		}
		if row.OutputPath != want {
			t.Fatalf("row %d output = %q, want %q", index, row.OutputPath, want)
		}
		content, err := os.ReadFile(want)
		if err != nil {
			t.Fatalf("read %s: %v", want, err)
		}
		if string(content) != "CONVERTED" {
			t.Fatalf("%s content = %q", want, content)
		}
	}
	if _, err := os.Stat(filepath.Join(output, "Album", "notes.flac")); !os.IsNotExist(err) {
		t.Fatalf("non-audio file must be skipped: %v", err)
	}
}

func TestConvertExportReusesExistingStructureFolder(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	source := writeAudioFixture(t, filepath.Join(album, "a.mp3"), "AUDIO")
	output := t.TempDir()
	existing := filepath.Join(output, "Album")
	if err := os.Mkdir(existing, 0o777); err != nil {
		t.Fatal(err)
	}

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items: []AudioExportItem{audioItem(source, album, "mp3")}, OutputDir: output, KeepStructure: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(existing, "a.mp3"); result.Items[0].OutputPath != want {
		t.Fatalf("output = %q, want %q", result.Items[0].OutputPath, want)
	}
}

func TestConvertExportKeepsLooseFilesFlatWhenStructureEnabled(t *testing.T) {
	service := newTestAudioService(t)
	source := writeAudioFixture(t, filepath.Join(t.TempDir(), "deep", "song.mp3"), "AUDIO")
	output := t.TempDir()

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items: []AudioExportItem{audioItem(source, "", "flac")}, OutputDir: output, KeepStructure: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(output, "song.flac"); result.Items[0].OutputPath != want {
		t.Fatalf("output = %q, want %q", result.Items[0].OutputPath, want)
	}
}

func TestConvertExportFlattensRootItemsWhenStructureDisabled(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	nested := writeAudioFixture(t, filepath.Join(album, "sub", "a.mp3"), "AUDIO one")
	second := writeAudioFixture(t, filepath.Join(album, "b.mp3"), "AUDIO two")
	output := t.TempDir()

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:         []AudioExportItem{audioItem(nested, album, "mp3"), audioItem(second, album, "mp3")},
		OutputDir:     output,
		KeepStructure: false,
	})
	if err != nil {
		t.Fatal(err)
	}
	for index, want := range []string{filepath.Join(output, "a.mp3"), filepath.Join(output, "b.mp3")} {
		if result.Items[index].OutputPath != want {
			t.Fatalf("row %d output = %q, want %q", index, result.Items[index].OutputPath, want)
		}
	}
	if _, err := os.Stat(filepath.Join(output, "Album")); !os.IsNotExist(err) {
		t.Fatalf("flat export must not create subdirectories: %v", err)
	}
}

func TestConvertExportIncrementsDuplicateNames(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	first := writeAudioFixture(t, filepath.Join(root, "one", "song.mp3"), "AUDIO one")
	second := writeAudioFixture(t, filepath.Join(root, "two", "song.mp3"), "AUDIO two")
	output := t.TempDir()
	if err := os.WriteFile(filepath.Join(output, "song.flac"), []byte("existing"), 0o666); err != nil {
		t.Fatal(err)
	}

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:     []AudioExportItem{audioItem(first, "", "flac"), audioItem(second, "", "flac")},
		OutputDir: output,
	})
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(output, "song-2.flac"); result.Items[0].OutputPath != want || !result.Items[0].Renamed {
		t.Fatalf("first row = %+v, want %q renamed", result.Items[0], want)
	}
	if want := filepath.Join(output, "song-3.flac"); result.Items[1].OutputPath != want || !result.Items[1].Renamed {
		t.Fatalf("second row = %+v, want %q renamed", result.Items[1], want)
	}
	if content, err := os.ReadFile(filepath.Join(output, "song.flac")); err != nil || string(content) != "existing" {
		t.Fatalf("existing file must be untouched: %q %v", content, err)
	}
}

// TestConvertExportReservesStructureDirectories 保证音频换扩展名后不会占掉本批要用的子目录名。
func TestConvertExportReservesStructureDirectories(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	file := writeAudioFixture(t, filepath.Join(album, "song.wav"), "AUDIO")
	nested := writeAudioFixture(t, filepath.Join(album, "song.mp3", "inner.flac"), "AUDIO")
	output := t.TempDir()

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:         []AudioExportItem{audioItem(file, album, "mp3"), audioItem(nested, album, "mp3")},
		OutputDir:     output,
		KeepStructure: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(output, "Album", "song-2.mp3"); result.Items[0].OutputPath != want || !result.Items[0].Renamed {
		t.Fatalf("row 0 = %+v, want %q renamed", result.Items[0], want)
	}
	if want := filepath.Join(output, "Album", "song.mp3", "inner.mp3"); result.Items[1].OutputPath != want {
		t.Fatalf("row 1 = %+v, want %q", result.Items[1], want)
	}
}

func TestConvertExportReportsPerItemProgress(t *testing.T) {
	var progress []audioExportProgress
	service := newTestAudioServiceWithEmitter(t, func(event audioExportProgress) {
		progress = append(progress, event)
	})
	source := writeAudioFixture(t, filepath.Join(t.TempDir(), "a.mp3"), "AUDIO")

	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{
		RunID: "run", Items: []AudioExportItem{audioItem(source, "", "mp3")}, OutputDir: t.TempDir(),
	}); err != nil {
		t.Fatal(err)
	}
	want := []audioExportProgress{
		{RunID: "run", ItemIndex: 0, Processed: 0, Total: 1},
		{RunID: "run", ItemIndex: 0, Processed: 1, Total: 1},
	}
	if !slices.Equal(progress, want) {
		t.Fatalf("progress = %+v, want %+v", progress, want)
	}
}

func TestConvertExportRecordsFailuresAndKeepsQueue(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	broken := writeAudioFixture(t, filepath.Join(root, "broken.mp3"), "AUDIO FAIL")
	healthy := writeAudioFixture(t, filepath.Join(root, "ok.mp3"), "AUDIO")
	output := t.TempDir()

	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items:     []AudioExportItem{audioItem(broken, "", "wav"), audioItem(healthy, "", "wav")},
		OutputDir: output,
	})
	if err != nil {
		t.Fatal(err)
	}
	brokenRow := result.Items[0]
	if brokenRow.Processed != 1 || brokenRow.OutputPath != "" {
		t.Fatalf("broken row = %+v", brokenRow)
	}
	if len(brokenRow.Failures) != 1 || brokenRow.Failures[0].RelativePath != "broken.mp3" || brokenRow.Failures[0].Reason == "" {
		t.Fatalf("broken row = %+v", brokenRow)
	}
	if entries, err := os.ReadDir(output); err != nil || len(entries) != 1 {
		t.Fatalf("output entries = %v err=%v (staging must be cleaned)", entries, err)
	}
	healthyRow := result.Items[1]
	if healthyRow.OutputPath == "" || len(healthyRow.Failures) != 0 {
		t.Fatalf("healthy row must still convert: %+v", healthyRow)
	}
}

func TestConvertExportCancelsQueueWithoutLosingFinishedFile(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	first := writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO one")
	second := writeAudioFixture(t, filepath.Join(root, "b.mp3"), "AUDIO two")
	output := t.TempDir()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	service.emitProgress = func(progress audioExportProgress) {
		if progress.ItemIndex == 0 && progress.Processed == 1 {
			cancel()
		}
	}

	result, err := service.ConvertExport(ctx, AudioExportRequest{
		Items:     []AudioExportItem{audioItem(first, "", "mp3"), audioItem(second, "", "mp3")},
		OutputDir: output,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Cancelled {
		t.Fatal("result must report cancellation")
	}
	if result.Items[0].OutputPath == "" || result.Items[0].Processed != 1 {
		t.Fatalf("finished row = %+v", result.Items[0])
	}
	if result.Items[1].Processed != 0 || result.Items[1].OutputPath != "" {
		t.Fatalf("queued row must stay untouched: %+v", result.Items[1])
	}
	if _, err := os.Stat(filepath.Join(output, "a.mp3")); err != nil {
		t.Fatalf("finished file must be kept: %v", err)
	}
	if _, err := os.Stat(filepath.Join(output, "b.mp3")); !os.IsNotExist(err) {
		t.Fatalf("queued file must be skipped: %v", err)
	}
}

func TestConvertExportCancelBeforeStart(t *testing.T) {
	service := newTestAudioService(t)
	source := writeAudioFixture(t, filepath.Join(t.TempDir(), "a.mp3"), "AUDIO")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	result, err := service.ConvertExport(ctx, AudioExportRequest{
		Items: []AudioExportItem{audioItem(source, "", "mp3")}, OutputDir: t.TempDir(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Cancelled {
		t.Fatal("canceled context must be reported")
	}
	if len(result.Items) != 1 || result.Items[0].Processed != 0 || result.Items[0].Total != 1 {
		t.Fatalf("items = %+v", result.Items)
	}
}

func TestConvertExportRejectsInvalidRequests(t *testing.T) {
	service := newTestAudioService(t)
	output := t.TempDir()
	file := writeAudioFixture(t, filepath.Join(t.TempDir(), "a.mp3"), "AUDIO")
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{{Path: "/nope", Format: "aac"}}, OutputDir: output}); localizedErrorKey(err) != "errors.audio.formatUnsupported" {
		t.Fatalf("invalid format error = %v", err)
	}
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{{Path: "/nope", Format: "wav", BitrateKbps: 192}}, OutputDir: output}); localizedErrorKey(err) != "errors.audio.bitrateInvalid" {
		t.Fatalf("lossless bitrate error = %v", err)
	}
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{{Path: "/nope", Format: "mp3", Volume: audioVolumePtr(250)}}, OutputDir: output}); localizedErrorKey(err) != "errors.audio.volumeInvalid" {
		t.Fatalf("volume out of range error = %v", err)
	}
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{audioItem("/nope", "", "mp3")}, OutputDir: filepath.Join(output, "missing")}); localizedErrorKey(err) != "errors.audio.outputDirInvalid" {
		t.Fatalf("missing output dir error = %v", err)
	}
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{audioItem(file, "", "mp3")}, OutputDir: file}); localizedErrorKey(err) != "errors.audio.outputDirInvalid" {
		t.Fatalf("file as output dir error = %v", err)
	}

	service.mu.Lock()
	service.runs["busy"] = func() {}
	service.mu.Unlock()
	_, err := service.ConvertExport(context.Background(), AudioExportRequest{RunID: "busy", Items: []AudioExportItem{audioItem(file, "", "mp3")}, OutputDir: output})
	if localizedErrorKey(err) != "errors.audio.exportAlreadyRunning" {
		t.Fatalf("duplicate run error = %v", err)
	}
}

func TestConvertExportRecordsUnreadableInputOnRow(t *testing.T) {
	service := newTestAudioService(t)
	output := t.TempDir()
	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		Items: []AudioExportItem{audioItem(filepath.Join(t.TempDir(), "missing.mp3"), "", "mp3")}, OutputDir: output,
	})
	if err != nil {
		t.Fatal(err)
	}
	row := result.Items[0]
	if len(row.Failures) != 1 || row.Failures[0].RelativePath != "missing.mp3" || row.OutputPath != "" {
		t.Fatalf("row = %+v", row)
	}
}

func TestCancelExportStopsRunningBatchByRunID(t *testing.T) {
	root := t.TempDir()
	first := writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO one")
	second := writeAudioFixture(t, filepath.Join(root, "b.mp3"), "AUDIO two")
	output := t.TempDir()

	var service *AudioConvertService
	service = newTestAudioServiceWithEmitter(t, func(progress audioExportProgress) {
		if progress.RunID == "batch" && progress.Processed == 1 {
			service.CancelExport("batch")
		}
	})
	result, err := service.ConvertExport(context.Background(), AudioExportRequest{
		RunID: "batch", Items: []AudioExportItem{audioItem(first, "", "mp3"), audioItem(second, "", "mp3")},
		OutputDir: output,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Cancelled || result.Items[0].Processed != 1 || result.Items[1].Processed != 0 {
		t.Fatalf("result = %+v", result)
	}
	service.mu.Lock()
	active, runs := service.active, len(service.runs)
	service.mu.Unlock()
	if active != nil || runs != 0 {
		t.Fatalf("registration must be released: active=%v runs=%d", active != nil, runs)
	}
}

func TestBuildAudioExportLayoutFallsBackWhenRootIsNotAncestor(t *testing.T) {
	output := t.TempDir()
	source := writeAudioFixture(t, filepath.Join(t.TempDir(), "song.mp3"), "AUDIO")
	layout := buildAudioExportLayout([]AudioExportItem{
		{Path: source, Root: t.TempDir(), Format: "mp3"},
	}, output, true)
	if layout.files[0].dir != output || layout.files[0].stem != "song" {
		t.Fatalf("plan = %+v", layout.files[0])
	}
}
