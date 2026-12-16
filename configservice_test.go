package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
)

func TestServiceLogHighlightConfig(t *testing.T) {
	for _, data := range []string{`{}`, `{"serviceLogHighlightLevels":true}`, `{"serviceLogHighlightLevels":false}`} {
		cfg, err := decodeImportedConfig([]byte(data))
		if err != nil {
			t.Fatal(err)
		}
		want := data != `{"serviceLogHighlightLevels":false}`
		if cfg.ServiceLogHighlight != want {
			t.Fatalf("凸显着色默认值或显式选择未保留：%s", data)
		}
		path := filepath.Join(t.TempDir(), "config.json")
		service := &ConfigService{path: path, cfg: defaultConfig()}
		if err := service.Save(cfg); err != nil {
			t.Fatal(err)
		}
		persisted, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		reloaded := defaultConfig()
		if err := json.Unmarshal(persisted, &reloaded); err != nil {
			t.Fatal(err)
		}
		if reloaded.ServiceLogHighlight != want {
			t.Fatalf("凸显着色选择落盘后未保留：%s", data)
		}
	}
}

func TestServiceLogCollapseLinesConfig(t *testing.T) {
	cases := []struct {
		data string
		want int
	}{
		{`{}`, defaultServiceLogCollapseLines},
		{`{"serviceLogCollapseLines":20}`, 20},
		{`{"serviceLogCollapseLines":0}`, defaultServiceLogCollapseLines},
		{`{"serviceLogCollapseLines":-3}`, defaultServiceLogCollapseLines},
		{`{"serviceLogCollapseLines":1000}`, defaultServiceLogCollapseLines},
	}
	for _, c := range cases {
		cfg, err := decodeImportedConfig([]byte(c.data))
		if err != nil {
			t.Fatal(err)
		}
		if cfg.ServiceLogCollapseLines != c.want {
			t.Fatalf("折叠行数为 %d，期望 %d：%s", cfg.ServiceLogCollapseLines, c.want, c.data)
		}
	}
}

func TestDecodeImportedConfigFillsDefaultsAndKeepsCredentials(t *testing.T) {
	cfg, err := decodeImportedConfig([]byte(`{"language":"en-US","sshProfiles":[{"id":"profile-1","name":"prod","origin":"manual","host":"example.com","port":22,"username":"deploy","password":"secret"}]}`))
	if err != nil {
		t.Fatalf("decodeImportedConfig() error = %v", err)
	}
	if cfg.Language != "en-US" || cfg.ThemeMode != "dark" || cfg.ImageSources[0].ID != "local" {
		t.Fatalf("defaults were not filled: %#v", cfg)
	}
	if len(cfg.SSHProfiles) != 1 || cfg.SSHProfiles[0].Password != "secret" {
		t.Fatalf("credentials were not preserved: %#v", cfg.SSHProfiles)
	}
}

func TestExportConfigJSONContainsCurrentCredentials(t *testing.T) {
	cfg := defaultConfig()
	cfg.SSHProfiles = []SSHProfile{{ID: "profile-1", Name: "prod", Origin: "manual", Host: "example.com", Port: 22, Username: "deploy", Password: "secret"}}
	service := &ConfigService{cfg: normalizeConfig(cfg)}
	data, err := service.exportConfigJSON()
	if err != nil {
		t.Fatalf("exportConfigJSON() error = %v", err)
	}
	var exported Config
	if err := json.Unmarshal(data, &exported); err != nil {
		t.Fatalf("exported config is invalid JSON: %v", err)
	}
	if len(exported.SSHProfiles) != 1 || exported.SSHProfiles[0].Password != "secret" {
		t.Fatalf("export did not preserve credentials: %#v", exported.SSHProfiles)
	}
}

func TestDecodeImportedConfigRejectsMalformedDuplicateAndDanglingData(t *testing.T) {
	tests := []struct {
		name string
		data string
	}{
		{name: "malformed JSON", data: `{"language":`},
		{name: "duplicate image source", data: `{"imageSources":[{"id":"local","name":"Local","kind":"local"},{"id":"local","name":"Again","kind":"local"}]}`},
		{name: "duplicate SSH profile", data: `{"sshProfiles":[{"id":"p","name":"one","host":"host","username":"user","password":"secret"},{"id":"p","name":"two","host":"host","username":"user","password":"secret"}]}`},
		{name: "dangling image source profile", data: `{"imageSources":[{"id":"local","name":"Local","kind":"local"},{"id":"remote","name":"Remote","kind":"ssh","sshProfileID":"missing"}]}`},
		{name: "trailing JSON", data: `{} {}`},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if _, err := decodeImportedConfig([]byte(test.data)); err == nil {
				t.Fatal("expected invalid configuration to be rejected")
			}
		})
	}
}

func TestReplaceConfigReplacesAllOwnedFieldsAndNotifiesSubscribers(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	initial := defaultConfig()
	initial.Language = "en-US"
	initial.SSHProfiles = []SSHProfile{{ID: "old", Name: "old", Origin: "manual", Host: "old-host", Username: "user", Password: "old-secret", Port: 22}}
	service := &ConfigService{path: path, cfg: normalizeConfig(initial)}
	changes := 0
	service.setOnChange(func(Config) { changes++ })
	service.setOnChange(func(Config) { changes++ })

	cfg := defaultConfig()
	cfg.Language = "en-US"
	cfg.TabCloseActivation = "previous"
	cfg.SSHProfiles = []SSHProfile{{ID: "new", Name: "new", Origin: "manual", Host: "new-host", Username: "user", Password: "new-secret", Port: 22}}
	if err := service.replaceConfig(cfg); err != nil {
		t.Fatalf("replaceConfig() error = %v", err)
	}
	got := service.Get()
	if len(got.SSHProfiles) != 1 || got.SSHProfiles[0].ID != "new" || got.SSHProfiles[0].Password != "new-secret" || got.TabCloseActivation != "previous" {
		t.Fatalf("configuration was not replaced: %#v", got)
	}
	if changes != 2 {
		t.Fatalf("subscriber calls = %d, want 2", changes)
	}
	var persisted Config
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &persisted); err != nil {
		t.Fatal(err)
	}
	if persisted.SSHProfiles[0].Password != "new-secret" {
		t.Fatal("persisted config does not contain imported credential")
	}
}

func TestReplaceConfigRejectsInvalidConfigWithoutChangingState(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	service := &ConfigService{path: path, cfg: normalizeConfig(defaultConfig())}
	if err := service.replaceConfig(defaultConfig()); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	invalid := defaultConfig()
	invalid.FileSources = []FileSource{{ID: "remote", Name: "Remote", SSHProfileID: "missing"}}
	if err := service.replaceConfig(invalid); err == nil {
		t.Fatal("expected dangling reference to be rejected")
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) || len(service.Get().FileSources) != 0 {
		t.Fatal("invalid replacement changed persisted or in-memory configuration")
	}
}

func TestReplaceConfigWriteFailureKeepsCurrentConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	current := defaultConfig()
	current.Language = "en-US"
	service := &ConfigService{path: path, cfg: normalizeConfig(current)}
	next := defaultConfig()
	next.Language = "zh-CN"
	if err := service.replaceConfig(next); err == nil {
		t.Fatal("expected write failure")
	}
	if got := service.Get().Language; got != "en-US" {
		t.Fatalf("in-memory config changed after write failure: language = %q", got)
	}
}

func TestResetConfigRestoresDefaults(t *testing.T) {
	service := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(defaultConfig())}
	custom := defaultConfig()
	custom.Language = "en-US"
	custom.SSHProfiles = []SSHProfile{{ID: "custom", Name: "custom", Origin: "manual", Host: "host", Username: "user", Password: "secret", Port: 22}}
	if err := service.replaceConfig(custom); err != nil {
		t.Fatal(err)
	}
	got, err := service.ResetConfig()
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, normalizeConfig(defaultConfig())) {
		t.Fatalf("ResetConfig() = %#v, want defaults", got)
	}
}

func TestConfigServiceRejectsUnsupportedThemeIDs(t *testing.T) {
	root := t.TempDir()
	service := &ConfigService{path: filepath.Join(root, "config.json"), cfg: normalizeConfig(defaultConfig())}
	cfg := defaultConfig()
	cfg.LightTheme = "custom-light"
	cfg.DarkTheme = "custom-dark"

	if err := service.Save(cfg); err != nil {
		t.Fatalf("保存配置失败: %v", err)
	}
	b, err := os.ReadFile(service.path)
	if err != nil {
		t.Fatalf("读取规范化后的配置失败: %v", err)
	}
	var saved Config
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatalf("规范化后的配置不是有效 JSON: %v", err)
	}
	if saved.LightTheme != "default-light" || saved.DarkTheme != "default-dark" {
		t.Fatalf("保存后的主题 ID 为 %#v，期望 default-light 和 default-dark", saved)
	}
}

func TestConfigServiceDoesNotRewriteConfigOnLoad(t *testing.T) {
	root := t.TempDir()
	t.Setenv("HOME", root)
	path := configPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatalf("创建配置目录失败: %v", err)
	}
	data := `{"language":"en-US","trayMatchTools":["invalid"],"codeEditorFontSize":13}`
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatalf("写入测试配置失败: %v", err)
	}

	service := NewConfigService()
	if got := service.Get(); got.Language != "en-US" || len(got.TrayMatchTools) == 0 || got.CodeEditorFontSize != 16 {
		t.Fatalf("加载后的内存配置仍需应用当前默认值与规范化: %#v", got)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("读取配置失败: %v", err)
	}
	if string(b) != data {
		t.Fatalf("启动读取不应改写配置文件，得到 %s", b)
	}
}

func TestExistingHistoryFilesAreLeftUntouched(t *testing.T) {
	root := t.TempDir()
	historyPath := filepath.Join(root, "history.json")
	historyDir := filepath.Join(root, "history-data")
	entryPath := filepath.Join(historyDir, "entry-old.json.gz")
	if err := os.MkdirAll(historyDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(historyPath, []byte("legacy-index"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entryPath, []byte("legacy-entry"), 0o600); err != nil {
		t.Fatal(err)
	}
	service := &ConfigService{path: filepath.Join(root, "config.json"), cfg: normalizeConfig(defaultConfig())}
	if err := service.Save(service.Get()); err != nil {
		t.Fatalf("保存配置失败: %v", err)
	}
	for path, want := range map[string]string{historyPath: "legacy-index", entryPath: "legacy-entry"} {
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("旧历史文件 %s 不应被删除: %v", path, err)
		}
		if string(got) != want {
			t.Fatalf("旧历史文件 %s 内容被改写: %q", path, got)
		}
	}
}

func TestConfigServiceSaveConcurrentWrites(t *testing.T) {
	root := t.TempDir()
	service := &ConfigService{
		path: filepath.Join(root, "config.json"),
		cfg:  normalizeConfig(defaultConfig()),
	}

	const saveCount = 32
	configs := make([]Config, saveCount)
	for i := range configs {
		configs[i] = defaultConfig()
		configs[i].Language = fmt.Sprintf("test-language-%d", i)
	}

	var wg sync.WaitGroup
	errs := make(chan error, saveCount)
	for _, cfg := range configs {
		wg.Add(1)
		go func(cfg Config) {
			defer wg.Done()
			errs <- service.Save(cfg)
		}(cfg)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("并发保存配置失败: %v", err)
		}
	}

	b, err := os.ReadFile(service.path)
	if err != nil {
		t.Fatalf("读取保存后的配置失败: %v", err)
	}
	var saved Config
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatalf("并发保存后的配置不是有效 JSON: %v", err)
	}
	for _, cfg := range configs {
		if saved.Language == cfg.Language {
			info, err := os.Stat(service.path)
			if err != nil {
				t.Fatalf("获取配置文件信息失败: %v", err)
			}
			if info.Mode().Perm() != 0o600 {
				t.Fatalf("配置文件权限为 %o，期望 600", info.Mode().Perm())
			}
			return
		}
	}
	t.Fatalf("保存后的配置不是任一完整快照: %#v", saved)
}

func TestConfigServiceSavePropagatesWriteError(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "config-target")
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatalf("创建保存错误测试目录失败: %v", err)
	}
	service := &ConfigService{path: path, cfg: normalizeConfig(defaultConfig())}

	if err := service.Save(defaultConfig()); err == nil {
		t.Fatal("保存到目录时应返回错误")
	}
}

func TestNormalizeLegacyConfigKeepsUsageSourcesAndDanglingForwards(t *testing.T) {
	const profile = `{"id":"profile","name":"Host","origin":"manual","host":"host","port":22,"username":"user","password":"secret"}`
	const usage = `{"id":"local","name":"本机","kind":"local"},{"id":"remote","name":"Host","kind":"ssh","sshProfileID":"profile"}`
	const forwards = `{"id":"forward","sourceID":"remote","direction":"local","listenHost":"127.0.0.1","listenPort":8080,"targetHost":"127.0.0.1","targetPort":80},{"id":"dangling","sourceID":"gone","direction":"local","listenHost":"127.0.0.1","listenPort":8081,"targetHost":"127.0.0.1","targetPort":80}`
	for _, data := range []string{
		`{"sshProfiles":[` + profile + `],"portSources":[` + usage + `],"portForwards":[` + forwards + `]}`,
		`{"sshProfiles":[` + profile + `],"portSources":[` + usage + `],"portForwardSources":[],"portForwards":[` + forwards + `]}`,
	} {
		cfg, err := decodeImportedConfig([]byte(data))
		if err != nil {
			t.Fatalf("悬空转发不应导致导入失败: %v\n%s", err, data)
		}
		if len(cfg.PortSources) != 2 || cfg.PortSources[1].ID != "remote" || cfg.PortSources[1].SSHProfileID != "profile" {
			t.Fatalf("占用的 SSH 来源应原样保留: %#v", cfg.PortSources)
		}
		if len(cfg.PortForwardSources) != 1 || cfg.PortForwardSources[0].ID != "local" || cfg.PortForwardSources[0].Kind != "local" {
			t.Fatalf("转发来源应只有本机，不能从占用复制: %#v", cfg.PortForwardSources)
		}
		if len(cfg.PortForwards) != 2 || cfg.PortForwards[0].SourceID != "remote" || cfg.PortForwards[1].SourceID != "gone" {
			t.Fatalf("悬空转发应保留: %#v", cfg.PortForwards)
		}
	}
}

func TestDecodeImportedConfigRejectsInvalidForwardSourcesButNotDanglingForwards(t *testing.T) {
	const profile = `{"id":"profile","name":"Host","origin":"manual","host":"host","port":22,"username":"user","password":"secret"}`
	rejects := []string{
		`{"portForwards":[{"id":"bad","sourceID":"local","direction":"local","listenHost":"127.0.0.1","listenPort":8080,"targetHost":"127.0.0.1","targetPort":80}]}`,
		`{"portForwards":[{"id":"bad","sourceID":"","direction":"local","listenHost":"127.0.0.1","listenPort":8080,"targetHost":"127.0.0.1","targetPort":80}]}`,
		`{"sshProfiles":[` + profile + `],"portForwardSources":[{"id":"remote","name":"Host","kind":"http","sshProfileID":"profile"}]}`,
		`{"portForwardSources":[{"id":"remote","name":"Host","kind":"ssh","sshProfileID":"missing"}]}`,
		`{"sshProfiles":[` + profile + `],"portForwardSources":[{"id":"remote","name":"Host","kind":"ssh","sshProfileID":"profile"},{"id":"remote","name":"Again","kind":"ssh","sshProfileID":"profile"}]}`,
	}
	for _, data := range rejects {
		if _, err := decodeImportedConfig([]byte(data)); err == nil {
			t.Fatalf("非法转发来源或非法 sourceID 应拒绝导入: %s", data)
		}
	}
}
