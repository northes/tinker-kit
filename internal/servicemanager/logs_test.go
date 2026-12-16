package servicemanager

import (
	"context"
	"testing"
)

func TestAppendLogLineKeepsAnsiSequences(t *testing.T) {
	ctx := context.Background()
	monitor := &logMonitorState{
		LogMonitor: LogMonitor{ID: "monitor-1", Resource: ServiceResourceRef{Runtime: "docker", ID: "0123456789abcdef"}},
		ctx:        ctx,
		lines:      []ServiceLogLine{},
	}
	service := &Service{monitors: map[string]*logMonitorState{monitor.ID: monitor}}
	service.appendLogLine(ctx, monitor, "stdout", "2026-01-02T03:04:05.000000000Z \x1b[90msrvx 0.11.21\x1b[39m")
	if len(monitor.lines) != 1 {
		t.Fatalf("期望写入一行日志: %#v", monitor.lines)
	}
	line := monitor.lines[0]
	if line.Timestamp != "2026-01-02T03:04:05.000000000Z" {
		t.Fatalf("docker 时间戳解析被破坏: %q", line.Timestamp)
	}
	if line.Text != "\x1b[90msrvx 0.11.21\x1b[39m" {
		t.Fatalf("原始控制序列应保留给前端渲染: %q", line.Text)
	}
}

func TestRemoveLogMonitorDiscardsLateLines(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	monitor := &logMonitorState{LogMonitor: LogMonitor{ID: "local|docker||container"}, ctx: ctx, cancel: cancel}
	service := &Service{monitors: map[string]*logMonitorState{monitor.ID: monitor}}
	if err := service.RemoveLogMonitor(monitor.ID); err != nil {
		t.Fatal(err)
	}
	service.appendLogLine(ctx, monitor, "stdout", "late line")
	if len(service.GetLogMonitors("")) != 0 || len(monitor.lines) != 0 {
		t.Fatal("移除后的监控不应重新出现或接收迟到日志")
	}
}

func TestQueryLogBufferMergesTargetsAndLimitsVisibleLines(t *testing.T) {
	service := &Service{monitors: map[string]*logMonitorState{
		"local":  {LogMonitor: LogMonitor{ID: "local", TargetID: "local"}, lines: []ServiceLogLine{{Sequence: 1, MonitorID: "local", Text: "first"}, {Sequence: 3, MonitorID: "local", Text: "third"}}},
		"remote": {LogMonitor: LogMonitor{ID: "remote", TargetID: "ssh:host"}, lines: []ServiceLogLine{{Sequence: 2, MonitorID: "remote", Text: "second"}}},
	}}
	snapshot, err := service.QueryLogBuffer(QueryLogBufferRequest{MonitorIDs: []string{"local", "remote"}, Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Lines) != 2 || snapshot.Lines[0].Sequence != 2 || snapshot.Lines[1].Sequence != 3 {
		t.Fatalf("跨主机日志应按接收顺序合并并保留最近两行: %#v", snapshot.Lines)
	}
}

func TestServiceLogFilterMatchesVisibleText(t *testing.T) {
	service := &Service{}
	filter, err := service.newLogFilter(ServiceLogFilter{Query: "srvx"})
	if err != nil {
		t.Fatalf("构造过滤器失败: %v", err)
	}
	if !filter(ServiceLogLine{Text: "\x1b[90msrvx\x1b[0m 0.11.21"}) {
		t.Fatal("查询应命中可见文本，而不是被控制序列隔断")
	}
	anchored, err := service.newLogFilter(ServiceLogFilter{Query: "^srvx", Regex: true})
	if err != nil {
		t.Fatalf("构造正则过滤器失败: %v", err)
	}
	if !anchored(ServiceLogLine{Text: "\x1b[90msrvx 0.11.21\x1b[0m"}) {
		t.Fatal("锚点应针对可见文本生效")
	}
}

func TestStripAnsiSequencesKeepsPlainText(t *testing.T) {
	cases := map[string]string{
		"plain log line":                                      "plain log line",
		"\x1b[2K\x1b[1;32mOK\x1b[0m":                          "OK",
		"\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\": "link",
	}
	for input, want := range cases {
		if got := StripAnsiSequences(input); got != want {
			t.Fatalf("StripAnsiSequences(%q) = %q, 期望 %q", input, got, want)
		}
	}
}

func TestServiceLogFilterDoesNotMutateOriginalLine(t *testing.T) {
	service := &Service{}
	line := ServiceLogLine{Text: "ERROR database timeout", Stream: "stderr"}
	filter, err := service.newLogFilter(ServiceLogFilter{Query: "timeout", Streams: []string{"stderr"}})
	if err != nil || !filter(line) {
		t.Fatalf("expected matching filter, err=%v", err)
	}
	if line.Text != "ERROR database timeout" {
		t.Fatalf("filter mutated raw log line: %#v", line)
	}
	regex, err := service.newLogFilter(ServiceLogFilter{Query: `^error`, Regex: true})
	if err != nil || !regex(line) {
		t.Fatalf("expected case-insensitive regex match, err=%v", err)
	}
	if _, err := service.newLogFilter(ServiceLogFilter{Query: "[", Regex: true}); err == nil {
		t.Fatal("invalid regex should fail")
	}
}
