package main

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
)

func TestServiceDetailCallsEndCleanlyWhenCanceled(t *testing.T) {
	service := &ServiceManagerService{config: &ConfigService{cfg: normalizeConfig(defaultConfig())}}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	id := strings.Repeat("a", 12)
	if _, err := service.GetDockerContainerDetail(ctx, "local", id); err != nil {
		t.Fatalf("取消后的容器详情应正常结束: %v", err)
	}
	if _, err := service.GetDockerContainerSize(ctx, "local", id); err != nil {
		t.Fatalf("取消后的容器大小应正常结束: %v", err)
	}
	if _, err := service.GetPM2ProcessDetail(ctx, "local", "0"); err != nil {
		t.Fatalf("取消后的 PM2 详情应正常结束: %v", err)
	}
	if _, err := service.GetSystemdUnitDetail(ctx, "local", "nginx.service", "system"); err != nil {
		t.Fatalf("取消后的 systemd 详情应正常结束: %v", err)
	}
}

func TestSaveServiceTargetsRequiresGlobalSSHProfile(t *testing.T) {
	profile := SSHProfile{ID: "profile-1", Name: "生产", Host: "prod.example.com", Username: "deploy", Password: "secret"}
	config := &ConfigService{
		path: filepath.Join(t.TempDir(), "config.json"),
		cfg:  normalizeConfig(Config{SSHProfiles: []SSHProfile{profile}}),
	}
	service := &ServiceManagerService{config: config}
	if err := service.SaveServiceTargets([]ServiceTarget{
		{ID: "local", Name: "本机", Kind: "local"},
		{ID: "ssh:profile-1", Kind: "ssh", SSHProfileID: profile.ID},
	}); err != nil {
		t.Fatalf("有效的全局 SSH 配置引用不应失败: %v", err)
	}
	targets := service.GetServiceTargets()
	if len(targets) != 2 || targets[1].ID != "ssh:profile-1" || targets[1].Name != "生产" {
		t.Fatalf("目标列表未按配置解析: %#v", targets)
	}
	if err := service.SaveServiceTargets([]ServiceTarget{{ID: "ssh:missing", Kind: "ssh", SSHProfileID: "does-not-exist"}}); err == nil {
		t.Fatal("目标引用不存在的全局 SSH 配置时应失败")
	}
}

func TestBuildRemoteEnvProbeScriptIncludesManagersAndCommands(t *testing.T) {
	script := buildRemoteEnvProbeScript([]string{"docker", "docker-compose", "pm2", "systemctl", "journalctl"})
	for _, want := range []string{".nvm/versions/node/*/bin", ".volta/bin", ".asdf/shims", "__TK_PATH__", "docker", "pm2", "systemctl", "journalctl"} {
		if !strings.Contains(script, want) {
			t.Fatalf("探测脚本缺少 %q: %s", want, script)
		}
	}
}
