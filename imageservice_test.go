package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/go-containerregistry/pkg/name"
	"github.com/google/go-containerregistry/pkg/v1/remote"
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

// localizedMessageKey 从模型字段保存的多语言错误串中取出 key，供断言使用。
func localizedMessageKey(t *testing.T, message string) string {
	t.Helper()
	var payload struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal([]byte(message), &payload); err != nil || payload.Key == "" {
		t.Fatalf("错误消息不是多语言错误: %q", message)
	}
	return payload.Key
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

func TestNormalizeImageSourcesAndRegistryCredentials(t *testing.T) {
	cfg := Config{DockerCLIPath: "/custom/docker", ImageSources: []ImageSource{
		{ID: "remote", Name: "远端", Kind: "ssh", SSHHost: "host.example", SSHUsername: "dev", SSHPassword: "secret"},
		{ID: "registry", Name: "仓库", Kind: "registry", RegistryURL: "HTTPS://Registry.Example/", RegistryUsername: "user", RegistryPassword: "secret"},
		{ID: "unsafe", Kind: "registry", RegistryURL: "http://registry.example"},
	}}
	got := normalizeConfig(cfg)
	if got.DockerCLIPath != "/custom/docker" || len(got.ImageSources) != 3 {
		t.Fatalf("来源迁移结果为 %#v", got)
	}
	if got.ImageSources[0].ID != "local" {
		t.Fatalf("本机来源未固定在首位: %#v", got.ImageSources)
	}
	if got.ImageSources[1].SSHPort != 22 || got.ImageSources[2].RegistryURL != "https://registry.example" {
		t.Fatalf("来源默认值或 HTTPS 规范化错误: %#v", got.ImageSources)
	}
	if _, _, err := (&ImageService{config: &ConfigService{cfg: got}}).source("remote"); err != nil {
		t.Fatalf("SSH 来源不应被拒绝: %v", err)
	}
	_, cli, err := (&ImageService{config: &ConfigService{cfg: got}}).source("remote")
	if err != nil || cli != "docker" {
		t.Fatalf("SSH 来源 CLI 为 %q，错误 %v", cli, err)
	}
}

func TestGetDockerStatusReportsDaemonServerVersion(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{
		{ID: localImageSourceID, Kind: "local"},
		{ID: "remote", Name: "远端", Kind: "ssh", SSHHost: "dev-box"},
	}})}
	var commandName string
	var commandArgs []string
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, name string, args ...string) ([]byte, error) {
			commandName = name
			commandArgs = append([]string(nil), args...)
			if name == "ssh" {
				return []byte("x86_64\n27.0.0\n"), nil
			}
			return []byte("27.0.0\n"), nil
		},
	}
	daemonArgs := []string{"info", "--format", "{{.ServerVersion}}"}
	status := service.GetDockerStatus("local")
	if !status.Available || status.Version != "27.0.0" {
		t.Fatalf("Docker CLI 状态为 %#v", status)
	}
	if commandName != "docker" || !reflect.DeepEqual(commandArgs, daemonArgs) {
		t.Fatalf("Docker 状态命令为 %q %#v，期望 docker info", commandName, commandArgs)
	}
	status = service.GetDockerStatus("remote")
	if !status.Available || status.Version != "27.0.0" || status.Architecture != "amd64" || status.LocalArchitecture == "" || commandName != "ssh" || !reflect.DeepEqual(commandArgs, []string{"-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "--", "dev-box", shellQuote("sh") + " " + shellQuote("-c") + " " + shellQuote("uname -m && exec "+shellJoin(append([]string{"docker"}, daemonArgs...)))}) {
		t.Fatalf("远程 Docker 状态命令为 %#v %#v，状态为 %#v", commandName, commandArgs, status)
	}
}

func TestImageSourceConnectionTestsDraftWithoutPersistence(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(defaultConfig())}
	service := NewImageService(config)
	defer service.shutdown()
	wantConnect := shellQuote("sh") + " " + shellQuote("-c") + " " + shellQuote("uname -m && PATH='/usr/bin' exec 'docker' '--version'")
	wantDaemon := shellQuote("sh") + " " + shellQuote("-c") + " " + shellQuote("uname -m && PATH='/usr/bin' exec "+shellJoin(append([]string{"docker"}, imageDaemonProbeArgs...)))
	var commands []string
	service.runner = withRemoteEnvProbe(func(_ context.Context, name string, args ...string) ([]byte, error) {
		if name != "ssh" || len(args) != 7 {
			t.Fatalf("SSH 连接测试命令为 %q %#v", name, args)
		}
		commands = append(commands, args[6])
		if args[6] == wantDaemon {
			return []byte("aarch64\n27.0.0\n"), nil
		}
		return []byte("aarch64\nDocker version 27.0.0\n"), nil
	})

	if err := service.TestImageSourceConnection(ImageSource{ID: "ssh:connection-test", Kind: "ssh", SSHHost: "dev-box"}); err != nil {
		t.Fatalf("SSH 草稿连接测试失败: %v", err)
	}
	if !reflect.DeepEqual(commands, []string{wantConnect, wantDaemon}) {
		t.Fatalf("SSH 连接测试应依次执行连接与 daemon 探测: %#v", commands)
	}
	if got := config.Get().ImageSources; len(got) != 1 || got[0].ID != localImageSourceID {
		t.Fatalf("连接测试不应写入配置: %#v", got)
	}
	if err := service.TestImageSourceConnection(ImageSource{ID: "ssh:connection-test", Kind: "ssh"}); err == nil {
		t.Fatal("非法 SSH 草稿应在连接测试前被拒绝")
	}
}

func TestBuildImageCommandLocalAndSSH(t *testing.T) {
	localName, localArgs, err := buildImageCommand(ImageSource{ID: "local", Kind: "local"}, "/opt/My Docker/docker", "image", "ls", "--format", "{{json .}}")
	if err != nil {
		t.Fatalf("构造本地命令失败: %v", err)
	}
	if localName != "/opt/My Docker/docker" || !reflect.DeepEqual(localArgs, []string{"image", "ls", "--format", "{{json .}}"}) {
		t.Fatalf("本地命令为 %q %#v", localName, localArgs)
	}

	remoteName, remoteArgs, err := buildImageCommand(ImageSource{ID: "remote", Kind: "ssh", SSHHost: "dev-box"}, "/opt/My Docker/docker", "image", "inspect", "a'b")
	if err != nil {
		t.Fatalf("构造远程命令失败: %v", err)
	}
	if remoteName != "ssh" || !reflect.DeepEqual(remoteArgs, []string{"-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "--", "dev-box", "'/opt/My Docker/docker' 'image' 'inspect' 'a'\"'\"'b'"}) {
		t.Fatalf("远程命令为 %q %#v", remoteName, remoteArgs)
	}
}

func TestTagDockerImagesRunsTagAndRenameInOrder(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	var calls [][]string
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, name string, args ...string) ([]byte, error) {
			calls = append(calls, append([]string{name}, args...))
			return nil, nil
		},
	}
	result := service.TagDockerImages("local", []DockerImageReferenceChange{{Source: "repo:old", Target: "repo:new"}}, true)
	if !reflect.DeepEqual(result.Succeeded, []string{"repo:new"}) || len(result.Failed) != 0 {
		t.Fatalf("重命名结果为 %#v", result)
	}
	want := [][]string{
		{"docker", "image", "tag", "repo:old", "repo:new"},
		{"docker", "image", "rm", "repo:old"},
	}
	if !reflect.DeepEqual(calls, want) {
		t.Fatalf("重命名命令顺序为 %#v，期望 %#v", calls, want)
	}
}

func TestTagDockerImagesUsesSSHCommandArguments(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "remote", Kind: "ssh", SSHHost: "dev-box"}}})}
	var commandName string
	var commandArgs []string
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, name string, args ...string) ([]byte, error) {
			commandName = name
			commandArgs = append([]string(nil), args...)
			return nil, nil
		},
	}
	result := service.TagDockerImages("remote", []DockerImageReferenceChange{{Source: "repo:old", Target: "repo:new"}}, false)
	if !reflect.DeepEqual(result.Succeeded, []string{"repo:new"}) {
		t.Fatalf("SSH Tag 结果为 %#v", result)
	}
	if commandName != "ssh" || !reflect.DeepEqual(commandArgs, []string{"-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "--", "dev-box", "'docker' 'image' 'tag' 'repo:old' 'repo:new'"}) {
		t.Fatalf("SSH Tag 命令为 %q %#v", commandName, commandArgs)
	}
}

func TestTagDockerImagesCopyKeepsSourceTag(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	calls := 0
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, _ string, args ...string) ([]byte, error) {
			calls++
			if !reflect.DeepEqual(args, []string{"image", "tag", "repo:old", "repo:new"}) {
				t.Fatalf("复制 Tag 命令为 %#v", args)
			}
			return nil, nil
		},
	}
	result := service.TagDockerImages("local", []DockerImageReferenceChange{{Source: "repo:old", Target: "repo:new"}}, false)
	if calls != 1 || !reflect.DeepEqual(result.Succeeded, []string{"repo:new"}) || len(result.Failed) != 0 {
		t.Fatalf("复制 Tag 结果为调用 %d、结果 %#v", calls, result)
	}
}

func TestTagDockerImagesReportsOldTagDeleteFailure(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, _ string, args ...string) ([]byte, error) {
			if len(args) == 3 && args[1] == "rm" {
				return nil, errors.New("remove failed")
			}
			return nil, nil
		},
	}
	result := service.TagDockerImages("local", []DockerImageReferenceChange{{Source: "repo:old", Target: "repo:new"}}, true)
	if len(result.Succeeded) != 0 || len(result.Failed) != 1 || localizedMessageKey(t, result.Failed[0].Error) != "errors.image.oldTagDeleteFailed" {
		t.Fatalf("旧 Tag 删除失败结果为 %#v", result)
	}
}

func TestPushDockerImagesTagsTargetBeforePush(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	var calls [][]string
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, name string, args ...string) ([]byte, error) {
			calls = append(calls, append([]string{name}, args...))
			return nil, nil
		},
	}
	result := service.PushDockerImages("local", []DockerImageReferenceChange{{Source: "repo:old", Target: "registry.example/team/repo:release"}})
	if !reflect.DeepEqual(result.Succeeded, []string{"registry.example/team/repo:release"}) || len(result.Failed) != 0 {
		t.Fatalf("目标推送结果为 %#v", result)
	}
	want := [][]string{
		{"docker", "image", "tag", "repo:old", "registry.example/team/repo:release"},
		{"docker", "image", "push", "registry.example/team/repo:release"},
	}
	if !reflect.DeepEqual(calls, want) {
		t.Fatalf("目标推送命令为 %#v，期望 %#v", calls, want)
	}
}

func TestPushDockerImagesBatchDeduplicatesAndReturnsPartialResults(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	var calls [][]string
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, name string, args ...string) ([]byte, error) {
			calls = append(calls, append([]string{name}, args...))
			if len(args) == 3 && args[0] == "image" && args[1] == "push" && args[2] == "bad:latest" {
				return nil, errors.New("push failed")
			}
			return nil, nil
		},
	}
	result := service.PushDockerImages("local", []DockerImageReferenceChange{
		{Source: "good:latest", Target: "good:latest"},
		{Source: "good:latest", Target: "good:latest"},
		{Source: "bad:latest", Target: "bad:latest"},
	})
	if !reflect.DeepEqual(result.Succeeded, []string{"good:latest"}) || len(result.Failed) != 1 || result.Failed[0].Image != "bad:latest" {
		t.Fatalf("批量推送部分结果为 %#v", result)
	}
	if len(calls) != 2 {
		t.Fatalf("重复镜像未去重，命令数为 %d", len(calls))
	}
}

func TestImageMutationRejectsRegistryPushAndInvalidReferences(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "registry", Kind: "registry", RegistryURL: "https://registry.example"}}})}
	service := &ImageService{config: config}
	result := service.PushDockerImages("registry", []DockerImageReferenceChange{{Source: "repo:old", Target: "repo:new"}})
	if len(result.Failed) != 1 || localizedMessageKey(t, result.Failed[0].Error) != "errors.image.registryMutationUnsupported" {
		t.Fatalf("Registry 来源未拒绝 Docker CLI 推送: %#v", result)
	}
	config = &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	service = &ImageService{config: config, runner: func(_ context.Context, _ string, _ ...string) ([]byte, error) {
		t.Fatal("无效引用不应执行 Docker 命令")
		return nil, nil
	}}
	result = service.TagDockerImages("local", []DockerImageReferenceChange{{Source: "<none>:<none>", Target: "repo:new"}}, false)
	if len(result.Failed) != 1 || localizedMessageKey(t, result.Failed[0].Error) != "errors.image.referenceInvalid" {
		t.Fatalf("无效镜像引用未拒绝: %#v", result)
	}
}

func TestImageMutationLimitsBatchOperations(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	calls := 0
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, _ string, _ ...string) ([]byte, error) {
			calls++
			return nil, nil
		},
	}
	changes := make([]DockerImageReferenceChange, 0, maxDockerImageBatchSize+1)
	for i := 0; i < maxDockerImageBatchSize+1; i++ {
		changes = append(changes, DockerImageReferenceChange{Source: fmt.Sprintf("repo:%d", i), Target: fmt.Sprintf("repo:new-%d", i)})
	}
	result := service.TagDockerImages("local", changes, false)
	if calls != maxDockerImageBatchSize || len(result.Succeeded) != maxDockerImageBatchSize || len(result.Failed) != 1 {
		t.Fatalf("批量限制结果为调用 %d、成功 %d、失败 %d", calls, len(result.Succeeded), len(result.Failed))
	}
}

func registryTagTestManifest() ([]byte, string) {
	configBlob := []byte(`{"architecture":"amd64","os":"linux","config":{}}`)
	configHash := sha256.Sum256(configBlob)
	configDigest := "sha256:" + hex.EncodeToString(configHash[:])
	layerDigest := "sha256:" + strings.Repeat("d", 64)
	manifest := []byte(fmt.Sprintf(`{"schemaVersion":2,"mediaType":"application/vnd.oci.image.manifest.v1+json","config":{"mediaType":"application/vnd.oci.image.config.v1+json","digest":%q,"size":%d},"layers":[{"mediaType":"application/vnd.oci.image.layer.v1.tar+gzip","digest":%q,"size":1}]}`, configDigest, len(configBlob), layerDigest))
	hash := sha256.Sum256(manifest)
	return manifest, "sha256:" + hex.EncodeToString(hash[:])
}

func TestTagRegistryImagesCopiesTagWithinRepository(t *testing.T) {
	manifest, digest := registryTagTestManifest()
	var puts []string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /v2/":
			w.WriteHeader(http.StatusOK)
		case "GET /v2/repo/manifests/old":
			w.Header().Set("Docker-Content-Digest", digest)
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			_, _ = w.Write(manifest)
		case "PUT /v2/repo/manifests/new":
			puts = append(puts, r.URL.Path)
			w.Header().Set("Docker-Content-Digest", digest)
			w.WriteHeader(http.StatusCreated)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	defer server.Client().CloseIdleConnections()
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "reg", Kind: "registry", RegistryURL: server.URL}}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	service.registryTransport = server.Client().Transport
	defer service.shutdown()
	result := service.TagDockerImages("reg", []DockerImageReferenceChange{{Source: "repo:old", Target: "repo:new"}}, false)
	if !reflect.DeepEqual(result.Succeeded, []string{"repo:new"}) || len(result.Failed) != 0 {
		t.Fatalf("Registry 复制 Tag 结果为 %#v", result)
	}
	if !reflect.DeepEqual(puts, []string{"/v2/repo/manifests/new"}) {
		t.Fatalf("Registry 复制 Tag 请求为 %#v", puts)
	}
}

func TestTagRegistryImagesRejectsCrossRepository(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "reg", Kind: "registry", RegistryURL: "https://registry.example"}}})}
	service := &ImageService{config: config}
	result := service.TagDockerImages("reg", []DockerImageReferenceChange{{Source: "team/app:old", Target: "other/app:new"}}, false)
	if len(result.Failed) != 1 || localizedMessageKey(t, result.Failed[0].Error) != "errors.image.registryCrossRepositoryUnsupported" {
		t.Fatalf("Registry 跨仓库换 Tag 未拒绝: %#v", result)
	}
}

func TestTagRegistryImagesRenameRepushesSurvivors(t *testing.T) {
	manifest, digest := registryTagTestManifest()
	var puts []string
	var deleted []string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /v2/":
			w.WriteHeader(http.StatusOK)
		case "GET /v2/repo/tags/list":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "repo", "tags": []string{"old", "keep", "other"}})
		case "HEAD /v2/repo/manifests/old", "HEAD /v2/repo/manifests/keep":
			w.Header().Set("Docker-Content-Digest", digest)
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			w.Header().Set("Content-Length", strconv.Itoa(len(manifest)))
		case "HEAD /v2/repo/manifests/other":
			w.Header().Set("Docker-Content-Digest", "sha256:"+strings.Repeat("e", 64))
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			w.Header().Set("Content-Length", strconv.Itoa(len(manifest)))
		case "GET /v2/repo/manifests/old":
			w.Header().Set("Docker-Content-Digest", digest)
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			_, _ = w.Write(manifest)
		case "PUT /v2/repo/manifests/new", "PUT /v2/repo/manifests/keep":
			puts = append(puts, r.URL.Path)
			w.Header().Set("Docker-Content-Digest", digest)
			w.WriteHeader(http.StatusCreated)
		case "DELETE /v2/repo/manifests/" + digest:
			deleted = append(deleted, r.URL.Path)
			w.WriteHeader(http.StatusAccepted)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	defer server.Client().CloseIdleConnections()
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "reg", Kind: "registry", RegistryURL: server.URL}}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	service.registryTransport = server.Client().Transport
	defer service.shutdown()
	result := service.TagDockerImages("reg", []DockerImageReferenceChange{{Source: "repo:old", Target: "repo:new"}}, true)
	if !reflect.DeepEqual(result.Succeeded, []string{"repo:new"}) || len(result.Failed) != 0 {
		t.Fatalf("Registry 重命名结果为 %#v", result)
	}
	wantPuts := []string{"/v2/repo/manifests/new", "/v2/repo/manifests/keep"}
	if !reflect.DeepEqual(puts, wantPuts) {
		t.Fatalf("Registry 重命名请求为 %#v，期望 %#v", puts, wantPuts)
	}
	if !reflect.DeepEqual(deleted, []string{"/v2/repo/manifests/" + digest}) {
		t.Fatalf("Registry 重命名删除请求为 %#v", deleted)
	}
}

func TestRedactRegistryErrorKeepsHostname(t *testing.T) {
	source := ImageSource{Kind: "registry", RegistryURL: "https://zot.igcexpertcloud.com", RegistryUsername: "igc", RegistryPassword: "s3cr3t"}
	message := redactRegistryError(errors.New(`Get "https://zot.igcexpertcloud.com/v2/": net/http: TLS handshake timeout`), source).Error()
	if !strings.Contains(message, "zot.igcexpertcloud.com") || strings.Contains(message, "[redacted]expertcloud") {
		t.Fatalf("主机名被脱敏误伤: %q", message)
	}
	standalone := redactRegistryError(errors.New("auth failed for user igc with password s3cr3t"), source).Error()
	if strings.Contains(standalone, "igc") || strings.Contains(standalone, "s3cr3t") {
		t.Fatalf("独立凭据未被脱敏: %q", standalone)
	}
}

func TestDeleteDockerImagesDeduplicatesAndReturnsPartialResults(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	var calls [][]string
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, name string, args ...string) ([]byte, error) {
			calls = append(calls, append([]string{name}, args...))
			if len(args) == 3 && args[2] == "bad" {
				return nil, errors.New("not found")
			}
			return []byte("deleted"), nil
		},
	}
	result := service.DeleteDockerImages("local", []DockerDeleteTarget{{ImageID: "one"}, {ImageID: "one"}, {ImageID: "bad"}, {ImageID: "two"}}, true)
	if !reflect.DeepEqual(result.Deleted, []string{"one", "two"}) {
		t.Fatalf("成功删除结果为 %#v", result.Deleted)
	}
	if len(result.Failed) != 1 || result.Failed[0].ImageID != "bad" {
		t.Fatalf("失败删除结果为 %#v", result.Failed)
	}
	if len(calls) != 3 {
		t.Fatalf("删除命令调用次数为 %d，期望 3", len(calls))
	}
	for _, call := range calls {
		if !reflect.DeepEqual(call[:2], []string{"docker", "image"}) || call[2] != "rm" {
			t.Fatalf("删除命令参数不正确: %#v", call)
		}
	}
}

func TestListAndInspectDockerImagesUseStructuredOutput(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(defaultConfig())}
	service := &ImageService{
		config: config,
		runner: func(_ context.Context, _ string, args ...string) ([]byte, error) {
			if args[1] == "ls" {
				return []byte(`{"ID":"sha256:long","Repository":"repo","Tag":"latest","Size":"10MB","CreatedAt":"now"}` + "\n"), nil
			}
			return []byte(`[{"Id":"sha256:long","RepoTags":["repo:latest"],"Size":10,"Created":"2026-01-01T00:00:00Z","Architecture":"arm64","Os":"linux","Config":{"User":"1000","WorkingDir":"/app","Env":["A=B"],"ExposedPorts":{"8080/tcp":{}},"Volumes":{"/data":{}},"StopSignal":"SIGTERM","Shell":["/bin/sh"],"Healthcheck":{"Test":["CMD","true"],"Interval":1000000000,"Timeout":2000000000,"StartPeriod":3000000000,"Retries":3},"Labels":{"a":"b"},"Cmd":["run"],"Entrypoint":["/bin/sh"]},"RootFS":{"Type":"layers","Layers":["sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]}}]`), nil
		},
	}
	images, err := service.ListDockerImages("local")
	if err != nil || len(images) != 1 || images[0].Name != "repo:latest" || images[0].SizeBytes != 10*1000*1000 {
		t.Fatalf("镜像列表为 %#v，错误 %v", images, err)
	}
	detail, err := service.InspectDockerImage(context.Background(), "local", "sha256:long")
	if err != nil || detail.ID != "sha256:long" || detail.Architecture != "arm64" || detail.Labels["a"] != "b" {
		t.Fatalf("镜像详情为 %#v，错误 %v", detail, err)
	}
	if detail.Metadata.ConfigDigest != "sha256:long" || detail.Metadata.RootFSType != "layers" || len(detail.Layers) != 1 || detail.Layers[0].Digest == "" {
		t.Fatalf("Docker 镜像元数据或 layers 为 %#v", detail)
	}
	if detail.Runtime.User != "1000" || detail.Runtime.WorkingDir != "/app" || len(detail.Runtime.Env) != 1 || detail.Runtime.Healthcheck == nil || detail.Runtime.Healthcheck.Interval != "1s" {
		t.Fatalf("Docker runtime 配置为 %#v", detail.Runtime)
	}
}

func TestInspectDockerImageReportsCanceledTask(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(defaultConfig())}
	service := &ImageService{
		config: config,
		runner: func(ctx context.Context, _ string, _ ...string) ([]byte, error) {
			return nil, ctx.Err()
		},
	}
	// 模拟前端取消绑定调用：Go 侧应停止查询并把详情任务标记为已取消。
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	// 取消是正常控制流：绑定层已经拒绝该调用，Go 侧不应再返回错误，避免 Wails
	// 把取消后的迟到错误包装成 CancelledRejectionError。
	if _, err := service.InspectDockerImage(ctx, "local", "sha256:"+strings.Repeat("a", 64)); err != nil {
		t.Fatalf("取消后的镜像详情查询应正常结束: %v", err)
	}
	tasks := service.GetImageTasks().Tasks
	if len(tasks) != 1 || tasks[0].Type != imageTaskTypeDetail || tasks[0].Status != imageTaskCanceled {
		t.Fatalf("详情任务应标记为已取消: %#v", tasks)
	}
}

func TestListDockerImagesAggregatesTagsByImageID(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(defaultConfig())}
	service := &ImageService{config: config, runner: func(_ context.Context, _ string, _ ...string) ([]byte, error) {
		return []byte("{" + `"ID":"sha256:same","Repository":"repo","Tag":"one","Size":"1MB"` + "}\n{" + `"ID":"sha256:same","Repository":"repo","Tag":"two","Size":"1MB"` + "}\n"), nil
	}}
	images, err := service.ListDockerImages("local")
	if err != nil || len(images) != 1 || len(images[0].Tags) != 2 {
		t.Fatalf("镜像标签聚合结果为 %#v，错误 %v", images, err)
	}
}

func TestRegistryListDetailAndDeleteUseDigest(t *testing.T) {
	configBlob := []byte(`{"architecture":"amd64","os":"linux","created":"2026-01-01T00:00:00Z","config":{"User":"app","WorkingDir":"/srv","Env":["APP_ENV=prod"],"ExposedPorts":{"8080/tcp":{}},"Volumes":{"/var/lib/app":{}},"StopSignal":"SIGTERM","Shell":["/bin/sh"],"Healthcheck":{"Test":["CMD-SHELL","wget -qO- http://localhost:8080/health"],"Interval":1000000000,"Timeout":2000000000,"StartPeriod":3000000000,"Retries":3},"Labels":{"app":"demo"},"Cmd":["run"],"Entrypoint":["/bin/demo"]}}`)
	configHash := sha256.Sum256(configBlob)
	configDigest := "sha256:" + hex.EncodeToString(configHash[:])
	layerDigest := "sha256:" + strings.Repeat("b", 64)
	manifest := []byte(fmt.Sprintf(`{"schemaVersion":2,"mediaType":"application/vnd.oci.image.manifest.v1+json","config":{"mediaType":"application/vnd.oci.image.config.v1+json","digest":%q,"size":%d},"layers":[{"mediaType":"application/vnd.oci.image.layer.v1.tar+gzip","digest":%q,"size":1234}]}`, configDigest, len(configBlob), layerDigest))
	hash := sha256.Sum256(manifest)
	digest := "sha256:" + hex.EncodeToString(hash[:])
	currentDigest := digest
	var deletedPath string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		username, password, ok := r.BasicAuth()
		if !ok || username != "user" || password != "password" {
			w.Header().Set("WWW-Authenticate", `Basic realm="registry"`)
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /v2/":
			w.WriteHeader(http.StatusOK)
		case "GET /v2/_catalog":
			_ = json.NewEncoder(w).Encode(map[string]any{"repositories": []string{"repo"}})
		case "GET /v2/repo/tags/list":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "repo", "tags": []string{"latest", "stable"}})
		case "HEAD /v2/repo/manifests/latest", "HEAD /v2/repo/manifests/stable":
			w.Header().Set("Docker-Content-Digest", currentDigest)
			w.Header().Set("Content-Length", strconv.Itoa(len(manifest)))
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
		case "GET /v2/repo/manifests/latest", "GET /v2/repo/manifests/stable", "GET /v2/repo/manifests/" + digest:
			w.Header().Set("Docker-Content-Digest", currentDigest)
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			_, _ = w.Write(manifest)
		case "GET /v2/repo/blobs/" + configDigest:
			_, _ = w.Write(configBlob)
		case "DELETE /v2/repo/manifests/" + digest:
			deletedPath = r.URL.Path
			w.WriteHeader(http.StatusAccepted)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	defer server.Client().CloseIdleConnections()
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "reg", Kind: "registry", RegistryURL: server.URL, RegistryUsername: "user", RegistryPassword: "password"}}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	service.registryTransport = server.Client().Transport
	metadataEvents := make(chan registryImageMetadataEvent, 2)
	service.eventEmitter = func(name string, data any) {
		if name == registryImageMetadataEventName {
			metadataEvents <- data.(registryImageMetadataEvent)
		}
	}
	images, err := service.ListDockerImages("reg")
	if err != nil || len(images) != 2 || images[0].Digest != "" || images[1].Digest != "" {
		t.Fatalf("Registry 列表为 %#v，错误 %v", images, err)
	}
	metadataByID := make(map[string]registryImageMetadataEvent, len(images))
	for range images {
		select {
		case metadata := <-metadataEvents:
			metadataByID[metadata.ImageID] = metadata
		case <-time.After(2 * time.Second):
			t.Fatalf("Registry 镜像元数据事件未收齐: %#v", metadataByID)
		}
	}
	for _, image := range images {
		metadata, ok := metadataByID[image.ID]
		if !ok || metadata.Digest != digest || metadata.SizeBytes != int64(len(configBlob)+1234) || metadata.CreatedAt != "2026-01-01T00:00:00Z" {
			t.Fatalf("Registry 镜像元数据事件为 %#v", metadataByID)
		}
	}
	status := service.GetDockerStatus("reg")
	if !status.Available || status.Version != "Registry" {
		t.Fatalf("Registry 状态为 %#v", status)
	}
	detail, err := service.InspectDockerImage(context.Background(), "reg", images[0].ID)
	if err != nil || detail.Manifest == nil || detail.Digest != digest || detail.Size != int64(len(configBlob)+1234) || detail.Architecture != "amd64" || detail.Labels["app"] != "demo" {
		t.Fatalf("Registry 详情为 %#v，错误 %v", detail, err)
	}
	if detail.RawManifest != string(manifest) || detail.Metadata.ConfigDigest != configDigest || len(detail.Layers) != 1 || detail.Layers[0].Digest != layerDigest || detail.Layers[0].Size != 1234 || detail.Layers[0].MediaType != "application/vnd.oci.image.layer.v1.tar+gzip" {
		t.Fatalf("Registry manifest 或 layers 为 %#v", detail)
	}
	if detail.Runtime.User != "app" || detail.Runtime.WorkingDir != "/srv" || len(detail.Runtime.Env) != 1 || detail.Runtime.Healthcheck == nil || detail.Runtime.Healthcheck.Retries != 3 {
		t.Fatalf("Registry runtime 配置为 %#v", detail.Runtime)
	}
	currentDigest = "sha256:" + strings.Repeat("c", 64)
	changed := service.DeleteDockerImages("reg", []DockerDeleteTarget{{ImageID: images[0].ID, ExpectedDigest: digest}}, true)
	if len(changed.Deleted) != 0 || len(changed.Failed) != 1 || deletedPath != "" {
		t.Fatalf("digest 变化后不应删除 Registry manifest: %#v，路径为 %q", changed, deletedPath)
	}
	currentDigest = digest
	result := service.DeleteDockerImages("reg", []DockerDeleteTarget{{ImageID: images[0].ID, ExpectedDigest: digest}}, true)
	if len(result.Deleted) != 1 || deletedPath != "/v2/repo/manifests/"+digest {
		t.Fatalf("Registry 删除结果为 %#v，路径为 %q", result, deletedPath)
	}
	service.shutdown()
}

func TestDeleteRegistryTagOnlyRepushesSiblings(t *testing.T) {
	manifest, digest := registryTagTestManifest()
	var puts []string
	var deleted []string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /v2/":
			w.WriteHeader(http.StatusOK)
		case "GET /v2/repo/tags/list":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "repo", "tags": []string{"latest", "stable"}})
		case "HEAD /v2/repo/manifests/latest", "HEAD /v2/repo/manifests/stable":
			w.Header().Set("Docker-Content-Digest", digest)
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			w.Header().Set("Content-Length", strconv.Itoa(len(manifest)))
		case "GET /v2/repo/manifests/latest":
			w.Header().Set("Docker-Content-Digest", digest)
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			_, _ = w.Write(manifest)
		case "PUT /v2/repo/manifests/stable":
			puts = append(puts, r.URL.Path)
			w.Header().Set("Docker-Content-Digest", digest)
			w.WriteHeader(http.StatusCreated)
		case "DELETE /v2/repo/manifests/" + digest:
			deleted = append(deleted, r.URL.Path)
			w.WriteHeader(http.StatusAccepted)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	defer server.Client().CloseIdleConnections()
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "reg", Kind: "registry", RegistryURL: server.URL}}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	service.registryTransport = server.Client().Transport
	defer service.shutdown()
	result := service.DeleteDockerImages("reg", []DockerDeleteTarget{{ImageID: "repo:latest", ExpectedDigest: digest}}, false)
	if !reflect.DeepEqual(result.Deleted, []string{"repo:latest"}) || len(result.Failed) != 0 {
		t.Fatalf("按 Tag 删除结果为 %#v", result)
	}
	if !reflect.DeepEqual(puts, []string{"/v2/repo/manifests/stable"}) {
		t.Fatalf("按 Tag 删除重推请求为 %#v", puts)
	}
	if !reflect.DeepEqual(deleted, []string{"/v2/repo/manifests/" + digest}) {
		t.Fatalf("按 Tag 删除删除请求为 %#v", deleted)
	}
}

func TestImageSourceConnectionTestsRegistryDraft(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		username, password, ok := r.BasicAuth()
		if r.URL.Path != "/v2/" || !ok || username != "user" || password != "password" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	defer server.Client().CloseIdleConnections()

	config := &ConfigService{cfg: normalizeConfig(defaultConfig())}
	service := NewImageService(config)
	defer service.shutdown()
	service.registryTransport = server.Client().Transport
	if err := service.TestImageSourceConnection(ImageSource{
		ID:               "registry:connection-test",
		Kind:             "registry",
		RegistryURL:      server.URL,
		RegistryUsername: "user",
		RegistryPassword: "password",
	}); err != nil {
		t.Fatalf("Registry 草稿连接测试失败: %v", err)
	}
	err := service.TestImageSourceConnection(ImageSource{
		ID:               "registry:connection-test",
		Kind:             "registry",
		RegistryURL:      server.URL,
		RegistryUsername: "user",
		RegistryPassword: "wrong-password",
	})
	if err == nil || localizedErrorKey(err) != "errors.image.registryAuthFailed" {
		t.Fatalf("错误 Registry 凭据应被拒绝，错误为 %v", err)
	}
	if got := config.Get().ImageSources; len(got) != 1 || got[0].ID != localImageSourceID {
		t.Fatalf("连接测试不应写入配置: %#v", got)
	}
}

func TestImageSourceConnectionTestsRegistryBearerAuth(t *testing.T) {
	var serverURL string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v2/":
			if r.Header.Get("Authorization") == "Bearer valid-token" {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer realm="%s/service/token",service="ccs"`, serverURL))
			w.WriteHeader(http.StatusUnauthorized)
		case "/service/token":
			username, password, ok := r.BasicAuth()
			if !ok || username != "1620270093" || password != "secret-token" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"token":"valid-token"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	defer server.Client().CloseIdleConnections()
	serverURL = server.URL

	config := &ConfigService{cfg: normalizeConfig(defaultConfig())}
	service := NewImageService(config)
	defer service.shutdown()
	service.registryTransport = server.Client().Transport

	if err := service.TestImageSourceConnection(ImageSource{
		ID:               "registry:connection-test",
		Kind:             "registry",
		RegistryURL:      server.URL,
		RegistryUsername: "1620270093",
		RegistryPassword: "secret-token",
	}); err != nil {
		t.Fatalf("Bearer 认证 Registry 连接测试失败: %v", err)
	}

	wrongErr := service.TestImageSourceConnection(ImageSource{
		ID:               "registry:connection-test",
		Kind:             "registry",
		RegistryURL:      server.URL,
		RegistryUsername: "1620270093",
		RegistryPassword: "wrong-password",
	})
	if wrongErr == nil || localizedErrorKey(wrongErr) != "errors.image.registryAuthFailed" {
		t.Fatalf("错误 Bearer 凭据应返回认证失败，实际为 %v", wrongErr)
	}

	anonErr := service.TestImageSourceConnection(ImageSource{
		ID:          "registry:connection-test",
		Kind:        "registry",
		RegistryURL: server.URL,
	})
	if anonErr == nil || localizedErrorKey(anonErr) != "errors.image.registryAuthRequired" {
		t.Fatalf("未提供凭据应返回需要认证，实际为 %v", anonErr)
	}
}

func TestRegistryConfiguredRepositoriesSkipCatalog(t *testing.T) {
	inner := importTestRegistry(t, "", "", nil)
	catalogCalled := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v2/_catalog" {
			catalogCalled = true
			http.Error(w, "catalog disabled", http.StatusNotFound)
			return
		}
		inner.Config.Handler.ServeHTTP(w, r)
	}))
	defer server.Close()

	ref, err := name.ParseReference(strings.TrimPrefix(server.URL, "http://") + "/ns/app:v1")
	if err != nil {
		t.Fatalf("解析测试镜像引用失败: %v", err)
	}
	if err := remote.Write(ref, importTestImage(t, "amd64", 64)); err != nil {
		t.Fatalf("写入测试镜像失败: %v", err)
	}

	source := ImageSource{
		ID:                   "registry:configured-repos",
		Name:                 "腾讯云 CCR",
		Kind:                 "registry",
		RegistryURL:          server.URL,
		RegistryTransport:    "plaintext",
		RegistryRepositories: []string{" /ns/app/ ", "ns/app"},
	}
	config := &ConfigService{
		path: filepath.Join(t.TempDir(), "config.json"),
		cfg:  normalizeConfig(Config{ImageSources: []ImageSource{source}}),
	}
	normalized := config.Get().ImageSources[1]
	if len(normalized.RegistryRepositories) != 1 || normalized.RegistryRepositories[0] != "ns/app" {
		t.Fatalf("指定仓库规范化异常: %#v", normalized.RegistryRepositories)
	}

	service := NewImageService(config)
	defer service.shutdown()
	images, err := service.ListDockerImages(source.ID)
	if err != nil {
		t.Fatalf("指定仓库拉取镜像列表失败: %v", err)
	}
	if catalogCalled {
		t.Fatalf("配置了指定仓库时不应调用 /v2/_catalog")
	}
	if len(images) == 0 {
		t.Fatalf("期望返回指定仓库的镜像，实际为空")
	}
}

func TestImageDetailCacheIsolatedAndInvalidated(t *testing.T) {
	imageID := "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	config := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(Config{DockerCLIPath: "docker-a", ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	calls := 0
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	service.runner = func(_ context.Context, name string, args ...string) ([]byte, error) {
		t.Logf("runner %s %#v", name, args)
		calls++
		if len(args) >= 2 && args[0] == "image" && args[1] == "inspect" {
			return []byte(`[{"Id":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","RepoTags":["repo:latest"]}]`), nil
		}
		return []byte("deleted"), nil
	}
	if _, err := service.InspectDockerImage(context.Background(), "local", imageID); err != nil {
		t.Fatalf("首次读取详情失败: %v", err)
	}
	if _, err := service.InspectDockerImage(context.Background(), "local", imageID); err != nil {
		t.Fatalf("缓存读取详情失败: %v", err)
	}
	if calls != 1 {
		t.Fatalf("详情缓存未命中，调用次数为 %d", calls)
	}
	fingerprint := imageSourceFingerprint(config.Get().ImageSources[0], config.Get().DockerCLIPath)
	service.updateImageInventory("local", fingerprint, config.Get().ImageSources[0], []DockerImage{{ID: imageID, Name: "repo", Tags: []string{"repo:updated"}}})
	updated, err := service.InspectDockerImage(context.Background(), "local", imageID)
	if err != nil || updated.Name != "repo" || !reflect.DeepEqual(updated.Tags, []string{"repo:updated"}) {
		t.Fatalf("缓存详情未使用最新 inventory: %#v，错误 %v", updated, err)
	}
	changed := config.Get()
	changed.DockerCLIPath = "docker-b"
	if err := config.Save(changed); err != nil {
		t.Fatalf("切换来源配置失败: %v", err)
	}
	if _, err := service.InspectDockerImage(context.Background(), "local", imageID); err != nil {
		t.Fatalf("来源切换后读取详情失败: %v", err)
	}
	if _, ok := service.currentInventory("local", fingerprint, imageID, ""); ok {
		t.Fatal("来源 fingerprint 变化后仍保留旧 inventory")
	}
	if calls != 2 {
		t.Fatalf("来源切换后错误复用旧缓存，调用次数为 %d", calls)
	}
	deleted := service.DeleteDockerImages("local", []DockerDeleteTarget{{ImageID: imageID}}, true)
	if len(deleted.Deleted) != 1 {
		t.Fatalf("删除缓存镜像失败: %#v", deleted)
	}
	if _, err := service.InspectDockerImage(context.Background(), "local", imageID); err != nil {
		t.Fatalf("删除后重新读取详情失败: %v", err)
	}
	if calls != 4 {
		t.Fatalf("删除后缓存未失效，调用次数为 %d", calls)
	}
	badCache := filepath.Join(t.TempDir(), "not-a-directory")
	if err := os.WriteFile(badCache, []byte("x"), 0o600); err != nil {
		t.Fatalf("创建缓存写入失败测试文件失败: %v", err)
	}
	service.cacheDir = badCache
	if _, err := service.InspectDockerImage(context.Background(), "local", imageID); err != nil {
		t.Fatalf("缓存写入失败不应影响网络详情: %v", err)
	}
	service.shutdown()
}

func TestImageCacheCleanupRemovesDeletedSource(t *testing.T) {
	root := t.TempDir()
	config := &ConfigService{path: filepath.Join(root, "config.json"), cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "ssh:old", Kind: "ssh", SSHHost: "old-host"}}})}
	service := NewImageService(config)
	service.cacheDir = filepath.Join(root, "image-cache")
	source, cliPath, fingerprint, err := service.sourceSnapshot("ssh:old")
	if err != nil {
		t.Fatalf("读取待删除来源失败: %v", err)
	}
	imageID := "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	if err := service.saveImageCache("ssh:old", fingerprint, imageID, "", DockerImageDetail{ID: imageID}); err != nil {
		t.Fatalf("写入来源缓存失败: %v", err)
	}
	if source.Kind != "ssh" || cliPath != "docker" || len(service.cacheFiles()) != 1 {
		t.Fatalf("来源缓存初始状态错误")
	}
	service.updateImageInventory("ssh:old", fingerprint, source, []DockerImage{{ID: imageID, Name: "old", Tags: []string{"old:latest"}}})
	if err := config.Save(Config{}); err != nil {
		t.Fatalf("删除来源配置失败: %v", err)
	}
	service.cleanupImageCache()
	if len(service.cacheFiles()) != 0 {
		t.Fatalf("来源删除后仍保留缓存: %#v", service.cacheFiles())
	}
	if _, ok := service.currentInventory("ssh:old", fingerprint, imageID, ""); ok {
		t.Fatal("来源删除后仍保留内存 inventory")
	}
	service.shutdown()
}

func TestPrewarmGenerationCancelsRefreshAndSourceSwitch(t *testing.T) {
	config := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(Config{ImageSources: []ImageSource{
		{ID: "local", Kind: "local"},
		{ID: "remote", Kind: "ssh", SSHHost: "dev-box"},
	}})}
	service := NewImageService(config)
	defer service.shutdown()
	local, localCLI, localFingerprint, err := service.sourceSnapshot("local")
	if err != nil {
		t.Fatalf("读取本地来源失败: %v", err)
	}
	firstToken, firstContext := service.beginListRequest("local")
	if !service.setListFingerprint(firstToken, localFingerprint) {
		t.Fatal("首次请求未设置 fingerprint")
	}
	service.schedulePrewarm("local", local, localCLI, localFingerprint, nil, firstToken, firstContext)
	service.mu.Lock()
	first := service.prewarmGenerations["local"]
	service.mu.Unlock()
	if first == nil {
		t.Fatal("首次刷新未创建 generation")
	}
	firstNumber := first.number
	changed := config.Get()
	changed.DockerCLIPath = "docker-b"
	if err := config.Save(changed); err != nil {
		t.Fatalf("修改本地来源失败: %v", err)
	}
	_, changedCLI, changedFingerprint, err := service.sourceSnapshot("local")
	if err != nil {
		t.Fatalf("读取修改后的本地来源失败: %v", err)
	}
	secondToken, secondContext := service.beginListRequest("local")
	if !service.setListFingerprint(secondToken, changedFingerprint) {
		t.Fatal("刷新请求未设置 fingerprint")
	}
	service.schedulePrewarm("local", local, changedCLI, changedFingerprint, nil, secondToken, secondContext)
	select {
	case <-first.ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("来源刷新未取消旧 generation")
	}
	service.mu.Lock()
	second := service.prewarmGenerations["local"]
	service.mu.Unlock()
	if second == nil || second.number <= firstNumber || second.fingerprint != changedFingerprint {
		t.Fatalf("来源刷新 generation 错误: %#v", second)
	}
	remote, remoteCLI, remoteFingerprint, err := service.sourceSnapshot("remote")
	if err != nil {
		t.Fatalf("读取 SSH 来源失败: %v", err)
	}
	remoteToken, remoteContext := service.beginListRequest("remote")
	if !service.setListFingerprint(remoteToken, remoteFingerprint) {
		t.Fatal("SSH 请求未设置 fingerprint")
	}
	service.schedulePrewarm("remote", remote, remoteCLI, remoteFingerprint, nil, remoteToken, remoteContext)
	service.mu.Lock()
	active := service.activeSourceID
	localGeneration := service.prewarmGenerations["local"]
	service.mu.Unlock()
	if active != "remote" || localGeneration != nil {
		t.Fatalf("来源切换后 generation 未正确淘汰: active=%q local=%#v", active, localGeneration)
	}
}

func TestListRequestTokenPreventsSlowSourceFromOverwritingFastSource(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{
		{ID: "local", Kind: "local"},
		{ID: "remote", Kind: "ssh", SSHHost: "dev-box"},
	}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	defer service.shutdown()
	started := make(chan struct{})
	release := make(chan struct{})
	service.runner = func(ctx context.Context, name string, args ...string) ([]byte, error) {
		isList := len(args) >= 2 && args[0] == "image" && args[1] == "ls"
		if name == "ssh" && len(args) > 0 {
			isList = strings.Contains(args[len(args)-1], "'image' 'ls'")
		}
		if isList {
			if name == "docker" {
				close(started)
				<-release
				return []byte(`{"ID":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Repository":"slow","Tag":"latest"}`), nil
			}
			return []byte(`{"ID":"sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","Repository":"fast","Tag":"latest"}`), nil
		}
		return []byte(`[]`), nil
	}
	var slowImages, fastImages []DockerImage
	var slowErr, fastErr error
	done := make(chan struct{})
	go func() {
		slowImages, slowErr = service.ListDockerImages("local")
		close(done)
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("慢来源列表请求未开始")
	}
	fastImages, fastErr = service.ListDockerImages("remote")
	close(release)
	<-done
	if fastErr != nil || len(fastImages) != 1 || fastImages[0].Name != "fast:latest" {
		t.Fatalf("快速来源列表错误: %#v，错误 %v", fastImages, fastErr)
	}
	if slowErr != nil || len(slowImages) != 1 {
		t.Fatalf("慢来源被淘汰后应安静完成: %#v，错误 %v", slowImages, slowErr)
	}
	remote, _, remoteFingerprint, err := service.sourceSnapshot("remote")
	if err != nil {
		t.Fatalf("读取快速来源失败: %v", err)
	}
	if inventory, ok := service.currentInventory("remote", remoteFingerprint, "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", ""); !ok || inventory.Name != "fast:latest" || remote.Kind != "ssh" {
		t.Fatalf("快速来源 inventory 未保留: %#v，存在=%t", inventory, ok)
	}
	if _, ok := service.currentInventory("local", imageSourceFingerprint(ImageSource{ID: "local", Kind: "local"}, "docker"), "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", ""); ok {
		t.Fatal("慢来源覆盖了快速来源后的 inventory")
	}
}

func TestSameSourceOldListCannotOverwriteNewerList(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{{ID: "local", Kind: "local"}}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	defer service.shutdown()
	started := make(chan struct{})
	release := make(chan struct{})
	var calls int32
	service.runner = func(_ context.Context, _ string, args ...string) ([]byte, error) {
		if len(args) >= 2 && args[0] == "image" && args[1] == "ls" {
			if atomic.AddInt32(&calls, 1) == 1 {
				close(started)
				<-release
				return []byte(`{"ID":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Repository":"old","Tag":"latest"}`), nil
			}
			return []byte(`{"ID":"sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","Repository":"new","Tag":"latest"}`), nil
		}
		return []byte(`[]`), nil
	}
	var oldImages []DockerImage
	var oldErr error
	done := make(chan struct{})
	go func() {
		oldImages, oldErr = service.ListDockerImages("local")
		close(done)
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("首次同源列表请求未开始")
	}
	newImages, newErr := service.ListDockerImages("local")
	close(release)
	<-done
	if newErr != nil || len(newImages) != 1 || newImages[0].Name != "new:latest" {
		t.Fatalf("新同源列表错误: %#v，错误 %v", newImages, newErr)
	}
	if oldErr != nil || len(oldImages) != 1 {
		t.Fatalf("旧同源列表被淘汰后应安静完成: %#v，错误 %v", oldImages, oldErr)
	}
	fingerprint := imageSourceFingerprint(config.Get().ImageSources[0], "docker")
	if inventory, ok := service.currentInventory("local", fingerprint, "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", ""); !ok || inventory.Name != "new:latest" {
		t.Fatalf("新同源 inventory 未保留: %#v，存在=%t", inventory, ok)
	}
	if _, ok := service.currentInventory("local", fingerprint, "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", ""); ok {
		t.Fatal("旧同源请求覆盖了新 inventory")
	}
}

func TestCancelledListRequestSettlesWithoutBindingError(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{
		{ID: "local", Kind: "local"},
		{ID: "remote", Kind: "ssh", SSHHost: "dev-box"},
	}})}
	service := NewImageService(config)
	defer service.shutdown()
	started := make(chan struct{})
	service.runner = func(ctx context.Context, name string, args ...string) ([]byte, error) {
		isList := len(args) >= 2 && args[0] == "image" && args[1] == "ls"
		if name == "ssh" && len(args) > 0 {
			isList = strings.Contains(args[len(args)-1], "'image' 'ls'")
		}
		if !isList {
			return []byte(`[]`), nil
		}
		if name == "docker" {
			close(started)
			<-ctx.Done()
			return nil, ctx.Err()
		}
		return []byte(`{"ID":"sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","Repository":"fast","Tag":"latest"}`), nil
	}

	var cancelledImages []DockerImage
	var cancelledErr error
	done := make(chan struct{})
	go func() {
		cancelledImages, cancelledErr = service.ListDockerImages("local")
		close(done)
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("旧列表请求未开始")
	}

	images, err := service.ListDockerImages("remote")
	if err != nil || len(images) != 1 || images[0].Name != "fast:latest" {
		t.Fatalf("新列表请求错误: %#v，错误 %v", images, err)
	}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("被取消的旧列表请求未完成")
	}
	if cancelledErr != nil || len(cancelledImages) != 0 {
		t.Fatalf("被取消的旧列表请求应返回空数组且无错误: %#v，错误 %v", cancelledImages, cancelledErr)
	}
}

func TestCancelledPrewarmReleasesPermitForNewSource(t *testing.T) {
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{
		{ID: "local", Kind: "local"},
		{ID: "remote", Kind: "ssh", SSHHost: "dev-box"},
	}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	defer service.shutdown()
	started := make(chan struct{})
	remoteStarted := make(chan struct{})
	service.runner = func(ctx context.Context, name string, args ...string) ([]byte, error) {
		isInspect := len(args) >= 3 && args[0] == "image" && args[1] == "inspect"
		if name == "ssh" && len(args) > 0 {
			isInspect = strings.Contains(args[len(args)-1], "'image' 'inspect'")
		}
		if !isInspect {
			return []byte(`[]`), nil
		}
		if name == "docker" {
			close(started)
			<-ctx.Done()
			return nil, ctx.Err()
		}
		close(remoteStarted)
		return []byte(fmt.Sprintf(`[{"Id":%q}]`, args[2])), nil
	}
	local, localCLI, localFingerprint, err := service.sourceSnapshot("local")
	if err != nil {
		t.Fatalf("读取本地来源失败: %v", err)
	}
	localToken, localCtx := service.beginListRequest("local")
	if !service.setListFingerprint(localToken, localFingerprint) {
		t.Fatal("本地请求未设置 fingerprint")
	}
	service.schedulePrewarm("local", local, localCLI, localFingerprint, []DockerImage{{ID: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}, localToken, localCtx)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("本地预热未开始")
	}
	service.beginListRequest("remote")
	remoteImage := "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	done := make(chan error, 1)
	go func() {
		_, inspectErr := service.InspectDockerImage(context.Background(), "remote", remoteImage)
		done <- inspectErr
	}()
	select {
	case <-remoteStarted:
	case <-time.After(time.Second):
		t.Fatal("取消本地预热后新来源未及时获得详情 permit")
	}
	select {
	case inspectErr := <-done:
		if inspectErr != nil {
			t.Fatalf("新来源详情失败: %v", inspectErr)
		}
	case <-time.After(time.Second):
		t.Fatal("新来源详情未完成")
	}
}

func TestImageDetailConcurrencyIsBoundedAcrossRequests(t *testing.T) {
	imageSource := ImageSource{ID: "local", Kind: "local"}
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{imageSource}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	defer service.shutdown()
	var active, maximum int32
	started := make(chan struct{}, imageDetailConcurrency+1)
	release := make(chan struct{})
	service.runner = func(_ context.Context, _ string, args ...string) ([]byte, error) {
		if len(args) < 3 || args[0] != "image" || args[1] != "inspect" {
			return nil, errors.New("unexpected command")
		}
		current := atomic.AddInt32(&active, 1)
		for {
			old := atomic.LoadInt32(&maximum)
			if current <= old || atomic.CompareAndSwapInt32(&maximum, old, current) {
				break
			}
		}
		started <- struct{}{}
		<-release
		atomic.AddInt32(&active, -1)
		return []byte(fmt.Sprintf(`[{"Id":%q}]`, args[2])), nil
	}
	var wg sync.WaitGroup
	for i := 0; i < imageDetailConcurrency*2; i++ {
		imageID := fmt.Sprintf("sha256:%064x", i+1)
		wg.Add(1)
		go func(imageID string) {
			defer wg.Done()
			if _, err := service.InspectDockerImage(context.Background(), "local", imageID); err != nil {
				t.Errorf("读取镜像详情失败: %v", err)
			}
		}(imageID)
	}
	for i := 0; i < imageDetailConcurrency; i++ {
		select {
		case <-started:
		case <-time.After(time.Second):
			t.Fatal("详情请求未达到并发上限")
		}
	}
	select {
	case <-started:
		t.Fatal("详情请求超过服务级并发上限")
	case <-time.After(50 * time.Millisecond):
	}
	if got := atomic.LoadInt32(&maximum); got > imageDetailConcurrency {
		t.Fatalf("详情最大并发为 %d，超过 %d", got, imageDetailConcurrency)
	}
	close(release)
	wg.Wait()
}

func TestBackgroundImageDetailsLeaveForegroundPermit(t *testing.T) {
	imageSource := ImageSource{ID: "local", Kind: "local"}
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{imageSource}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	defer service.shutdown()

	source, cliPath, fingerprint, err := service.sourceSnapshot("local")
	if err != nil {
		t.Fatalf("读取本地来源失败: %v", err)
	}
	started := make(chan string, imageDetailConcurrency+1)
	release := make(chan struct{})
	var active, maximum int32
	service.runner = func(_ context.Context, _ string, args ...string) ([]byte, error) {
		if len(args) < 3 || args[0] != "image" || args[1] != "inspect" {
			return nil, errors.New("unexpected command")
		}
		current := atomic.AddInt32(&active, 1)
		for {
			old := atomic.LoadInt32(&maximum)
			if current <= old || atomic.CompareAndSwapInt32(&maximum, old, current) {
				break
			}
		}
		started <- args[2]
		<-release
		atomic.AddInt32(&active, -1)
		return []byte(fmt.Sprintf(`[{"Id":%q}]`, args[2])), nil
	}

	var wg sync.WaitGroup
	for i := 0; i < imageDetailConcurrency; i++ {
		imageID := fmt.Sprintf("sha256:%064x", i+1)
		wg.Add(1)
		go func(imageID string) {
			defer wg.Done()
			if _, err := service.inspectWithGeneration("local", source, cliPath, fingerprint, imageID, "", service.serviceContext(), imageDetailBackground, 0); err != nil {
				t.Errorf("后台详情失败: %v", err)
			}
		}(imageID)
	}
	for i := 0; i < backgroundDetailConcurrency; i++ {
		select {
		case <-started:
		case <-time.After(time.Second):
			t.Fatal("后台详情未达到预期并发上限")
		}
	}

	foregroundID := "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
	foregroundDone := make(chan error, 1)
	go func() {
		_, err := service.InspectDockerImage(context.Background(), "local", foregroundID)
		foregroundDone <- err
	}()
	select {
	case imageID := <-started:
		if imageID != foregroundID {
			t.Fatalf("前台详情开始前不应启动第 4 个后台详情，实际为 %s", imageID)
		}
	case <-time.After(time.Second):
		t.Fatal("前台详情未及时获得预留名额")
	}

	close(release)
	wg.Wait()
	select {
	case err := <-foregroundDone:
		if err != nil {
			t.Fatalf("前台详情失败: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("前台详情未完成")
	}
	if got := atomic.LoadInt32(&maximum); got > imageDetailConcurrency {
		t.Fatalf("详情最大并发为 %d，超过 %d", got, imageDetailConcurrency)
	}
}

func TestForegroundImageDetailReusesBackgroundRequest(t *testing.T) {
	imageSource := ImageSource{ID: "local", Kind: "local"}
	config := &ConfigService{cfg: normalizeConfig(Config{ImageSources: []ImageSource{imageSource}})}
	service := NewImageService(config)
	service.cacheDir = t.TempDir()
	defer service.shutdown()

	source, cliPath, fingerprint, err := service.sourceSnapshot("local")
	if err != nil {
		t.Fatalf("读取本地来源失败: %v", err)
	}
	imageID := "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	started := make(chan struct{})
	secondStarted := make(chan struct{}, 1)
	release := make(chan struct{})
	var calls int32
	service.runner = func(_ context.Context, _ string, args ...string) ([]byte, error) {
		if len(args) < 3 || args[0] != "image" || args[1] != "inspect" {
			return nil, errors.New("unexpected command")
		}
		if atomic.AddInt32(&calls, 1) == 1 {
			close(started)
		} else {
			secondStarted <- struct{}{}
		}
		<-release
		return []byte(fmt.Sprintf(`[{"Id":%q}]`, args[2])), nil
	}

	backgroundDone := make(chan error, 1)
	go func() {
		_, err := service.inspectWithGeneration("local", source, cliPath, fingerprint, imageID, "", service.serviceContext(), imageDetailBackground, 0)
		backgroundDone <- err
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("后台详情未开始")
	}

	foregroundDone := make(chan error, 1)
	go func() {
		_, err := service.InspectDockerImage(context.Background(), "local", imageID)
		foregroundDone <- err
	}()
	select {
	case <-secondStarted:
		t.Fatal("前台详情未复用正在执行的后台请求")
	case <-time.After(100 * time.Millisecond):
	}
	if got := atomic.LoadInt32(&calls); got != 1 {
		t.Fatalf("同镜像详情执行了 %d 次 inspect，期望 1 次", got)
	}

	close(release)
	for name, done := range map[string]chan error{"后台": backgroundDone, "前台": foregroundDone} {
		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("%s详情失败: %v", name, err)
			}
		case <-time.After(time.Second):
			t.Fatalf("%s详情未完成", name)
		}
	}
}

func TestCancelledBackgroundDetailPermitReleasesSlots(t *testing.T) {
	service := NewImageService(nil)
	defer service.shutdown()

	foregroundReleases := make([]func(), imageDetailConcurrency)
	for i := range foregroundReleases {
		release, err := service.detailPermit(context.Background(), imageDetailForeground)
		if err != nil {
			t.Fatalf("占用前台详情名额失败: %v", err)
		}
		foregroundReleases[i] = release
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := service.detailPermit(ctx, imageDetailBackground)
		done <- err
	}()
	deadline := time.After(time.Second)
	for len(service.backgroundDetailSem) == 0 {
		select {
		case <-deadline:
			t.Fatal("后台详情未先取得后台名额")
		default:
			time.Sleep(time.Millisecond)
		}
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("取消后台详情等待返回错误 %v，期望 context.Canceled", err)
		}
	case <-time.After(time.Second):
		t.Fatal("取消后台详情等待未完成")
	}

	foregroundReleases[0]()
	backgroundRelease, err := service.detailPermit(context.Background(), imageDetailBackground)
	if err != nil {
		t.Fatalf("取消等待后后台详情名额未释放: %v", err)
	}
	backgroundRelease()
	for _, release := range foregroundReleases[1:] {
		release()
	}
}

func TestParseDockerImageSize(t *testing.T) {
	tests := map[string]int64{
		"1B":        1,
		"1KB":       1000,
		"1kB":       1000,
		"1KiB":      1024,
		"1.5MB":     1500000,
		"2MiB":      2 * (1 << 20),
		"3GB":       3 * 1000 * 1000 * 1000,
		"4GiB":      4 * (1 << 30),
		"5TB":       5 * 1000 * 1000 * 1000 * 1000,
		"6TiB":      6 * (1 << 40),
		" 7.5 MiB ": int64(math.Round(7.5 * (1 << 20))),
		"N/A":       0,
		"unknown":   0,
	}
	for input, want := range tests {
		if got := parseDockerImageSize(input); got != want {
			t.Errorf("大小 %q 解析为 %d，期望 %d", input, got, want)
		}
	}
}
