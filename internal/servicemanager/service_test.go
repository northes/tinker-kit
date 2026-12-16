package servicemanager

import (
	"context"
	"testing"
	"time"
)

func TestGroupDockerContainersKeepsStandaloneAndCompose(t *testing.T) {
	groups, standalone := groupDockerContainers([]DockerContainer{
		{ID: "a", Name: "api", ComposeProject: "stack", ComposeService: "api"},
		{ID: "b", Name: "db", ComposeProject: "stack", ComposeService: "db"},
		{ID: "c", Name: "redis"},
	})
	if len(groups) != 1 || groups[0].ID != "compose:stack" || len(groups[0].Containers) != 2 {
		t.Fatalf("unexpected groups: %#v", groups)
	}
	if len(standalone) != 1 || standalone[0].Name != "redis" {
		t.Fatalf("unexpected standalone containers: %#v", standalone)
	}
}

func TestParseDockerVolumeSizes(t *testing.T) {
	service := &Service{
		deps: Dependencies{
			ParseDockerImageSize: func(value string) int64 {
				if value == "1.5MB" {
					return 1_500_000
				}
				return 0
			},
		},
	}
	sizes := service.parseDockerVolumeSizes("cache:::1.5MB;;;empty:::0B;;;unknown:::N/A;;;malformed;;;")
	if sizes["cache"] != 1_500_000 {
		t.Fatalf("卷大小解析错误: %#v", sizes)
	}
	if size, ok := sizes["empty"]; !ok || size != 0 {
		t.Fatalf("空卷应保留为可用的 0 字节: %#v", sizes)
	}
	if _, ok := sizes["unknown"]; ok {
		t.Fatalf("未知大小不应伪装为 0 字节: %#v", sizes)
	}
}

func TestOrderedDockerMountsUsesBindDeclarationOrder(t *testing.T) {
	item := dockerInspect{}
	item.Mounts = []dockerMount{
		{Type: "volume", Name: "data", Source: "/var/lib/docker/volumes/data/_data", Destination: "/var/lib/app"},
		{Type: "bind", Source: "/host/config", Destination: "/etc/app"},
		{Type: "tmpfs", Destination: "/run"},
	}
	item.HostConfig.Binds = []string{"/host/config:/etc/app:ro", "data:/var/lib/app:rw"}
	ordered := orderedDockerMounts(item)
	if len(ordered) != 3 || ordered[0].Destination != "/etc/app" || ordered[1].Destination != "/var/lib/app" || ordered[2].Destination != "/run" {
		t.Fatalf("挂载顺序错误: %#v", ordered)
	}
}

func TestParseDUSize(t *testing.T) {
	if size, ok := parseDUSize([]byte("13225536\t/var/lib/dagger\n")); !ok || size != 13_542_948_864 {
		t.Fatalf("du 大小解析错误: size=%d ok=%v", size, ok)
	}
	if _, ok := parseDUSize([]byte("invalid")); ok {
		t.Fatal("无效 du 输出不应被接受")
	}
}

func TestServiceResourceValidationRejectsUnsafeValues(t *testing.T) {
	if validContainerID("abc; rm -rf /") || validUnitName("nginx.service;id") {
		t.Fatal("unsafe identifiers must be rejected")
	}
	if !validContainerID("0123456789abcdef") || !validUnitName("nginx.service") {
		t.Fatal("valid identifiers were rejected")
	}
}

func TestRemoteCommandLinePrependsResolvedPath(t *testing.T) {
	service := &Service{ctx: context.Background(), remoteEnv: map[string]RemoteCommandEnv{}}
	source := TargetSource{ID: "ssh:p1", Kind: "ssh", SSHHost: "box", SSHUsername: "igcdc", SSHPort: 22}
	service.remoteEnv[remoteEnvKey(source)] = RemoteCommandEnv{
		Path:     "/home/igcdc/.nvm/versions/node/v22.13.1/bin:/usr/bin",
		Commands: map[string]bool{"pm2": true},
		Resolved: time.Now(),
	}
	line, label, err := service.remoteCommandLine(context.Background(), source, "pm2", []string{"jlist"})
	if err != nil {
		t.Fatalf("解析命令失败: %v", err)
	}
	if label != "pm2" {
		t.Fatalf("错误信息命令名应为 pm2: %q", label)
	}
	if want := "PATH='/home/igcdc/.nvm/versions/node/v22.13.1/bin:/usr/bin' 'pm2' 'jlist'"; line != want {
		t.Fatalf("命令串 = %q, 期望 %q", line, want)
	}
}

func TestRemoteCommandLineReportsMissingCommand(t *testing.T) {
	service := &Service{ctx: context.Background(), remoteEnv: map[string]RemoteCommandEnv{}}
	source := TargetSource{ID: "ssh:p1", Kind: "ssh", SSHHost: "box", SSHUsername: "igcdc", SSHPort: 22}
	service.remoteEnv[remoteEnvKey(source)] = RemoteCommandEnv{
		Path:     "/usr/bin",
		Commands: map[string]bool{"pm2": false},
		Resolved: time.Now(),
	}
	_, _, err := service.remoteCommandLine(context.Background(), source, "pm2", []string{"jlist"})
	if err == nil || err.Error() != "errors.service.remoteCommandMissing" {
		t.Fatalf("命令缺失时应给出明确错误: %v", err)
	}
}

func TestRemoteCommandLineFallsBackWhenProbeFails(t *testing.T) {
	service := &Service{ctx: context.Background(), remoteEnv: map[string]RemoteCommandEnv{}}
	source := TargetSource{ID: "ssh:p1", Kind: "ssh", SSHHost: "box"}
	line, label, err := service.remoteCommandLine(context.Background(), source, "pm2", []string{"jlist"})
	if err != nil {
		t.Fatalf("探测失败不应阻断命令: %v", err)
	}
	if label != "pm2" || line != "'pm2' 'jlist'" {
		t.Fatalf("应退回裸命令: line=%q label=%q", line, label)
	}
}
