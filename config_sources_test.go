package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestNormalizeImageSourceKeepsHistoricalIDs(t *testing.T) {
	cfg := normalizeConfig(Config{ImageSources: []ImageSource{
		{ID: "ssh:build-box", Name: "构建机", Kind: "ssh", SSHHost: "build-box"},
		{ID: "registry:550e8400-e29b-41d4-a716-446655440000", Name: "仓库", Kind: "registry", RegistryURL: "https://registry.example"},
	}})
	if len(cfg.ImageSources) != 3 {
		t.Fatalf("历史来源 ID 被丢弃: %#v", cfg.ImageSources)
	}
	if cfg.ImageSources[1].ID != "ssh:build-box" || cfg.ImageSources[2].ID != "registry:550e8400-e29b-41d4-a716-446655440000" {
		t.Fatalf("历史来源 ID 未保持原值: %#v", cfg.ImageSources)
	}
}

func TestConfigServiceSaveRejectsInvalidImageSource(t *testing.T) {
	root := t.TempDir()
	service := &ConfigService{path: filepath.Join(root, "config.json"), cfg: normalizeConfig(defaultConfig())}
	if err := service.Save(defaultConfig()); err != nil {
		t.Fatalf("保存初始配置失败: %v", err)
	}
	baseline, err := os.ReadFile(service.path)
	if err != nil {
		t.Fatalf("读取初始配置失败: %v", err)
	}
	before := service.Get()

	tests := []struct {
		name     string
		sources  []ImageSource
		wantKey  string
		wantName string
	}{
		{name: "空 registry 地址", sources: []ImageSource{{ID: "registry:repo-a", Name: "仓库A", Kind: "registry", RegistryURL: ""}}, wantKey: "errors.config.registryURLInvalid"},
		{name: "明文地址配标准 TLS", sources: []ImageSource{{ID: "registry:repo-a", Name: "仓库A", Kind: "registry", RegistryURL: "http://registry.example"}}, wantKey: "errors.config.registryURLSchemeMismatch"},
		{name: "无用户名的 registry 密码", sources: []ImageSource{{ID: "registry:repo-a", Name: "仓库A", Kind: "registry", RegistryURL: "https://registry.example", RegistryPassword: "secret"}}, wantKey: "errors.config.registryPasswordWithoutUsername"},
		{name: "非法指定仓库名", sources: []ImageSource{{ID: "registry:repo-a", Name: "仓库A", Kind: "registry", RegistryURL: "https://registry.example", RegistryRepositories: []string{"ns/app:latest"}}}, wantKey: "errors.config.registryRepositoryInvalid"},
		{name: "无私钥的密钥口令", sources: []ImageSource{{ID: "ssh:box-a", Name: "构建机A", Kind: "ssh", SSHHost: "box-a", SSHKeyPassphrase: "pass"}}, wantKey: "errors.config.sshKeyPassphraseWithoutKey"},
		{name: "非法 SSH 主机", sources: []ImageSource{{ID: "ssh:box-a", Name: "构建机A", Kind: "ssh", SSHHost: "bad host"}}, wantKey: "errors.config.sshHostInvalid"},
		{name: "非法 ID", sources: []ImageSource{{ID: "bad id", Name: "坏来源", Kind: "ssh", SSHHost: "box-a"}}, wantKey: "errors.config.sshImageSourceIDInvalid"},
		{name: "重复 ID 辨别第二项", sources: []ImageSource{
			{ID: "ssh:box-a", Name: "构建机A", Kind: "ssh", SSHHost: "box-a"},
			{ID: "ssh:box-a", Name: "构建机B", Kind: "ssh", SSHHost: "box-a"},
		}, wantKey: "errors.config.imageSourceIDDuplicate", wantName: "构建机B"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			cfg := defaultConfig()
			cfg.ImageSources = test.sources
			err := service.Save(cfg)
			if err == nil {
				t.Fatalf("保存含无效来源的配置应返回错误: %#v", test.sources)
			}
			if key := localizedErrorKey(err); key != "errors.config.imageSourceInvalid" {
				t.Fatalf("错误 key 为 %q，期望 errors.config.imageSourceInvalid", key)
			}
			if !strings.Contains(err.Error(), test.wantKey) {
				t.Fatalf("错误 %q 应包含内层 key %q", err.Error(), test.wantKey)
			}
			if test.wantName != "" && !strings.Contains(err.Error(), test.wantName) {
				t.Fatalf("错误 %q 应包含来源标识 %q", err.Error(), test.wantName)
			}
			if got := service.Get(); !imageSourcesEqual(got.ImageSources, before.ImageSources) {
				t.Fatalf("无效来源保存后内存配置不应变化: %#v", got.ImageSources)
			}
			b, err := os.ReadFile(service.path)
			if err != nil {
				t.Fatalf("读取配置文件失败: %v", err)
			}
			if string(b) != string(baseline) {
				t.Fatalf("无效来源保存后磁盘配置不应变化")
			}
		})
	}
}

func TestConfigServiceSaveAcceptsNormalizableImageSource(t *testing.T) {
	root := t.TempDir()
	profile := SSHProfile{ID: "profile-a", Name: "构建机A", Origin: "manual", Host: "box-a", Port: 22, Username: "dev"}
	initial := defaultConfig()
	initial.SSHProfiles = []SSHProfile{profile}
	service := &ConfigService{path: filepath.Join(root, "config.json"), cfg: normalizeConfig(initial)}

	cfg := defaultConfig()
	cfg.ImageSources = []ImageSource{
		{ID: "local", Kind: "local"},
		{ID: "ssh:box-a", Name: "构建机A", Kind: "ssh", SSHProfileID: profile.ID},
		{ID: "registry:repo-a", Name: "仓库A", Kind: "registry", RegistryURL: "https://REGISTRY.EXAMPLE/", RegistryUsername: "user", RegistryPassword: "pass"},
	}
	if err := service.Save(cfg); err != nil {
		t.Fatalf("保存可规范化来源失败: %v", err)
	}

	saved := service.Get()
	if len(saved.ImageSources) != 3 {
		t.Fatalf("保存后来源数量为 %d，期望 3: %#v", len(saved.ImageSources), saved.ImageSources)
	}
	if saved.ImageSources[0].Name != "本机" {
		t.Fatalf("本地来源名称未回填: %#v", saved.ImageSources[0])
	}
	if saved.ImageSources[1].SSHProfileID != profile.ID {
		t.Fatalf("SSH 来源未保留配置引用: %#v", saved.ImageSources[1])
	}
	if saved.ImageSources[2].RegistryURL != "https://registry.example" {
		t.Fatalf("registry 地址未标准化: %q", saved.ImageSources[2].RegistryURL)
	}
	if saved.ImageSources[1].RegistryURL != "" || saved.ImageSources[2].SSHHost != "" {
		t.Fatalf("无关字段未清空: %#v", saved.ImageSources)
	}

	b, err := os.ReadFile(service.path)
	if err != nil {
		t.Fatalf("读取保存后的配置失败: %v", err)
	}
	var disk Config
	if err := json.Unmarshal(b, &disk); err != nil {
		t.Fatalf("磁盘配置不是有效 JSON: %v", err)
	}
	if !imageSourcesEqual(disk.ImageSources, saved.ImageSources) {
		t.Fatalf("磁盘与内存来源不一致: %#v vs %#v", disk.ImageSources, saved.ImageSources)
	}
}

func TestConfigServiceLoadsDropsInvalidImageSource(t *testing.T) {
	root := t.TempDir()
	t.Setenv("HOME", root)
	path := configPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatalf("创建配置目录失败: %v", err)
	}
	data := `{"imageSources":[{"id":"local","name":"本机","kind":"local"},{"id":"registry:bad","name":"坏仓库","kind":"registry","registryURL":"not a url"}]}`
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatalf("写入含无效来源的测试配置失败: %v", err)
	}

	service := NewConfigService()
	cfg := service.Get()
	if len(cfg.ImageSources) != 1 || cfg.ImageSources[0].ID != localImageSourceID {
		t.Fatalf("加载应静默丢弃无效来源并保留本地来源: %#v", cfg.ImageSources)
	}
}

func TestConfigServicePersistsTextGeneratorSources(t *testing.T) {
	root := t.TempDir()
	service := &ConfigService{path: filepath.Join(root, "config.json"), cfg: normalizeConfig(defaultConfig())}
	cfg := service.Get()
	cfg.TextGeneratorSources = []TextGeneratorSource{{
		ID: "words", Name: "常用词", Content: "alpha\nbeta", Mode: "line",
	}}
	if err := service.Save(cfg); err != nil {
		t.Fatalf("保存文本生成源失败: %v", err)
	}
	saved := service.Get()
	if !reflect.DeepEqual(saved.TextGeneratorSources, cfg.TextGeneratorSources) {
		t.Fatalf("文本生成源保存后不一致: got %#v want %#v", saved.TextGeneratorSources, cfg.TextGeneratorSources)
	}
}

func TestSaveKeepsPortForwardSourcesFromMemory(t *testing.T) {
	profile := SSHProfile{ID: "profile", Name: "Host", Origin: "manual", Host: "host", Port: 22, Username: "user", Password: "secret"}
	initial := defaultConfig()
	initial.SSHProfiles = []SSHProfile{profile}
	initial.PortSources = []PortSource{
		{ID: "local", Name: "本机", Kind: "local"},
		{ID: "usage", Name: "Host", Kind: "ssh", SSHProfileID: "profile"},
	}
	initial.PortForwardSources = []PortSource{
		{ID: "local", Name: "本机", Kind: "local"},
		{ID: "fwd", Name: "Host", Kind: "ssh", SSHProfileID: "profile"},
	}
	initial.PortForwards = []PortForwardConfig{{
		ID: "forward", SourceID: "gone", Direction: "local", ListenHost: "127.0.0.1", ListenPort: 8080, TargetHost: "127.0.0.1", TargetPort: 80,
	}}
	service := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(initial)}

	snapshot := defaultConfig()
	snapshot.Language = "en-US"
	snapshot.PortSources = nil
	snapshot.PortForwardSources = nil
	snapshot.PortForwards = nil
	if err := service.Save(snapshot); err != nil {
		t.Fatalf("保存设置页快照失败: %v", err)
	}
	got := service.Get()
	if got.Language != "en-US" {
		t.Fatalf("设置页修改的语言未保存: %q", got.Language)
	}
	if len(got.PortForwardSources) != 2 || got.PortForwardSources[1].ID != "fwd" {
		t.Fatalf("设置页保存不应冲掉转发来源: %#v", got.PortForwardSources)
	}
	if len(got.PortSources) != 2 || got.PortSources[1].ID != "usage" {
		t.Fatalf("设置页保存不应冲掉占用来源: %#v", got.PortSources)
	}
	if len(got.PortForwards) != 1 || got.PortForwards[0].SourceID != "gone" {
		t.Fatalf("设置页保存不应冲掉悬空转发: %#v", got.PortForwards)
	}
}

func TestNormalizeRegistryTransport(t *testing.T) {
	seen := func() map[string]bool { return map[string]bool{} }
	plaintext, err := normalizeImageSource(ImageSource{
		ID: "registry:repo-a", Kind: "registry", Name: "仓库",
		RegistryURL: "HTTP://Registry.Example:5000/", RegistryTransport: "plaintext",
		RegistryCAPath: "/tmp/ca.pem", RegistryCAPEM: "ignored",
	}, seen(), nil, nil)
	if err != nil {
		t.Fatalf("明文来源应保存成功: %v", err)
	}
	if plaintext.RegistryURL != "http://registry.example:5000" || plaintext.RegistryTransport != "plaintext" || plaintext.RegistryCAPath != "" || plaintext.RegistryCAPEM != "" {
		t.Fatalf("明文来源规范化结果为 %#v", plaintext)
	}

	tlsSource, err := normalizeImageSource(ImageSource{
		ID: "registry:repo-b", Kind: "registry", RegistryURL: "HTTPS://Registry.Example/",
		RegistryCAPath: "/tmp/ca.pem", RegistryCAPEM: "-----BEGIN CERTIFICATE-----\n",
	}, seen(), nil, nil)
	if err != nil {
		t.Fatalf("标准 TLS 来源应保存成功: %v", err)
	}
	if tlsSource.RegistryURL != "https://registry.example" || tlsSource.RegistryTransport != "tls" || tlsSource.RegistryCAPath != "" || tlsSource.RegistryCAPEM != "" {
		t.Fatalf("标准 TLS 不应保留 CA 字段: %#v", tlsSource)
	}

	custom, err := normalizeImageSource(ImageSource{
		ID: "registry:repo-c", Kind: "registry", RegistryURL: "https://registry.example",
		RegistryTransport: "tlsCustomCA", RegistryCAPath: "/tmp/ca.pem", RegistryCAPEM: "pem",
	}, seen(), nil, nil)
	if err != nil || custom.RegistryCAPath != "/tmp/ca.pem" || custom.RegistryCAPEM != "pem" {
		t.Fatalf("自定义 CA 应同时保留路径和 PEM: %#v，错误 %v", custom, err)
	}

	sshSource, err := normalizeImageSource(ImageSource{
		ID: "ssh:box-a", Kind: "ssh", Name: "构建机", SSHHost: "box-a",
		RegistryTransport: "tlsCustomCA", RegistryCAPath: "/tmp/ca.pem", RegistryCAPEM: "pem",
	}, seen(), nil, nil)
	if err != nil || sshSource.RegistryTransport != "" || sshSource.RegistryCAPath != "" || sshSource.RegistryCAPEM != "" {
		t.Fatalf("SSH 来源应清空 registry 传输字段: %#v，错误 %v", sshSource, err)
	}

	cases := []struct {
		name   string
		source ImageSource
		key    string
	}{
		{name: "模式非法", source: ImageSource{ID: "registry:repo-a", Kind: "registry", RegistryURL: "https://registry.example", RegistryTransport: "skip"}, key: "errors.config.registryTransportInvalid"},
		{name: "明文配 https", source: ImageSource{ID: "registry:repo-a", Kind: "registry", RegistryURL: "https://registry.example", RegistryTransport: "plaintext"}, key: "errors.config.registryURLSchemeMismatch"},
		{name: "跳过校验配 http", source: ImageSource{ID: "registry:repo-a", Kind: "registry", RegistryURL: "http://registry.example", RegistryTransport: "tlsSkipVerify"}, key: "errors.config.registryURLSchemeMismatch"},
		{name: "自定义 CA 都空", source: ImageSource{ID: "registry:repo-a", Kind: "registry", RegistryURL: "https://registry.example", RegistryTransport: "tlsCustomCA"}, key: "errors.config.registryCustomCARequired"},
		{name: "CA 路径以横线开头", source: ImageSource{ID: "registry:repo-a", Kind: "registry", RegistryURL: "https://registry.example", RegistryTransport: "tlsCustomCA", RegistryCAPath: "-ca.pem"}, key: "errors.config.registryCAPathInvalid"},
		{name: "PEM 含空字节", source: ImageSource{ID: "registry:repo-a", Kind: "registry", RegistryURL: "https://registry.example", RegistryTransport: "tlsCustomCA", RegistryCAPEM: "a\x00b"}, key: "errors.config.registryCAPEMInvalid"},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			_, err := normalizeImageSource(test.source, seen(), nil, nil)
			if localizedErrorKey(err) != test.key {
				t.Fatalf("错误 key 为 %q，期望 %s，错误 %v", localizedErrorKey(err), test.key, err)
			}
		})
	}
}
