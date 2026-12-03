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

// audioVolumeDefault 是未指定音量时的生效百分比，即保持原始音量。
const audioVolumeDefault = 100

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

// validate 逐项校验全部音频的最终参数；任一项非法就整体失败。
// 返回与 Items 下标对应的格式表，供转换时直接使用。
func (req *AudioExportRequest) validate() ([]audioFormat, error) {
	formats := make([]audioFormat, len(req.Items))
	for index := range req.Items {
		format, err := req.Items[index].validate()
		if err != nil {
			return nil, err
		}
		formats[index] = format
	}
	return formats, nil
}

// validate 校验单条音频的参数；无损格式必须传 0 比特率，有损格式省略时默认 192 kbps。
func (item *AudioExportItem) validate() (audioFormat, error) {
	format, ok := audioFormats[item.Format]
	if !ok {
		return audioFormat{}, userErrorParams("errors.audio.formatUnsupported", map[string]any{"format": item.Format})
	}
	if format.lossless {
		if item.BitrateKbps != 0 {
			return audioFormat{}, userErrorParams("errors.audio.bitrateInvalid", map[string]any{"bitrate": item.BitrateKbps})
		}
	} else {
		if item.BitrateKbps == 0 {
			item.BitrateKbps = 192
		}
		if !slices.Contains([]int{64, 96, 128, 160, 192, 256, 320}, item.BitrateKbps) {
			return audioFormat{}, userErrorParams("errors.audio.bitrateInvalid", map[string]any{"bitrate": item.BitrateKbps})
		}
	}
	if !slices.Contains([]int{0, 22050, 44100, 48000, 96000}, item.SampleRate) {
		return audioFormat{}, userErrorParams("errors.audio.sampleRateInvalid", map[string]any{"sampleRate": item.SampleRate})
	}
	if item.Channels < 0 || item.Channels > 2 {
		return audioFormat{}, userErrorParams("errors.audio.channelsInvalid", map[string]any{"channels": item.Channels})
	}
	if volume := item.volumePercent(); volume < 0 || volume > 200 {
		return audioFormat{}, userErrorParams("errors.audio.volumeInvalid", map[string]any{"volume": volume})
	}
	return format, nil
}

// volumePercent 返回生效音量百分比；未指定时按原始音量处理。
func (item *AudioExportItem) volumePercent() int {
	if item.Volume == nil {
		return audioVolumeDefault
	}
	return *item.Volume
}

// audioFFmpegArgs 生成导出的 ffmpeg 参数，包含音量滤镜。
func audioFFmpegArgs(input, output string, item AudioExportItem, format audioFormat) []string {
	return audioFFmpegArgsWithVolume(input, output, item, format, true)
}

// audioFFmpegArgsWithVolume 生成转换参数；试听预览传 applyVolume=false，
// 音量由前端 WebAudio 增益施加，避免每次调音量都要重新转码。
func audioFFmpegArgsWithVolume(input, output string, item AudioExportItem, format audioFormat, applyVolume bool) []string {
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin", "-xerror", "-n",
		"-protocol_whitelist", "file", "-i", input, "-map", "0:a:0", "-map_metadata", "0", "-c:a", format.codec,
	}
	if !format.lossless {
		args = append(args, "-b:a", strconv.Itoa(item.BitrateKbps)+"k")
		switch item.Format {
		case "opus":
			args = append(args, "-vbr", "off")
		case "ogg":
			args = append(args, "-minrate", strconv.Itoa(item.BitrateKbps)+"k", "-maxrate", strconv.Itoa(item.BitrateKbps)+"k")
		}
	}
	if item.SampleRate != 0 {
		args = append(args, "-ar", strconv.Itoa(item.SampleRate))
	}
	if item.Channels != 0 {
		args = append(args, "-ac", strconv.Itoa(item.Channels))
	}
	// 音量只在偏离原始音量时追加；factor 取最短十进制表示，避免出现 1.500000。
	if volume := item.volumePercent(); applyVolume && volume != audioVolumeDefault {
		args = append(args, "-af", "volume="+strconv.FormatFloat(float64(volume)/100, 'f', -1, 64))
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

// audioStderrDetail 截取 ffmpeg 输出的末尾 500 个字符，保留最有用的失败信息。
func audioStderrDetail(stderr []byte) string {
	detail := []rune(strings.TrimSpace(strings.ToValidUTF8(string(stderr), "")))
	const maxDetail = 500
	if len(detail) > maxDetail {
		detail = detail[len(detail)-maxDetail:]
	}
	return string(detail)
}

func audioConversionError(stderr []byte, err error) error {
	if detail := audioStderrDetail(stderr); detail != "" {
		return &localizedError{Key: "errors.audio.convertFailed", Detail: detail, cause: err}
	}
	return userErrorCause("errors.audio.convertFailed", err)
}
