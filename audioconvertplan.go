package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

type audioFormat struct {
	ext      string
	codec    string
	lossless bool
}

const maxAudioPathAttempts = 10000

var audioFormats = map[string]audioFormat{
	"mp3":  {ext: ".mp3", codec: "libmp3lame"},
	"m4a":  {ext: ".m4a", codec: "aac"},
	"wav":  {ext: ".wav", codec: "pcm_s16le", lossless: true},
	"flac": {ext: ".flac", codec: "flac", lossless: true},
	"ogg":  {ext: ".ogg", codec: "libvorbis"},
	"opus": {ext: ".opus", codec: "libopus"},
	"aiff": {ext: ".aiff", codec: "pcm_s16be", lossless: true},
	"alac": {ext: ".m4a", codec: "alac", lossless: true},
	"ac3":  {ext: ".ac3", codec: "ac3"},
	"wma":  {ext: ".wma", codec: "wmav2"},
}

func (req *AudioExportRequest) validate() (audioFormat, error) {
	format, ok := audioFormats[req.Format]
	if !ok {
		return audioFormat{}, userErrorParams("errors.audio.formatUnsupported", map[string]any{"format": req.Format})
	}
	if !format.lossless {
		if req.BitrateKbps == 0 {
			req.BitrateKbps = 192
		}
		if !slices.Contains([]int{64, 96, 128, 160, 192, 256, 320}, req.BitrateKbps) {
			return audioFormat{}, userErrorParams("errors.audio.bitrateInvalid", map[string]any{"bitrate": req.BitrateKbps})
		}
	}
	if !slices.Contains([]int{0, 22050, 44100, 48000, 96000}, req.SampleRate) {
		return audioFormat{}, userErrorParams("errors.audio.sampleRateInvalid", map[string]any{"sampleRate": req.SampleRate})
	}
	if req.Channels < 0 || req.Channels > 2 {
		return audioFormat{}, userErrorParams("errors.audio.channelsInvalid", map[string]any{"channels": req.Channels})
	}
	return format, nil
}

func audioFFmpegArgs(input, output string, req AudioExportRequest, format audioFormat) []string {
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin", "-xerror", "-n",
		"-protocol_whitelist", "file", "-i", input, "-map", "0:a:0", "-map_metadata", "0", "-c:a", format.codec,
	}
	if !format.lossless {
		args = append(args, "-b:a", strconv.Itoa(req.BitrateKbps)+"k")
		switch req.Format {
		case "opus":
			args = append(args, "-vbr", "off")
		case "ogg":
			args = append(args, "-minrate", strconv.Itoa(req.BitrateKbps)+"k", "-maxrate", strconv.Itoa(req.BitrateKbps)+"k")
		}
	}
	if req.SampleRate != 0 {
		args = append(args, "-ar", strconv.Itoa(req.SampleRate))
	}
	if req.Channels != 0 {
		args = append(args, "-ac", strconv.Itoa(req.Channels))
	}
	return append(args, output)
}

func audioFFprobeArgs(path string) []string {
	return []string{"-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0", "-show_entries", "stream=index", "-of", "json", "-i", path}
}

// audioSkippedExtensions 是明显不可能带音频流的扩展名，命中后不启动 ffprobe。
// 不含 .ts：它同时是 MPEG-TS 视频容器，必须按内容探测。音频扩展名、其余视频容器、无扩展名和未知扩展名也不在这里。
var audioSkippedExtensions = map[string]struct{}{
	"jpg": {}, "jpeg": {}, "png": {}, "gif": {}, "webp": {}, "avif": {}, "heic": {}, "tiff": {}, "bmp": {}, "svg": {}, "ico": {}, "psd": {}, "raw": {},
	"txt": {}, "md": {}, "log": {}, "csv": {}, "tsv": {}, "html": {}, "css": {}, "js": {}, "mjs": {}, "cjs": {}, "tsx": {}, "jsx": {}, "json": {}, "yaml": {}, "yml": {}, "toml": {}, "xml": {}, "srt": {},
	"pdf": {}, "doc": {}, "docx": {}, "xls": {}, "xlsx": {}, "ppt": {}, "pptx": {}, "epub": {},
	"zip": {}, "rar": {}, "7z": {}, "tar": {}, "gz": {}, "bz2": {}, "xz": {}, "zst": {},
	"exe": {}, "dll": {}, "so": {}, "dylib": {}, "bin": {}, "iso": {}, "dmg": {}, "pkg": {}, "appimage": {}, "apk": {}, "deb": {}, "rpm": {}, "msi": {},
	"ttf": {}, "otf": {}, "woff": {}, "woff2": {},
	"db": {}, "sqlite": {}, "sqlite3": {}, "mdb": {},
}

// skipAudioProbeByExtension 报告该文件是否可以不经探测直接跳过。
// 点开头且没有单独扩展名的隐藏文件仍按内容判断。
func skipAudioProbeByExtension(path string) bool {
	base := filepath.Base(path)
	ext := filepath.Ext(base)
	if ext == "" || ext == base {
		return false
	}
	_, skip := audioSkippedExtensions[strings.ToLower(ext[1:])]
	return skip
}

func probeHasAudio(output []byte) (bool, error) {
	var parsed struct {
		Streams []struct{ Index int } `json:"streams"`
	}
	err := json.Unmarshal(output, &parsed)
	return len(parsed.Streams) > 0, err
}

// audioOutputStem 去掉最后一个扩展名，同时保留只有一个前导点的隐藏文件名。
func audioOutputStem(name string) string {
	name = filepath.Base(name)
	if ext := filepath.Ext(name); ext != name {
		return strings.TrimSuffix(name, ext)
	}
	return name
}

// claimAudioPath 由调用方独占创建路径。已存在的文件、目录和链接会使编号递增。
func claimAudioPath(dir, stem, ext string, claim func(string) error) (string, bool, error) {
	for number := 1; number <= maxAudioPathAttempts; number++ {
		name := stem + ext
		if number > 1 {
			name = stem + "-" + strconv.Itoa(number) + ext
		}
		candidate := filepath.Join(dir, name)
		err := claim(candidate)
		if !errors.Is(err, fs.ErrExist) {
			return candidate, number > 1, err
		}
	}
	return "", false, &localizedError{Key: "errors.audio.outputNameExhausted"}
}

func audioConversionError(stderr []byte, err error) error {
	detail := []rune(strings.TrimSpace(strings.ToValidUTF8(string(stderr), "")))
	const maxDetail = 500
	if len(detail) > maxDetail {
		detail = detail[len(detail)-maxDetail:]
	}
	if len(detail) != 0 {
		return &localizedError{Key: "errors.audio.convertFailed", Detail: string(detail), cause: err}
	}
	return userErrorCause("errors.audio.convertFailed", err)
}
