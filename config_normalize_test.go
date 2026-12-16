package main

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestDefaultConfigTheme(t *testing.T) {
	cfg := defaultConfig()
	if cfg.ThemeMode != "dark" || cfg.LightTheme != "default-light" || cfg.DarkTheme != "default-dark" {
		t.Fatalf("默认主题配置为 %#v，期望暗色、default-light、default-dark", cfg)
	}
}

func TestNormalizeConfigTheme(t *testing.T) {
	tests := []struct {
		name string
		in   Config
		want Config
	}{
		{name: "保留浅色模式", in: Config{ThemeMode: "light", LightTheme: "default-light", DarkTheme: "default-dark"}, want: Config{ThemeMode: "light", LightTheme: "default-light", DarkTheme: "default-dark"}},
		{name: "保留深色模式", in: Config{ThemeMode: "dark", LightTheme: "default-light", DarkTheme: "default-dark"}, want: Config{ThemeMode: "dark", LightTheme: "default-light", DarkTheme: "default-dark"}},
		{name: "保留系统模式", in: Config{ThemeMode: "system", LightTheme: "default-light", DarkTheme: "default-dark"}, want: Config{ThemeMode: "system", LightTheme: "default-light", DarkTheme: "default-dark"}},
		{name: "未知主题回退", in: Config{ThemeMode: "system", LightTheme: "custom-light", DarkTheme: "custom-dark"}, want: Config{ThemeMode: "system", LightTheme: "default-light", DarkTheme: "default-dark"}},
		{name: "未知模式回退为深色", in: Config{ThemeMode: "custom"}, want: Config{ThemeMode: "dark", LightTheme: "default-light", DarkTheme: "default-dark"}},
		{name: "非法浅色主题回退", in: Config{ThemeMode: "light", LightTheme: "default-dark", DarkTheme: "default-dark"}, want: Config{ThemeMode: "light", LightTheme: "default-light", DarkTheme: "default-dark"}},
		{name: "非法深色主题回退", in: Config{ThemeMode: "dark", LightTheme: "default-light", DarkTheme: "default-light"}, want: Config{ThemeMode: "dark", LightTheme: "default-light", DarkTheme: "default-dark"}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := normalizeConfig(test.in)
			if got.ThemeMode != test.want.ThemeMode || got.LightTheme != test.want.LightTheme || got.DarkTheme != test.want.DarkTheme {
				t.Fatalf("主题规范化结果为 %#v，期望 %#v", got, test.want)
			}
		})
	}
}

func TestNormalizeConfigFavoritePaths(t *testing.T) {
	cfg := normalizeConfig(Config{
		FileSources: []FileSource{{
			FavoritePaths: []string{" /srv/app/../logs ", "/srv/logs", "", "bad\x00path"},
		}},
	})
	got := cfg.FileSources[0].FavoritePaths
	want := []string{"/srv/logs"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("收藏路径规范化结果为 %#v，期望 %#v", got, want)
	}
}

func TestNormalizeConfigTrayMatchTools(t *testing.T) {
	defaultTools := []string{"json", "time-convert", "text", "base64", "diff", "jwt", "url"}
	tests := []struct {
		name string
		in   []string
		want []string
	}{
		{name: "保留有效工具并过滤无效项", in: []string{"json", "unknown", "json", "url"}, want: []string{"json", "url"}},
		{name: "无效项回退到默认工具", in: []string{"unknown", "image"}, want: defaultTools},
		{name: "空数组回退到默认工具", in: []string{}, want: defaultTools},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			cfg := defaultConfig()
			cfg.TrayMatchTools = test.in
			got := normalizeConfig(cfg).TrayMatchTools
			if len(got) != len(test.want) {
				t.Fatalf("规范化后的托盘工具为 %#v，期望 %#v", got, test.want)
			}
			for i := range got {
				if got[i] != test.want[i] {
					t.Fatalf("规范化后的托盘工具为 %#v，期望 %#v", got, test.want)
				}
			}
		})
	}
}

func TestNormalizeConfigEditorFontSize(t *testing.T) {
	tests := []struct {
		in   int
		want int
	}{
		{in: 12, want: 12},
		{in: 14, want: 14},
		{in: 16, want: 16},
		{in: 18, want: 18},
		{in: 10, want: 16},
		{in: 11, want: 16},
		{in: 13, want: 16},
		{in: 15, want: 16},
		{in: 17, want: 16},
		{in: 19, want: 16},
		{in: 24, want: 16},
	}
	for _, test := range tests {
		cfg := defaultConfig()
		cfg.CodeEditorFontSize = test.in
		if got := normalizeConfig(cfg).CodeEditorFontSize; got != test.want {
			t.Fatalf("字号 %d 规范化为 %d，期望 %d", test.in, got, test.want)
		}
	}
}

func TestNormalizeConfigTabWidth(t *testing.T) {
	modeTests := []struct {
		in   string
		want string
	}{
		{in: "fixed", want: "fixed"},
		{in: "auto", want: "auto"},
		{in: "", want: "fixed"},
		{in: "wide", want: "fixed"},
	}
	for _, test := range modeTests {
		cfg := defaultConfig()
		cfg.TabWidthMode = test.in
		if got := normalizeConfig(cfg).TabWidthMode; got != test.want {
			t.Fatalf("宽度方式 %q 规范化为 %q，期望 %q", test.in, got, test.want)
		}
	}
	widthTests := []struct {
		in   int
		want int
	}{
		{in: 112, want: 112},
		{in: 128, want: 128},
		{in: 148, want: 148},
		{in: 168, want: 168},
		{in: 196, want: 196},
		{in: 137, want: 128},
		{in: 200, want: 196},
		{in: 120, want: 112},
		{in: 100, want: 112},
		{in: 0, want: 112},
		{in: -20, want: 112},
	}
	for _, test := range widthTests {
		cfg := defaultConfig()
		cfg.TabWidth = test.in
		if got := normalizeConfig(cfg).TabWidth; got != test.want {
			t.Fatalf("标签宽度 %d 规范化为 %d，期望 %d", test.in, got, test.want)
		}
	}
	// 自适应模式只影响渲染，存储的基础宽度不能被改写，切回固定时继续用它。
	cfg := defaultConfig()
	cfg.TabWidthMode = "auto"
	cfg.TabWidth = 168
	got := normalizeConfig(cfg)
	if got.TabWidthMode != "auto" || got.TabWidth != 168 {
		t.Fatalf("自适应模式应保持 %q + %d，得到 %q + %d", "auto", 168, got.TabWidthMode, got.TabWidth)
	}
}

func TestNormalizeConfigTimeWeekStart(t *testing.T) {
	tests := []struct {
		in   string
		want string
	}{
		{in: "monday", want: "monday"},
		{in: "sunday", want: "sunday"},
		{in: "", want: "monday"},
		{in: "saturday", want: "monday"},
	}
	for _, test := range tests {
		cfg := defaultConfig()
		cfg.TimeWeekStart = test.in
		if got := normalizeConfig(cfg).TimeWeekStart; got != test.want {
			t.Fatalf("周起始 %q 规范化为 %q，期望 %q", test.in, got, test.want)
		}
	}
}

func TestNormalizeConfigDoesNotAddTrayTools(t *testing.T) {
	cfg := defaultConfig()
	cfg.TrayMatchTools = []string{"json"}
	got := normalizeConfig(cfg)
	if len(got.TrayMatchTools) != 1 || got.TrayMatchTools[0] != "json" {
		t.Fatalf("规范化不应再向托盘工具列表补入其他项目，得到 %#v", got.TrayMatchTools)
	}
}

func TestDiffClipboardTargetOffNormalization(t *testing.T) {
	cfg := defaultConfig()
	cfg.DiffClipboardTargetMode = "off"
	cfg.TrayMatchTools = []string{"diff"}
	cfg = normalizeConfig(cfg)
	if cfg.DiffClipboardTargetMode != "off" {
		t.Fatalf("关闭模式被改写: %q", cfg.DiffClipboardTargetMode)
	}
	for _, id := range cfg.TrayMatchTools {
		if id == "diff" {
			t.Fatal("关闭差异对比后仍包含 diff 匹配项")
		}
	}
	if len(cfg.TrayMatchTools) == 0 {
		t.Fatal("关闭差异对比后至少应保留一个匹配工具")
	}

}

func TestImageSidebarToolIsFirstClass(t *testing.T) {
	inDefaults := false
	for _, id := range defaultSidebarToolIDs {
		if id == "image" {
			inDefaults = true
		}
	}
	if !inDefaults {
		t.Fatal("默认侧边栏工具缺少 image")
	}

	cfg := normalizeConfig(Config{SidebarTools: []SidebarToolConfig{{ID: "image", Enabled: true}}})
	kept := false
	for _, tool := range cfg.SidebarTools {
		if tool.ID == "image" {
			kept = true
		}
	}
	if !kept {
		t.Fatalf("规范化丢弃了 image 侧边栏工具: %#v", cfg.SidebarTools)
	}
}

func TestNormalizeTextGeneratorSources(t *testing.T) {
	sources := normalizeTextGeneratorSources([]TextGeneratorSource{
		{ID: " first ", Name: " First ", Content: "abc", Mode: "character"},
		{ID: "first", Name: "duplicate", Content: "ignored", Mode: "line"},
		{ID: "second", Name: "Second", Content: "one\ntwo", Mode: "line"},
		{ID: "third", Name: "Third", Content: "xyz", Mode: "invalid"},
		{ID: "", Name: "Missing ID", Content: "abc", Mode: "character"},
		{ID: "empty", Name: "Empty", Content: "", Mode: "character"},
	})
	if len(sources) != 3 {
		t.Fatalf("文本生成源规范化数量为 %d，期望 3: %#v", len(sources), sources)
	}
	if sources[0].ID != "first" || sources[0].Name != "First" {
		t.Fatalf("文本生成源未清理 ID 或名称: %#v", sources[0])
	}
	if sources[1].Mode != "line" || sources[2].Mode != "character" {
		t.Fatalf("文本生成源模式规范化错误: %#v", sources)
	}
}

func TestNormalizeConfigIncludesTextGeneratorDefaults(t *testing.T) {
	cfg := normalizeConfig(Config{})
	if cfg.TextGeneratorSources == nil || len(cfg.TextGeneratorSources) != 0 {
		t.Fatalf("空文本生成源应规范化为空列表: %#v", cfg.TextGeneratorSources)
	}
	found := false
	for _, tool := range cfg.SidebarTools {
		if tool.ID == "text-generator" {
			found = tool.Enabled
		}
	}
	if !found {
		t.Fatalf("默认侧栏应启用文本生成工具: %#v", cfg.SidebarTools)
	}
}

func TestNormalizeTaskCenterSettingsDefaultsAndBounds(t *testing.T) {
	cfg := normalizeConfig(Config{})
	if cfg.TaskConcurrency != 4 || cfg.TaskChunkConcurrency != 4 || cfg.TaskNotificationMode != "unfocused" {
		t.Fatalf("task defaults = %d/%d/%q", cfg.TaskConcurrency, cfg.TaskChunkConcurrency, cfg.TaskNotificationMode)
	}
	cfg.TaskConcurrency = 17
	cfg.TaskChunkConcurrency = 0
	cfg.TaskNotificationMode = "invalid"
	cfg = normalizeConfig(cfg)
	if cfg.TaskConcurrency != 4 || cfg.TaskChunkConcurrency != 4 || cfg.TaskNotificationMode != "unfocused" {
		t.Fatalf("invalid task settings not normalized: %d/%d/%q", cfg.TaskConcurrency, cfg.TaskChunkConcurrency, cfg.TaskNotificationMode)
	}
	cfg.TaskConcurrency = 1
	cfg.TaskChunkConcurrency = 16
	cfg.TaskNotificationMode = "always"
	cfg = normalizeConfig(cfg)
	if cfg.TaskConcurrency != 1 || cfg.TaskChunkConcurrency != 16 || cfg.TaskNotificationMode != "always" {
		t.Fatalf("valid task settings changed: %d/%d/%q", cfg.TaskConcurrency, cfg.TaskChunkConcurrency, cfg.TaskNotificationMode)
	}
}

func TestNormalizeWindowAppearance(t *testing.T) {
	defaults := defaultConfig()
	if defaults.WindowOpacity != 100 || !defaults.WindowBlur {
		t.Fatalf("默认窗口外观为 %d/%v，期望 100/true", defaults.WindowOpacity, defaults.WindowBlur)
	}

	legacy := defaultConfig()
	if err := json.Unmarshal([]byte(`{"language":"en-US"}`), &legacy); err != nil {
		t.Fatal(err)
	}
	legacy = normalizeConfig(legacy)
	if legacy.WindowOpacity != 100 || !legacy.WindowBlur {
		t.Fatalf("缺字段的老配置应为 100/true，得到 %d/%v", legacy.WindowOpacity, legacy.WindowBlur)
	}

	low := defaultConfig()
	if err := json.Unmarshal([]byte(`{"windowOpacity":12,"windowBlur":false}`), &low); err != nil {
		t.Fatal(err)
	}
	low = normalizeConfig(low)
	if low.WindowOpacity != 30 || low.WindowBlur {
		t.Fatalf("低于下限应收到 30 并保留关闭模糊，得到 %d/%v", low.WindowOpacity, low.WindowBlur)
	}

	high := defaultConfig()
	if err := json.Unmarshal([]byte(`{"windowOpacity":180,"windowBlur":true}`), &high); err != nil {
		t.Fatal(err)
	}
	high = normalizeConfig(high)
	if high.WindowOpacity != 100 || !high.WindowBlur {
		t.Fatalf("高于上限应收到 100，得到 %d/%v", high.WindowOpacity, high.WindowBlur)
	}
}

// User-Agent 会被原样写进请求报文：规范化只去掉首尾空白与 CR/LF，空值表示使用工具默认标识。
func TestNormalizeConfigInsertsPortForwardsAfterPorts(t *testing.T) {
	defaults := defaultSidebarTools()
	portsAt, forwardsAt, networkAt := -1, -1, -1
	for index, tool := range defaults {
		switch tool.ID {
		case "ports":
			portsAt = index
		case "port-forwards":
			forwardsAt = index
			if !tool.Enabled {
				t.Fatal("默认侧栏的 port-forwards 应为启用")
			}
		case "network-test":
			networkAt = index
		}
	}
	if portsAt < 0 || forwardsAt != portsAt+1 || networkAt != forwardsAt+1 {
		t.Fatalf("默认顺序应为 ports、port-forwards、network-test: %#v", defaults)
	}

	cfg := normalizeConfig(Config{SidebarTools: []SidebarToolConfig{
		{ID: "ports", Enabled: false},
		{ID: "json", Enabled: true},
		{ID: "network-test", Enabled: false},
	}})
	if cfg.SidebarTools[0].ID != "ports" || cfg.SidebarTools[0].Enabled {
		t.Fatalf("排在前面的 ports 应留在原位并保持停用: %#v", cfg.SidebarTools)
	}
	if cfg.SidebarTools[1].ID != "port-forwards" || !cfg.SidebarTools[1].Enabled {
		t.Fatalf("port-forwards 应紧跟 ports 且为启用: %#v", cfg.SidebarTools)
	}

	missingPorts := normalizeConfig(Config{SidebarTools: []SidebarToolConfig{{ID: "json", Enabled: true}}})
	foundPorts := false
	for index, tool := range missingPorts.SidebarTools {
		if tool.ID != "ports" {
			continue
		}
		foundPorts = true
		if !tool.Enabled {
			t.Fatal("按原规则补上的 ports 应为启用")
		}
		if index+1 >= len(missingPorts.SidebarTools) || missingPorts.SidebarTools[index+1].ID != "port-forwards" || !missingPorts.SidebarTools[index+1].Enabled {
			t.Fatalf("ports 缺失时 port-forwards 应紧跟补上的 ports: %#v", missingPorts.SidebarTools)
		}
	}
	if !foundPorts {
		t.Fatal("ports 不在列表里时应先补上")
	}

	kept := normalizeConfig(Config{SidebarTools: []SidebarToolConfig{
		{ID: "port-forwards", Enabled: false},
		{ID: "ports", Enabled: true},
	}})
	if kept.SidebarTools[0].ID != "port-forwards" || kept.SidebarTools[0].Enabled {
		t.Fatalf("已有的 port-forwards 不应被挪走或改成启用: %#v", kept.SidebarTools)
	}
}

func TestNormalizeNetworkTestUserAgent(t *testing.T) {
	settings := normalizeNetworkTestSettings(NetworkTestSettings{UserAgent: "  Mozilla/5.0\r\nInjected: 1  "})
	if settings.UserAgent != "Mozilla/5.0Injected: 1" {
		t.Fatalf("规范化后的 User-Agent = %q", settings.UserAgent)
	}
	empty := normalizeNetworkTestSettings(NetworkTestSettings{UserAgent: "   "})
	if empty.UserAgent != "" {
		t.Fatalf("空白 User-Agent 应保持为空（表示默认）：%q", empty.UserAgent)
	}
}
