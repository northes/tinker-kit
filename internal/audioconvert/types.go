package audioconvert

import (
	"context"
	"os/exec"
)

const PreviewURLPrefix = "/audio-preview/"

type ToolAvailability struct {
	FFmpeg  bool `json:"ffmpeg"`
	FFprobe bool `json:"ffprobe"`
}

// ExportItem 是一条音频及其最终参数，继承已在配置层解析完成。
type ExportItem struct {
	Path        string `json:"path"` // 音频文件绝对路径
	Root        string `json:"root"` // 来源文件夹绝对路径；散文件为空
	Format      string `json:"format"`
	BitrateKbps int    `json:"bitrateKbps"` // 无损格式传 0
	SampleRate  int    `json:"sampleRate"`  // 0 表示跟随源
	Channels    int    `json:"channels"`    // 0 表示跟随源
	Volume      *int   `json:"volume"`      // 百分比：100 为原始音量，0 为静音；nil 按 100 处理
}

type ExportRequest struct {
	RunID         string       `json:"runID,omitempty"`
	Items         []ExportItem `json:"items"`
	OutputDir     string       `json:"outputDir"`
	KeepStructure bool         `json:"keepStructure"`
}

// SourceFile 是导入路径枚举出的一条音频，用于生成逐条音频行。
type SourceFile struct {
	Path         string `json:"path"`         // 音频文件绝对路径
	Root         string `json:"root"`         // 来源文件夹绝对路径；散文件为空
	RelativePath string `json:"relativePath"` // 相对 Root 的路径，散文件为文件名
	Name         string `json:"name"`         // 展示用文件名
}

type ExportFailure struct {
	RelativePath string `json:"relativePath"`
	Reason       string `json:"reason"`
}

// ExportItemResult 是单条音频的导出结果，失败时 OutputPath 为空。
type ExportItemResult struct {
	Path       string          `json:"path"`
	Total      int             `json:"total"`
	Processed  int             `json:"processed"`
	OutputPath string          `json:"outputPath,omitempty"`
	Renamed    bool            `json:"renamed"`
	Failures   []ExportFailure `json:"failures"`
}

type ExportResult struct {
	Cancelled bool               `json:"cancelled"`
	Items     []ExportItemResult `json:"items"`
}

type ExportProgress struct {
	RunID     string `json:"runID"`
	ItemIndex int    `json:"itemIndex"`
	Processed int    `json:"processed"`
	Total     int    `json:"total"`
}

// PreviewRequest 是一条音频的试听请求。Mode 为 source 时忽略其余参数，
// 为 adjusted 时按 Format/BitrateKbps/SampleRate/Channels 转码。
type PreviewRequest struct {
	Path        string `json:"path"`
	Mode        string `json:"mode"` // "source" | "adjusted"
	Format      string `json:"format"`
	BitrateKbps int    `json:"bitrateKbps"`
	SampleRate  int    `json:"sampleRate"`
	Channels    int    `json:"channels"`
}

// Preview 描述可直接填入 <audio src> 的地址；Cached 表示本次命中缓存。
type Preview struct {
	URL    string `json:"url"`
	Cached bool   `json:"cached"`
}

// Options 配置音频转换服务的外部依赖回调。
type Options struct {
	LookPath      func(string) (string, error)
	Command       func(context.Context, string, ...string) *exec.Cmd
	OpenFolder    func(string) error
	PickDirectory func() (string, error)
	ProbeWorkers  func(int) int
	EmitProgress  func(ExportProgress)
}
