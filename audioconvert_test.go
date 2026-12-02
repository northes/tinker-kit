package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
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
		request    AudioExportRequest
		wantErrKey string
		wantBit    int
		wantFormat audioFormat
	}{
		{name: "default lossy bitrate", request: AudioExportRequest{Format: "mp3"}, wantBit: 192, wantFormat: audioFormats["mp3"]},
		{name: "explicit bitrate", request: AudioExportRequest{Format: "ogg", BitrateKbps: 320}, wantBit: 320, wantFormat: audioFormats["ogg"]},
		{name: "lossless keeps zero bitrate", request: AudioExportRequest{Format: "flac"}, wantBit: 0, wantFormat: audioFormats["flac"]},
		{name: "alac uses m4a extension", request: AudioExportRequest{Format: "alac"}, wantBit: 0, wantFormat: audioFormats["alac"]},
		{name: "unknown format", request: AudioExportRequest{Format: "aac"}, wantErrKey: "errors.audio.formatUnsupported"},
		{name: "unsupported bitrate", request: AudioExportRequest{Format: "mp3", BitrateKbps: 100}, wantErrKey: "errors.audio.bitrateInvalid"},
		{name: "unsupported sample rate", request: AudioExportRequest{Format: "mp3", SampleRate: 8000}, wantErrKey: "errors.audio.sampleRateInvalid"},
		{name: "too many channels", request: AudioExportRequest{Format: "mp3", Channels: 3}, wantErrKey: "errors.audio.channelsInvalid"},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			request := testCase.request
			format, err := request.validate()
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
			if format != testCase.wantFormat {
				t.Fatalf("format = %+v, want %+v", format, testCase.wantFormat)
			}
			if request.BitrateKbps != testCase.wantBit {
				t.Fatalf("bitrate = %d, want %d", request.BitrateKbps, testCase.wantBit)
			}
		})
	}
}

func TestAudioFFmpegArgs(t *testing.T) {
	lossless := audioFFmpegArgs("/in/a.wav", "/out/a.flac", AudioExportRequest{Format: "flac", BitrateKbps: 192}, audioFormats["flac"])
	if strings.Contains(strings.Join(lossless, " "), "-b:a") {
		t.Fatalf("lossless args must not force bitrate: %v", lossless)
	}
	assertAudioArgs(t, lossless, "-c:a", "flac")
	assertAudioArgs(t, lossless, "-map_metadata", "0")
	if lossless[len(lossless)-1] != "/out/a.flac" {
		t.Fatalf("output must be last: %v", lossless)
	}

	lossy := audioFFmpegArgs("/in/a.flac", "/out/a.mp3", AudioExportRequest{Format: "mp3", BitrateKbps: 256, SampleRate: 44100, Channels: 2}, audioFormats["mp3"])
	assertAudioArgs(t, lossy, "-b:a", "256k")
	assertAudioArgs(t, lossy, "-ar", "44100")
	assertAudioArgs(t, lossy, "-ac", "2")
	assertAudioArgs(t, lossy, "-c:a", "libmp3lame")

	follow := audioFFmpegArgs("/in/a.flac", "/out/a.opus", AudioExportRequest{Format: "opus", BitrateKbps: 96}, audioFormats["opus"])
	if strings.Contains(strings.Join(follow, " "), "-ar ") || strings.Contains(strings.Join(follow, " "), "-ac ") {
		t.Fatalf("zero sample rate and channels must follow the source: %v", follow)
	}
	assertAudioArgs(t, follow, "-vbr", "off")
}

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

func TestConvertExportMissingTools(t *testing.T) {
	service := newTestAudioService(t)
	service.lookPath = func(string) (string, error) { return "", exec.ErrNotFound }
	if _, err := service.ConvertExport(context.Background(), AudioExportRequest{Format: "mp3", Items: []AudioExportItem{{Type: "file", Path: "a.mp3"}}}); err == nil {
		t.Fatal("missing tools must fail")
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
