package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"tinkerkit/internal/image"
)

func TestParseSSHConfigHosts(t *testing.T) {
	config := `# comments are ignored
Host build staging # inline comment
    HostName example.com
Host *.example.com
Host *
Host !excluded
Host build
Host=release
Host release? backup[ab]
`
	got := parseSSHConfigHosts(strings.NewReader(config))
	want := []SSHConfigHost{{Alias: "build"}, {Alias: "staging"}, {Alias: "release"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("SSH Host 解析结果为 %#v，期望 %#v", got, want)
	}
}

func writeSSHConfigTestFile(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatalf("创建 SSH 测试目录失败: %v", err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("写入 SSH 测试配置失败: %v", err)
	}
}

func TestGetSSHConfigHostsIncludesNestedGlobRelativeAndTokens(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	sshDir := filepath.Join(home, ".ssh")
	writeSSHConfigTestFile(t, filepath.Join(sshDir, "config"), `# main
Host direct
Include %h.conf
Include relative/first.conf
Include %d/.ssh/home.conf
Include ~/.ssh/home.conf
Include glob/*.conf
Host *.wildcard !excluded
`)
	writeSSHConfigTestFile(t, filepath.Join(sshDir, "direct.conf"), "Host from-direct\n")
	writeSSHConfigTestFile(t, filepath.Join(sshDir, "relative", "first.conf"), `Host first
Include nested/second.conf
Include nested/*.conf
`)
	writeSSHConfigTestFile(t, filepath.Join(sshDir, "relative", "nested", "second.conf"), `Host second
Include ../first.conf
`)
	writeSSHConfigTestFile(t, filepath.Join(sshDir, "home.conf"), "Host home\n")
	writeSSHConfigTestFile(t, filepath.Join(sshDir, "glob", "a.conf"), "Host glob-a\n")
	writeSSHConfigTestFile(t, filepath.Join(sshDir, "glob", "b.conf"), "Host glob-b\n")

	service := &ImageService{}
	got, err := service.GetSSHConfigHosts()
	if err != nil {
		t.Fatalf("解析带 Include 的 SSH 配置失败: %v", err)
	}
	want := []SSHConfigHost{
		{Alias: "direct"},
		{Alias: "from-direct"},
		{Alias: "first"},
		{Alias: "second"},
		{Alias: "home"},
		{Alias: "glob-a"},
		{Alias: "glob-b"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Include 解析结果为 %#v，期望 %#v", got, want)
	}
}

func TestGetSSHConfigHostsReturnsErrorsForMissingOrUnreadableMainConfig(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	service := &ImageService{}
	if hosts, err := service.GetSSHConfigHosts(); err == nil || len(hosts) != 0 {
		t.Fatalf("主配置缺失时应返回错误和空结果，结果 %#v，错误 %v", hosts, err)
	}
	configPath := filepath.Join(home, ".ssh", "config")
	if err := os.MkdirAll(configPath, 0o700); err != nil {
		t.Fatalf("创建不可读配置测试路径失败: %v", err)
	}
	if hosts, err := service.GetSSHConfigHosts(); err == nil || len(hosts) != 0 {
		t.Fatalf("主配置读取失败时应返回错误和空结果，结果 %#v，错误 %v", hosts, err)
	}
}

func TestGetSSHConfigHostsAllowsConfigWithoutConcreteAliases(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	writeSSHConfigTestFile(t, filepath.Join(home, ".ssh", "config"), "Host * !excluded\n")
	got, err := (&ImageService{}).GetSSHConfigHosts()
	if err != nil {
		t.Fatalf("没有可导入别名的配置不应报错: %v", err)
	}
	if got == nil || len(got) != 0 {
		t.Fatalf("没有可导入别名时应返回空数组，得到 %#v", got)
	}
}

func TestNormalizeConfigImageSourcesAndSidebar(t *testing.T) {
	cfg := Config{
		SidebarTools: []SidebarToolConfig{{ID: "json", Enabled: false}, {ID: "time", Enabled: true}, {ID: "unknown", Enabled: true}},
		ImageSources: []ImageSource{
			{ID: "remote", Name: "远端", Kind: "ssh", SSHHost: "dev-box"},
			{ID: "remote", Name: "重复", Kind: "ssh", SSHHost: "other"},
			{ID: "bad", Name: "坏地址", Kind: "ssh", SSHHost: "bad host"},
			{ID: "bad-prefix", Name: "非法前缀", Kind: "ssh", SSHHost: "-dev-box"},
			{ID: "local-other", Name: "其他本地", Kind: "local", SSHHost: "ignored"},
			{ID: "not-local", Name: "本地", Kind: "local"},
		},
	}
	got := normalizeConfig(cfg)
	if len(got.ImageSources) != 2 || got.ImageSources[0].ID != localImageSourceID || got.ImageSources[1].ID != "remote" {
		t.Fatalf("镜像来源规范化结果为 %#v", got.ImageSources)
	}
	local := got.ImageSources[0]
	if local.ID != "local" || local.Kind != "local" || local.SSHHost != "" || local.Name != "本机" {
		t.Fatalf("本地来源未规范化为唯一标准来源: %#v", local)
	}
	if len(got.SidebarTools) != len(defaultSidebarToolIDs) {
		t.Fatalf("侧栏工具列表应补齐默认工具: %#v", got.SidebarTools)
	}
	if got.SidebarTools[0].ID != "json" || got.SidebarTools[0].Enabled {
		t.Fatalf("用户关闭的工具应保持停用: %#v", got.SidebarTools[0])
	}
	for _, tool := range got.SidebarTools {
		if tool.ID == "time" {
			t.Fatal("未知工具 id time 应被丢弃")
		}
	}
}

func TestNormalizeImageSourceDockerCommand(t *testing.T) {
	seen := map[string]bool{}
	normalized, err := normalizeImageSource(ImageSource{ID: "ssh:1", Kind: "ssh", SSHProfileID: "p", DockerCommand: "  /usr/bin/sudo -n /usr/bin/docker  "}, seen, nil, map[string]string{"p": "prod"})
	if err != nil || normalized.DockerCommand != "/usr/bin/sudo -n /usr/bin/docker" {
		t.Fatalf("SSH Docker 命令规范化失败: %#v, %v", normalized, err)
	}
	if _, err := normalizeImageSource(ImageSource{ID: "ssh:2", Kind: "ssh", SSHProfileID: "p", DockerCommand: "docker;rm"}, map[string]bool{}, nil, nil); err == nil {
		t.Fatal("应拒绝含 shell 元字符的 Docker 命令")
	}
	registry, err := normalizeImageSource(ImageSource{ID: "registry:1", Kind: "registry", RegistryURL: "https://registry.example", DockerCommand: "docker"}, map[string]bool{}, nil, nil)
	if err != nil || registry.DockerCommand != "" {
		t.Fatalf("非 SSH 来源不应保留 Docker 命令: %#v, %v", registry, err)
	}
}

func TestNormalizeImageSourceClearsDockerCommandOutsideSSH(t *testing.T) {
	local, err := normalizeImageSource(ImageSource{ID: "local", Kind: "local", DockerCommand: "docker"}, map[string]bool{}, nil, nil)
	if err != nil || local.DockerCommand != "" {
		t.Fatalf("本机来源不应保留 Docker 命令: %#v, %v", local, err)
	}
	registry, err := normalizeImageSource(ImageSource{ID: "registry:1", Kind: "registry", RegistryURL: "https://registry.example", DockerCommand: "docker"}, map[string]bool{}, nil, nil)
	if err != nil || registry.DockerCommand != "" {
		t.Fatalf("Registry 来源不应保留 Docker 命令: %#v, %v", registry, err)
	}
}

func TestNormalizeImageSourceSudoPassword(t *testing.T) {
	for _, source := range []ImageSource{
		{ID: "ssh:1", Kind: "ssh", SSHProfileID: "p", SudoPassword: "dummy\npassword"},
		{ID: "ssh:2", Kind: "ssh", SSHProfileID: "p", SudoPassword: "dummy\x00password"},
		{ID: "ssh:3", Kind: "ssh", SSHProfileID: "p", DockerCommand: "sudo -n docker", SudoPassword: "dummy password"},
	} {
		if _, err := normalizeImageSource(source, map[string]bool{}, nil, nil); err == nil {
			t.Fatalf("应拒绝非法 sudo 密码配置: %#v", source)
		}
	}
	got, err := normalizeImageSource(ImageSource{ID: "ssh:ok", Kind: "ssh", SSHProfileID: "p", SudoPassword: " dummy password "}, map[string]bool{}, nil, nil)
	if err != nil || got.SudoPassword != " dummy password " {
		t.Fatalf("有效 sudo 密码不应被裁剪: %#v, %v", got, err)
	}
	for _, kind := range []string{"local", "registry"} {
		source := ImageSource{ID: kind, Kind: kind, RegistryURL: "https://registry.example", SudoPassword: "dummy password"}
		got, err := normalizeImageSource(source, map[string]bool{}, nil, nil)
		if err != nil || got.SudoPassword != "" {
			t.Fatalf("非 SSH 来源 %s 不应保留 sudo 密码: %#v, %v", kind, got, err)
		}
	}
}

func TestImageSourceRejectsDockerCommandSudoConflictBeforeSSH(t *testing.T) {
	cfg := defaultConfig()
	cfg.SSHProfiles = []SSHProfile{{ID: "p", Name: "Test", Origin: "manual", Host: "box", Port: 22, Username: "dev"}}
	config := &ConfigService{cfg: normalizeConfig(cfg), path: filepath.Join(t.TempDir(), "config.json")}
	service := NewImageService(config)
	defer service.shutdown()
	for _, prefix := range []string{"sudo -n /usr/bin/docker", "/usr/bin/sudo -n /usr/bin/docker", "env /usr/bin/sudo docker"} {
		source := ImageSource{ID: "ssh:draft", Kind: "ssh", SSHProfileID: "p", DockerCommand: prefix, SudoPassword: "dummy password"}
		const conflictKey = "errors.config.dockerCommandSudoConflict"
		if err := config.SaveImageSources("", []ImageSource{source}); err == nil || !strings.Contains(err.Error(), conflictKey) {
			t.Fatalf("保存前应拒绝 %q 和 sudo 密码同时存在: %v", prefix, err)
		}
		if err := service.TestImageSourceConnection(source); localizedErrorKey(err) != conflictKey {
			t.Fatalf("测试连接前应拒绝 %q 和 sudo 密码同时存在: %v", prefix, err)
		}
	}
	if _, err := os.Stat(config.path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("校验失败时不应写入配置文件: %v", err)
	}
}

func TestImageServiceFacadeDefaults(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(defaultConfig())}
	service := NewImageService(config)
	defer service.shutdown()
	if service.ServiceName() != "ImageService" {
		t.Fatalf("ServiceName = %q", service.ServiceName())
	}
	if service.ImageBatchLimit() != 100 {
		t.Fatalf("ImageBatchLimit = %d", service.ImageBatchLimit())
	}
	if got := service.GetImageTasks(); len(got.Tasks) != 0 {
		t.Fatalf("初始任务列表应为空: %#v", got)
	}
}

func TestRelaySSHSessionReleasesBlockedStdin(t *testing.T) {
	for _, mode := range []string{"cancel", "load-failure"} {
		t.Run(mode, func(t *testing.T) {
			ready, remoteDone := make(chan struct{}), make(chan struct{})
			server := startTestSSHServerWithOptions(t, "fixture", "fixture", nil, "", func(channel ssh.Channel, _ string) {
				defer close(remoteDone)
				close(ready)
				if mode == "load-failure" {
					_, _ = fmt.Fprintln(channel.Stderr(), "target load denied")
					_, _ = channel.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{1}))
					return
				}
				_, _ = io.Copy(io.Discard, channel)
			})
			client, err := ssh.Dial("tcp", server.address, testSSHClientConfig("fixture", "fixture"))
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			reader, writer := io.Pipe()
			defer writer.Close()
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			stderr := &bytes.Buffer{}
			done := make(chan error, 1)
			go func() {
				stdin := image.DockerStdin(image.ImageSource{Kind: "ssh", SudoPassword: "fixture"}, reader)
				done <- runSSHCommandWritersLine(ctx, client, "fixture", "image load", stdin, io.Discard, stderr)
			}()
			select {
			case <-ready:
			case <-time.After(5 * time.Second):
				t.Fatal("回环 SSH 会话未开始")
			}
			if mode == "cancel" {
				cancel()
			}
			select {
			case err := <-done:
				if mode == "cancel" && !errors.Is(err, context.Canceled) {
					t.Fatalf("SSH 取消未传播: %v", err)
				}
				if mode == "load-failure" && (err == nil || !strings.Contains(stderr.String(), "target load denied")) {
					t.Fatalf("目标错误未保留: %v, %s", err, stderr)
				}
			case <-time.After(5 * time.Second):
				cancel()
				_ = reader.Close()
				t.Fatal("SSH 退出后阻塞的 stdin 未被解锁")
			}
			select {
			case <-remoteDone:
			case <-time.After(5 * time.Second):
				t.Fatal("远端会话仍未关闭")
			}
			_ = client.Close()
			awaitTestSSHServerIdle(t, server, "中转结束")
		})
	}
}
