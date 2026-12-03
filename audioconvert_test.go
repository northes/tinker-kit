package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// TestAudioToolHelperProcess 作为被 mock 的 ffmpeg/ffprobe 子进程运行。
func TestAudioToolHelperProcess(t *testing.T) {
	if os.Getenv("AUDIO_HELPER") != "1" {
		return
	}
	args := os.Args
	for index, arg := range args {
		if arg == "--" {
			args = args[index+1:]
			break
		}
	}
	if len(args) < 2 {
		os.Exit(2)
	}
	tool, rest := args[0], args[1:]
	switch tool {
	case "ffprobe":
		content, err := os.ReadFile(rest[len(rest)-1])
		if err != nil {
			os.Exit(2)
		}
		if strings.Contains(string(content), "AUDIO") {
			fmt.Print(`{"streams":[{"index":1}]}`)
		} else {
			fmt.Print(`{"streams":[]}`)
		}
	case "block":
		time.Sleep(time.Hour)
	case "ffmpeg":
		input := ""
		for index, arg := range rest {
			if arg == "-i" && index+1 < len(rest) {
				input = rest[index+1]
			}
		}
		content, err := os.ReadFile(input)
		if err != nil {
			os.Exit(2)
		}
		if strings.Contains(string(content), "FAIL") {
			fmt.Fprint(os.Stderr, "boom: simulated decoder error")
			os.Exit(1)
		}
		if err := os.WriteFile(rest[len(rest)-1], []byte("CONVERTED"), 0o666); err != nil {
			os.Exit(2)
		}
	default:
		os.Exit(2)
	}
	// 测试框架会向 stdout 打印 PASS，提前退出避免污染 ffprobe 的 JSON 输出。
	os.Exit(0)
}

func newTestAudioService(t *testing.T) *AudioConvertService {
	t.Helper()
	return newTestAudioServiceWithEmitter(t, func(audioExportProgress) {})
}

func newTestAudioServiceWithEmitter(t *testing.T, emit func(audioExportProgress)) *AudioConvertService {
	t.Helper()
	service := NewAudioConvertService()
	service.lookPath = func(name string) (string, error) { return "/usr/bin/" + name, nil }
	service.command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		commandArgs := append([]string{"-test.run=TestAudioToolHelperProcess", "--", filepath.Base(name)}, args...)
		cmd := exec.CommandContext(ctx, os.Args[0], commandArgs...)
		cmd.Env = append(os.Environ(), "AUDIO_HELPER=1")
		return cmd
	}
	service.emitProgress = emit
	return service
}

func writeAudioFixture(t *testing.T, path, content string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o777); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o666); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestAudioExportRequestValidate(t *testing.T) {
	cases := []struct {
		name       string
		item       AudioExportItem
		wantErrKey string
		wantBit    int
		wantFormat audioFormat
	}{
		{name: "default lossy bitrate", item: AudioExportItem{Path: "a.mp3", Format: "mp3"}, wantBit: 192, wantFormat: audioFormats["mp3"]},
		{name: "explicit bitrate", item: AudioExportItem{Path: "a.flac", Format: "ogg", BitrateKbps: 320}, wantBit: 320, wantFormat: audioFormats["ogg"]},
		{name: "lossless keeps zero bitrate", item: AudioExportItem{Path: "a.mp3", Format: "flac"}, wantBit: 0, wantFormat: audioFormats["flac"]},
		{name: "alac uses m4a extension", item: AudioExportItem{Path: "a.mp3", Format: "alac"}, wantBit: 0, wantFormat: audioFormats["alac"]},
		{name: "unknown format", item: AudioExportItem{Path: "a.mp3", Format: "aac"}, wantErrKey: "errors.audio.formatUnsupported"},
		{name: "unsupported bitrate", item: AudioExportItem{Path: "a.mp3", Format: "mp3", BitrateKbps: 100}, wantErrKey: "errors.audio.bitrateInvalid"},
		{name: "lossless bitrate must be zero", item: AudioExportItem{Path: "a.mp3", Format: "wav", BitrateKbps: 192}, wantErrKey: "errors.audio.bitrateInvalid"},
		{name: "unsupported sample rate", item: AudioExportItem{Path: "a.mp3", Format: "mp3", SampleRate: 8000}, wantErrKey: "errors.audio.sampleRateInvalid"},
		{name: "too many channels", item: AudioExportItem{Path: "a.mp3", Format: "mp3", Channels: 3}, wantErrKey: "errors.audio.channelsInvalid"},
		{name: "volume omitted follows original", item: AudioExportItem{Path: "a.mp3", Format: "mp3"}, wantBit: 192, wantFormat: audioFormats["mp3"]},
		{name: "volume silent", item: AudioExportItem{Path: "a.mp3", Format: "mp3", Volume: audioVolumePtr(0)}, wantBit: 192, wantFormat: audioFormats["mp3"]},
		{name: "volume full scale", item: AudioExportItem{Path: "a.mp3", Format: "flac", Volume: audioVolumePtr(200)}, wantBit: 0, wantFormat: audioFormats["flac"]},
		{name: "volume below range", item: AudioExportItem{Path: "a.mp3", Format: "mp3", Volume: audioVolumePtr(-1)}, wantErrKey: "errors.audio.volumeInvalid"},
		{name: "volume above range", item: AudioExportItem{Path: "a.mp3", Format: "mp3", Volume: audioVolumePtr(201)}, wantErrKey: "errors.audio.volumeInvalid"},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			request := AudioExportRequest{Items: []AudioExportItem{testCase.item}}
			formats, err := request.validate()
			if testCase.wantErrKey != "" {
				var localized *localizedError
				if !errors.As(err, &localized) || localized.Key != testCase.wantErrKey {
					t.Fatalf("error = %v, want key %s", err, testCase.wantErrKey)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if len(formats) != 1 || formats[0] != testCase.wantFormat {
				t.Fatalf("formats = %+v, want %+v", formats, testCase.wantFormat)
			}
			if request.Items[0].BitrateKbps != testCase.wantBit {
				t.Fatalf("bitrate = %d, want %d", request.Items[0].BitrateKbps, testCase.wantBit)
			}
		})
	}
}

func TestAudioExportRequestValidateRejectsAnyInvalidItem(t *testing.T) {
	request := AudioExportRequest{Items: []AudioExportItem{
		{Path: "ok.mp3", Format: "mp3", BitrateKbps: 320},
		{Path: "bad.mp3", Format: "mp3", SampleRate: 8000},
	}}
	_, err := request.validate()
	if key := localizedErrorKey(err); key != "errors.audio.sampleRateInvalid" {
		t.Fatalf("error = %v (key %q)", err, key)
	}
}

func TestAudioFFmpegArgs(t *testing.T) {
	lossless := audioFFmpegArgs("/in/a.wav", "/out/a.flac", AudioExportItem{Format: "flac", BitrateKbps: 0}, audioFormats["flac"])
	if strings.Contains(strings.Join(lossless, " "), "-b:a") {
		t.Fatalf("lossless args must not force bitrate: %v", lossless)
	}
	assertAudioArgs(t, lossless, "-c:a", "flac")
	assertAudioArgs(t, lossless, "-map_metadata", "0")
	if lossless[len(lossless)-1] != "/out/a.flac" {
		t.Fatalf("output must be last: %v", lossless)
	}

	lossy := audioFFmpegArgs("/in/a.flac", "/out/a.mp3", AudioExportItem{Format: "mp3", BitrateKbps: 256, SampleRate: 44100, Channels: 2}, audioFormats["mp3"])
	assertAudioArgs(t, lossy, "-b:a", "256k")
	assertAudioArgs(t, lossy, "-ar", "44100")
	assertAudioArgs(t, lossy, "-ac", "2")
	assertAudioArgs(t, lossy, "-c:a", "libmp3lame")

	follow := audioFFmpegArgs("/in/a.flac", "/out/a.opus", AudioExportItem{Format: "opus", BitrateKbps: 96}, audioFormats["opus"])
	if strings.Contains(strings.Join(follow, " "), "-ar ") || strings.Contains(strings.Join(follow, " "), "-ac ") {
		t.Fatalf("zero sample rate and channels must follow the source: %v", follow)
	}
	assertAudioArgs(t, follow, "-vbr", "off")
}

func TestAudioFFmpegArgsVolume(t *testing.T) {
	original := audioFFmpegArgs("/in/a.wav", "/out/a.flac", AudioExportItem{Format: "flac"}, audioFormats["flac"])
	explicit := audioFFmpegArgs("/in/a.wav", "/out/a.flac", AudioExportItem{Format: "flac", Volume: audioVolumePtr(100)}, audioFormats["flac"])
	if strings.Join(original, "\x00") != strings.Join(explicit, "\x00") {
		t.Fatalf("volume 100 must keep args unchanged: %v vs %v", original, explicit)
	}
	if slices.Contains(original, "-af") {
		t.Fatalf("volume 100 must not add -af: %v", original)
	}

	cases := []struct {
		name   string
		volume int
		want   string
	}{
		{name: "silent", volume: 0, want: "volume=0"},
		{name: "five percent", volume: 5, want: "volume=0.05"},
		{name: "one and a half", volume: 150, want: "volume=1.5"},
		{name: "double", volume: 200, want: "volume=2"},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			item := AudioExportItem{Format: "mp3", BitrateKbps: 256, SampleRate: 44100, Channels: 2, Volume: audioVolumePtr(testCase.volume)}
			args := audioFFmpegArgs("/in/a.flac", "/out/a.mp3", item, audioFormats["mp3"])
			assertAudioArgs(t, args, "-af", testCase.want)
			if args[len(args)-1] != "/out/a.mp3" {
				t.Fatalf("output must stay last: %v", args)
			}
			if !slices.Contains(args, "-af") || slices.Index(args, "-af") < slices.Index(args, "-ac") {
				t.Fatalf("-af must follow the other output params: %v", args)
			}
		})
	}

	lossless := audioFFmpegArgs("/in/a.flac", "/out/a.wav", AudioExportItem{Format: "wav", Volume: audioVolumePtr(150)}, audioFormats["wav"])
	assertAudioArgs(t, lossless, "-af", "volume=1.5")
}

// audioVolumePtr 构造音量字段，nil 与显式 100 语义不同但效果一致。
func audioVolumePtr(volume int) *int { return &volume }

func assertAudioArgs(t *testing.T, args []string, flag, value string) {
	t.Helper()
	for index := 0; index+1 < len(args); index++ {
		if args[index] == flag && args[index+1] == value {
			return
		}
	}
	t.Fatalf("args %v missing %s %s", args, flag, value)
}

func TestAudioOutputStem(t *testing.T) {
	cases := map[string]string{
		"a.mp3":         "a",
		"a.b.c":         "a.b",
		"noext":         "noext",
		".hidden":       ".hidden",
		"dir/song.flac": "song",
	}
	for input, want := range cases {
		if got := audioOutputStem(input); got != want {
			t.Fatalf("audioOutputStem(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestClaimAudioPathIncrementsAndDetectsRenames(t *testing.T) {
	dir := t.TempDir()
	taken := map[string]bool{filepath.Join(dir, "song.mp3"): true, filepath.Join(dir, "song-2.mp3"): true}
	path, renamed, err := claimAudioPath(dir, "song", ".mp3", func(candidate string) error {
		if taken[candidate] {
			return fs.ErrExist
		}
		return os.WriteFile(candidate, nil, 0o666)
	})
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(dir, "song-3.mp3"); path != want || !renamed {
		t.Fatalf("claim = %q renamed=%v, want %q renamed", path, renamed, want)
	}

	fresh, renamed, err := claimAudioPath(dir, "other", ".mp3", func(candidate string) error {
		return os.WriteFile(candidate, nil, 0o666)
	})
	if err != nil || renamed || fresh != filepath.Join(dir, "other.mp3") {
		t.Fatalf("fresh claim = %q renamed=%v err=%v", fresh, renamed, err)
	}
}

func TestProbeHasAudio(t *testing.T) {
	has, err := probeHasAudio([]byte(`{"streams":[{"index":1},{"index":2}]}`))
	if err != nil || !has {
		t.Fatalf("streams present: has=%v err=%v", has, err)
	}
	has, err = probeHasAudio([]byte(`{"streams":[]}`))
	if err != nil || has {
		t.Fatalf("empty streams: has=%v err=%v", has, err)
	}
	if _, err := probeHasAudio([]byte("not json")); err == nil {
		t.Fatal("invalid probe output must report an error")
	}
}

func TestCountAudiosProbesStreamsAndSkipsSymlinks(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "nested", "b.dat"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "notes.txt"), "text")
	if err := os.Symlink(filepath.Join(root, "a.mp3"), filepath.Join(root, "link.mp3")); err != nil {
		t.Fatal(err)
	}

	count, err := service.CountAudiosInPath(context.Background(), root)
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("directory count = %d, want 2", count)
	}

	count, err = service.CountAudiosInFolder(context.Background(), root)
	if err != nil || count != 2 {
		t.Fatalf("folder count = %d err=%v", count, err)
	}

	count, err = service.CountAudiosInPath(context.Background(), filepath.Join(root, "a.mp3"))
	if err != nil || count != 1 {
		t.Fatalf("audio file count = %d err=%v", count, err)
	}

	count, err = service.CountAudiosInPath(context.Background(), filepath.Join(root, "notes.txt"))
	if err != nil || count != 0 {
		t.Fatalf("non-audio file count = %d err=%v", count, err)
	}

	count, err = service.CountAudiosInPath(context.Background(), filepath.Join(root, "link.mp3"))
	if err != nil || count != 0 {
		t.Fatalf("symlink count = %d err=%v", count, err)
	}
}

func TestListAudiosReturnsSingleFileWithEmptyRoot(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	file := writeAudioFixture(t, filepath.Join(root, "nested", "song.mp3"), "AUDIO")

	files, err := service.ListAudios(context.Background(), file)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 {
		t.Fatalf("files = %+v", files)
	}
	want := AudioSourceFile{Path: file, Root: "", RelativePath: "song.mp3", Name: "song.mp3"}
	if files[0] != want {
		t.Fatalf("file = %+v, want %+v", files[0], want)
	}
}

func TestListAudiosExpandsFolderWithRootAndRelativePaths(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	writeAudioFixture(t, filepath.Join(album, "sub", "a.mp3"), "AUDIO")
	writeAudioFixture(t, filepath.Join(album, "b.dat"), "AUDIO")
	writeAudioFixture(t, filepath.Join(album, "notes.txt"), "text")
	if err := os.Symlink(filepath.Join(album, "sub", "a.mp3"), filepath.Join(album, "link.mp3")); err != nil {
		t.Fatal(err)
	}

	files, err := service.ListAudios(context.Background(), album)
	if err != nil {
		t.Fatal(err)
	}
	var relative []string
	for _, file := range files {
		relative = append(relative, file.RelativePath)
		if file.Root != album {
			t.Fatalf("Root = %q, want %q", file.Root, album)
		}
		if want := filepath.Join(album, file.RelativePath); file.Path != want {
			t.Fatalf("Path = %q, want %q", file.Path, want)
		}
	}
	if want := []string{"b.dat", filepath.Join("sub", "a.mp3")}; !slices.Equal(relative, want) {
		t.Fatalf("list = %v, want %v", relative, want)
	}
}

func TestListAudiosRejectsMissingTools(t *testing.T) {
	service := newTestAudioService(t)
	service.lookPath = func(string) (string, error) { return "", exec.ErrNotFound }
	if _, err := service.ListAudios(context.Background(), t.TempDir()); localizedErrorKey(err) != "errors.audio.toolsMissing" {
		t.Fatalf("error = %v", err)
	}
}

func TestProbeInputKindClassifiesFilesAndFolders(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	file := writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO")
	folder := filepath.Join(root, "Album")
	if err := os.Mkdir(folder, 0o777); err != nil {
		t.Fatal(err)
	}
	if kind, err := service.ProbeInputKind(file); err != nil || kind != "file" {
		t.Fatalf("file kind = %q err=%v", kind, err)
	}
	if kind, err := service.ProbeInputKind(folder); err != nil || kind != "folder" {
		t.Fatalf("folder kind = %q err=%v", kind, err)
	}
}

func TestCountAudiosRejectsTypeMismatchAndMissingTools(t *testing.T) {
	service := newTestAudioService(t)
	root := t.TempDir()
	file := writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO")
	if _, err := service.CountAudiosInFolder(context.Background(), file); err == nil {
		t.Fatal("folder count on a file must fail")
	}

	service.lookPath = func(string) (string, error) { return "", exec.ErrNotFound }
	if _, err := service.CountAudiosInPath(context.Background(), file); err == nil {
		t.Fatal("missing tools must fail")
	}
	if available := service.ProbeTools(); available.FFmpeg || available.FFprobe {
		t.Fatalf("tools should be unavailable: %+v", available)
	}
}

func TestProbeToolsReportsEachBinary(t *testing.T) {
	service := newTestAudioService(t)
	service.lookPath = func(name string) (string, error) {
		if name == "ffprobe" {
			return "", exec.ErrNotFound
		}
		return "/usr/bin/" + name, nil
	}
	if available := service.ProbeTools(); !available.FFmpeg || available.FFprobe {
		t.Fatalf("availability = %+v", available)
	}
}

func TestOpenConvertFolderUsesInjectedOpener(t *testing.T) {
	service := newTestAudioService(t)

	var opened []string
	service.openFolder = func(path string) error {
		opened = append(opened, path)
		return nil
	}
	if err := service.OpenConvertFolder("/tmp/audio/Album"); err != nil {
		t.Fatalf("open folder: %v", err)
	}
	if len(opened) != 1 || opened[0] != "/tmp/audio/Album" {
		t.Fatalf("opened paths = %v", opened)
	}

	if err := service.OpenConvertFolder("   "); err == nil {
		t.Fatal("empty path must fail")
	} else if key := localizedErrorKey(err); key != "errors.audio.folderUnavailable" {
		t.Fatalf("empty path key = %q", key)
	}

	cause := errors.New("boom")
	service.openFolder = func(string) error { return cause }
	err := service.OpenConvertFolder("/tmp/audio")
	if key := localizedErrorKey(err); key != "errors.audio.folderOpenFailed" {
		t.Fatalf("failure key = %q", key)
	}
	if !errors.Is(err, cause) {
		t.Fatalf("failure must wrap cause: %v", err)
	}
}

func TestConvertExportMissingTools(t *testing.T) {
	service := newTestAudioService(t)
	service.lookPath = func(string) (string, error) { return "", exec.ErrNotFound }
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Items: []AudioExportItem{{Path: "a.mp3", Format: "mp3"}}}); err == nil {
		t.Fatal("missing tools must fail")
	} else if key := localizedErrorKey(err); key != "errors.audio.toolsMissing" {
		t.Fatalf("missing tools key = %q", key)
	}
}

func TestAudioConversionErrorKeepsTailOfStderr(t *testing.T) {
	err := audioConversionError([]byte("  boom\n"), errors.New("exit status 1"))
	var localized *localizedError
	if !errors.As(err, &localized) || localized.Key != "errors.audio.convertFailed" {
		t.Fatalf("error = %v", err)
	}
	if !strings.Contains(localized.Error(), "boom") {
		t.Fatalf("detail missing: %s", localized.Error())
	}
}

func TestSkipAudioProbeByExtension(t *testing.T) {
	skipped := []string{
		"cover.JPG", "cover.jpeg", "icon.png", "anim.gif", "pic.webp", "pic.avif", "pic.heic",
		"scan.tiff", "scan.bmp", "vector.svg", "favicon.ico", "layer.psd", "raw.raw",
		"notes.txt", "README.md", "app.log", "data.csv", "data.tsv", "page.html", "style.css",
		"main.js", "main.mjs", "main.cjs", "App.tsx", "App.jsx", "config.json", "ci.yaml",
		"ci.yml", "config.toml", "feed.xml", "subtitle.srt", ".hidden.txt",
		"doc.pdf", "doc.doc", "doc.docx", "sheet.xls", "sheet.xlsx", "slides.ppt", "slides.pptx", "book.epub",
		"pack.zip", "pack.rar", "pack.7z", "Archive.tar.gz", "pack.tar", "log.gz", "log.bz2", "log.xz", "log.zst",
		"app.exe", "lib.dll", "lib.so", "lib.dylib", "blob.bin", "image.iso", "disk.dmg", "app.pkg",
		"app.appimage", "app.apk", "app.deb", "app.rpm", "app.msi",
		"font.ttf", "font.otf", "font.woff", "font.woff2",
		"store.db", "store.sqlite", "store.sqlite3", "store.mdb",
	}
	for _, path := range skipped {
		if !skipAudioProbeByExtension(path) {
			t.Fatalf("%q 应直接跳过探测", path)
		}
	}
	probed := []string{
		"song.mp3", "song.MP3", "song.m4a", "song.flac", "song.opus", "song.ape", "song.wv",
		"clip.mp4", "clip.mkv", "clip.webm", "clip.ts", "clip.m2ts", "clip.mov", "clip.avi",
		"mystery.dat", "noext", ".hidden", "empty",
	}
	for _, path := range probed {
		if skipAudioProbeByExtension(path) {
			t.Fatalf("%q 必须按内容探测", path)
		}
	}
}

func TestDefaultAudioProbeWorkersCapsAtEightAndJobs(t *testing.T) {
	if got := defaultAudioProbeWorkers(0); got < 1 || got > 8 {
		t.Fatalf("工作池应落在 1 到 8: %d", got)
	}
	if got := defaultAudioProbeWorkers(1); got != 1 {
		t.Fatalf("候选数限制工作协程: %d", got)
	}
	if got := defaultAudioProbeWorkers(3); got > 3 {
		t.Fatalf("工作协程不应超过候选数: %d", got)
	}
	if got := defaultAudioProbeWorkers(10000); got > 8 || got < 1 {
		t.Fatalf("工作协程上限为 8: %d", got)
	}
}

// writeAudioEnumFixture 生成带音频、视频容器、非音频扩展名、隐藏文件与符号链接的目录。
func writeAudioEnumFixture(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	audio := []string{"song.mp3", "video.mp4", "video.ts", "clip.m2ts", "nested/voice.aac", "mystery.dat", "noext", ".hidden"}
	for _, relative := range audio {
		writeAudioFixture(t, filepath.Join(root, relative), "AUDIO "+relative)
	}
	writeAudioFixture(t, filepath.Join(root, "tone.wav"), "silence")
	writeAudioFixture(t, filepath.Join(root, "photo.JPG"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "notes.txt"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "doc.pdf"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "pack.zip"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "extra.tar.gz"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "font.ttf"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "data.sqlite"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "app.exe"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, ".hidden.txt"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "readme.md"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "script.tsx"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "archive.7z"), "AUDIO")
	if err := os.Symlink(filepath.Join(root, "song.mp3"), filepath.Join(root, "link.mp3")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(root, filepath.Join(root, "nested-link")); err != nil {
		t.Fatal(err)
	}
	return root
}

// collectAudioPaths 收集一次枚举得到的相对路径，已经按相对路径排序。
func collectAudioPaths(t *testing.T, service *AudioConvertService, path, kind string) []string {
	t.Helper()
	var paths []string
	if err := service.visitAudios(context.Background(), "ffprobe", path, kind, func(input audioInput) {
		paths = append(paths, input.relativePath)
	}); err != nil {
		t.Fatal(err)
	}
	return paths
}

func TestVisitAudiosSkipsNonAudioExtensionsWithoutProbing(t *testing.T) {
	service := newTestAudioService(t)
	root := writeAudioEnumFixture(t)
	var mu sync.Mutex
	probed := make(map[string]bool)
	helper := service.command
	service.command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		if filepath.Base(name) == "ffprobe" {
			mu.Lock()
			probed[filepath.Base(args[len(args)-1])] = true
			mu.Unlock()
		}
		return helper(ctx, name, args...)
	}

	got := collectAudioPaths(t, service, root, "folder")
	want := []string{".hidden", "clip.m2ts", "mystery.dat", "nested/voice.aac", "noext", "song.mp3", "video.mp4", "video.ts"}
	if !slices.Equal(got, want) {
		t.Fatalf("音频列表 = %v, 期望 %v", got, want)
	}
	for _, skipped := range []string{"photo.JPG", "notes.txt", "doc.pdf", "pack.zip", "extra.tar.gz", "font.ttf", "data.sqlite", "app.exe", ".hidden.txt", "readme.md", "script.tsx", "archive.7z", "link.mp3"} {
		if probed[skipped] {
			t.Fatalf("%q 不应启动 ffprobe", skipped)
		}
	}
	// 含音频扩展名、视频容器、无扩展名和未知扩展名的文件才会被探测，tone.wav 也在内。
	if len(probed) != 9 {
		t.Fatalf("ffprobe 调用 %d 次，期望 9：%v", len(probed), probed)
	}
}

func TestCountAudiosSkipsNonAudioExtensionFile(t *testing.T) {
	service := newTestAudioService(t)
	file := writeAudioFixture(t, filepath.Join(t.TempDir(), "photo.png"), "AUDIO")
	var calls atomic.Int64
	service.command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		calls.Add(1)
		return exec.CommandContext(ctx, "/usr/bin/false")
	}
	count, err := service.CountAudiosInPath(context.Background(), file)
	if err != nil || count != 0 {
		t.Fatalf("count=%d err=%v", count, err)
	}
	if calls.Load() != 0 {
		t.Fatalf("非音频扩展名不应调用 ffprobe: %d", calls.Load())
	}
}

func TestVisitAudiosConcurrentMatchesSerial(t *testing.T) {
	root := writeAudioEnumFixture(t)
	serialService := newTestAudioService(t)
	serialService.probeWorkers = func(int) int { return 1 }
	serial := collectAudioPaths(t, serialService, root, "folder")

	concurrentService := newTestAudioService(t)
	concurrentService.probeWorkers = func(int) int { return 8 }
	concurrent := collectAudioPaths(t, concurrentService, root, "folder")

	if !slices.Equal(serial, concurrent) {
		t.Fatalf("并发结果 %v 与串行结果 %v 不一致", concurrent, serial)
	}
	if len(concurrent) != 8 {
		t.Fatalf("并发结果数量 = %d, 期望 8", len(concurrent))
	}
}

func TestVisitAudiosCancelStopsUnstartedFiles(t *testing.T) {
	service := newTestAudioService(t)
	service.probeWorkers = func(int) int { return 1 }
	root := t.TempDir()
	writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO a")
	writeAudioFixture(t, filepath.Join(root, "b.mp3"), "AUDIO b")
	writeAudioFixture(t, filepath.Join(root, "c.mp3"), "AUDIO c")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var calls atomic.Int64
	blocked := make(chan struct{})
	var once sync.Once
	helper := service.command
	service.command = func(cmdCtx context.Context, name string, args ...string) *exec.Cmd {
		if filepath.Base(name) == "ffprobe" && calls.Add(1) == 2 {
			once.Do(func() { close(blocked) })
			cmd := exec.CommandContext(cmdCtx, os.Args[0], "-test.run=TestAudioToolHelperProcess", "--", "block", "wait")
			cmd.Env = append(os.Environ(), "AUDIO_HELPER=1")
			return cmd
		}
		return helper(cmdCtx, name, args...)
	}

	var (
		got  []string
		err  error
		done = make(chan struct{})
	)
	go func() {
		defer close(done)
		err = service.visitAudios(ctx, "ffprobe", root, "folder", func(input audioInput) {
			got = append(got, input.relativePath)
		})
	}()
	select {
	case <-blocked:
	case <-time.After(10 * time.Second):
		t.Fatal("第二个探测没有开始")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("取消后枚举没有返回")
	}
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
	// 第一个文件已探测完成；第二个探测被取消，第三个尚未开始，都不应产生结果。
	if !slices.Equal(got, []string{"a.mp3"}) {
		t.Fatalf("取消后的结果 = %v, 期望仅 a.mp3", got)
	}
	if calls.Load() != 2 {
		t.Fatalf("不应启动第三个探测: %d", calls.Load())
	}
}

func TestListAudiosOrdersByRelativePathAndKeepsConcurrency(t *testing.T) {
	service := newTestAudioService(t)
	service.probeWorkers = func(int) int { return 4 }
	root := t.TempDir()
	album := filepath.Join(root, "Album")
	// 创建顺序故意和相对路径顺序相反，探测完成顺序也不按路径。
	for _, relative := range []string{"z.mp3", "m.wav", filepath.Join("a", "b.mp3"), filepath.Join("a", "a.mp3")} {
		writeAudioFixture(t, filepath.Join(album, relative), "AUDIO")
	}
	var running atomic.Int32
	var maxRunning atomic.Int32
	helper := service.command
	service.command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		if filepath.Base(name) != "ffprobe" {
			return helper(ctx, name, args...)
		}
		current := running.Add(1)
		for {
			previous := maxRunning.Load()
			if current <= previous || maxRunning.CompareAndSwap(previous, current) {
				break
			}
		}
		defer running.Add(-1)
		if strings.HasSuffix(filepath.ToSlash(args[len(args)-1]), "a/a.mp3") {
			time.Sleep(200 * time.Millisecond)
		}
		return helper(ctx, name, args...)
	}

	files, err := service.ListAudios(context.Background(), album)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{filepath.Join("a", "a.mp3"), filepath.Join("a", "b.mp3"), "m.wav", "z.mp3"}
	var got []string
	for _, file := range files {
		got = append(got, file.RelativePath)
		if file.Root != album {
			t.Fatalf("Root = %q, want %q", file.Root, album)
		}
		if file.Name != filepath.Base(file.Path) {
			t.Fatalf("Name = %q, Path = %q", file.Name, file.Path)
		}
	}
	if !slices.Equal(got, want) {
		t.Fatalf("枚举顺序 = %v, 期望 %v", got, want)
	}
	if maxRunning.Load() < 2 {
		t.Fatalf("探测没有并发: max=%d", maxRunning.Load())
	}
}

func TestVisitAudiosSkipsNonMediaProbeFailure(t *testing.T) {
	service := newTestAudioService(t)
	service.probeWorkers = func(int) int { return 4 }
	root := t.TempDir()
	writeAudioFixture(t, filepath.Join(root, "bad.mp3"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "good.mp3"), "AUDIO")
	helper := service.command
	service.command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		if filepath.Base(name) == "ffprobe" && filepath.Base(args[len(args)-1]) == "bad.mp3" {
			return exec.CommandContext(ctx, "/usr/bin/false")
		}
		return helper(ctx, name, args...)
	}
	got := collectAudioPaths(t, service, root, "folder")
	if !slices.Equal(got, []string{"good.mp3"}) {
		t.Fatalf("结果 = %v, 期望仅 good.mp3", got)
	}
}

func TestVisitAudiosReportsProbeFailure(t *testing.T) {
	service := newTestAudioService(t)
	service.probeWorkers = func(int) int { return 4 }
	root := t.TempDir()
	writeAudioFixture(t, filepath.Join(root, "a.mp3"), "AUDIO")
	writeAudioFixture(t, filepath.Join(root, "b.mp3"), "AUDIO")
	missing := filepath.Join(t.TempDir(), "missing-ffprobe")
	service.command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		return exec.CommandContext(ctx, missing)
	}
	var visited int
	err := service.visitAudios(context.Background(), "ffprobe", root, "folder", func(audioInput) {
		visited++
	})
	if key := localizedErrorKey(err); key != "errors.audio.probeFailed" {
		t.Fatalf("error = %v (key %q)", err, key)
	}
	if visited != 0 {
		t.Fatalf("全部探测失败时不该有结果: %d", visited)
	}
}

// TestAudioEnumerationTiming 需显式设置 AUDIO_ENUM_DIR 才运行，用真实 ffprobe 对比串行与并发耗时。
func TestAudioEnumerationTiming(t *testing.T) {
	root := os.Getenv("AUDIO_ENUM_DIR")
	if root == "" {
		t.Skip("设置 AUDIO_ENUM_DIR 后运行真实目录耗时对比")
	}
	var total, skipped int
	if err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		total++
		if skipAudioProbeByExtension(path) {
			skipped++
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	service := NewAudioConvertService()

	if os.Getenv("AUDIO_ENUM_SERIAL") == "1" {
		// 改动前对每个常规文件串行启动 ffprobe，扩展名快筛还不存在。
		ffprobe, err := exec.LookPath("ffprobe")
		if err != nil {
			t.Fatal(err)
		}
		started := time.Now()
		var probed int
		walkErr := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry == nil || !entry.Type().IsRegular() {
				return nil
			}
			probed++
			cmd := exec.CommandContext(context.Background(), ffprobe, audioFFprobeArgs(path)...)
			_, _ = cmd.Output()
			return nil
		})
		if walkErr != nil {
			t.Fatal(walkErr)
		}
		t.Logf("改动前串行：常规文件 %d，全部探测，耗时 %s", probed, time.Since(started))
	}

	started := time.Now()
	count, err := service.CountAudiosInFolder(context.Background(), root)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("并发探测：文件 %d，跳过 %d，待探测 %d，音频 %d，耗时 %s", total, skipped, total-skipped, count, time.Since(started))
}
