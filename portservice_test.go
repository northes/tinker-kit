package main

import (
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestResetConfigStopsPortForwardsFromReplacedConfig(t *testing.T) {
	cfg := defaultConfig()
	cfg.SSHProfiles = []SSHProfile{{ID: "profile", Name: "Host", Origin: "manual", Host: "host", Username: "user", Password: "secret", Port: 22}}
	cfg.PortSources = []PortSource{{ID: "remote", Name: "Host", Kind: "ssh", SSHProfileID: "profile"}}
	cfg.PortForwards = []PortForwardConfig{{ID: "forward", SourceID: "remote", Direction: "local", ListenHost: "127.0.0.1", ListenPort: 8080, TargetHost: "127.0.0.1", TargetPort: 80}}
	config := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(cfg)}
	service := NewPortService(config)
	ctx, cancel := service.core.RegisterTestTunnel(cfg.PortForwards[0], "profile")
	defer cancel()

	if _, err := config.ResetConfig(); err != nil {
		t.Fatalf("ResetConfig() error = %v", err)
	}
	select {
	case <-ctx.Done():
	default:
		t.Fatal("reset left the old port-forward tunnel running")
	}
	if count := service.core.TunnelCount(); count != 0 {
		t.Fatalf("reset retained stale tunnels: %d", count)
	}
}

// 拖动排序只改变定义顺序：未出现的 ID 不能丢，顺序要落库。
func TestReorderForwardsPersistsOrderWithoutDroppingDefinitions(t *testing.T) {
	cfg := defaultConfig()
	cfg.PortForwards = []PortForwardConfig{
		{ID: "a", SourceID: "remote", Direction: "local", ListenPort: 8080, TargetPort: 80},
		{ID: "b", SourceID: "remote", Direction: "local", ListenPort: 8081, TargetPort: 80},
		{ID: "c", SourceID: "remote", Direction: "local", ListenPort: 8082, TargetPort: 80},
	}
	config := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(cfg)}
	service := NewPortService(config)

	if err := service.ReorderForwards([]string{"c", "unknown", "a"}); err != nil {
		t.Fatalf("ReorderForwards() error = %v", err)
	}
	ids := make([]string, 0, 3)
	for _, forward := range config.Get().PortForwards {
		ids = append(ids, forward.ID)
	}
	if got, want := strings.Join(ids, ","), "c,a,b"; got != want {
		t.Fatalf("forward order after reorder = %q, want %q", got, want)
	}
}

func TestSaveForwardSourcesKeepsLocalAndRejectsInvalid(t *testing.T) {
	profile := SSHProfile{ID: "profile", Name: "Host", Origin: "manual", Host: "host", Username: "user", Password: "secret", Port: 22}
	cfg := defaultConfig()
	cfg.SSHProfiles = []SSHProfile{profile}
	cfg.PortSources = []PortSource{
		{ID: "local", Name: "本机", Kind: "local"},
		{ID: "usage", Name: "Host", Kind: "ssh", SSHProfileID: "profile"},
	}
	config := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(cfg)}
	service := NewPortService(config)

	if err := service.SaveForwardSources([]PortSource{{
		ID: "fwd", Name: "profile", Kind: "ssh", SSHProfileID: "profile",
	}}); err != nil {
		t.Fatalf("保存转发来源失败: %v", err)
	}
	got := service.GetForwardSources()
	if len(got) != 2 || got[0].ID != "local" || got[0].Kind != "local" {
		t.Fatalf("省略本机时仍应保留本机: %#v", got)
	}
	if got[1].ID != "fwd" || got[1].Kind != "ssh" || got[1].Name != "Host" || got[1].SSHProfileID != "profile" {
		t.Fatalf("名称应回退到 SSH 配置名: %#v", got[1])
	}
	usage := service.GetPortSources()
	if len(usage) != 2 || usage[1].ID != "usage" {
		t.Fatalf("保存转发来源不应改动占用来源: %#v", usage)
	}

	before := service.GetForwardSources()
	invalid := [][]PortSource{
		{{ID: "bad", Name: "", Kind: "ssh", SSHProfileID: "profile"}},
		{{ID: "bad", Name: "Host", Kind: "ssh", SSHProfileID: "missing"}},
		{
			{ID: "fwd", Name: "Host", Kind: "ssh", SSHProfileID: "profile"},
			{ID: "fwd", Name: "Again", Kind: "ssh", SSHProfileID: "profile"},
		},
		{{ID: "bad id", Name: "Host", Kind: "ssh", SSHProfileID: "profile"}},
	}
	for _, sources := range invalid {
		if err := service.SaveForwardSources(sources); err == nil {
			t.Fatalf("非法转发来源应拒绝: %#v", sources)
		}
		if !reflect.DeepEqual(service.GetForwardSources(), before) {
			t.Fatalf("拒绝非法项后转发来源不应变化: %#v", service.GetForwardSources())
		}
	}
}

func TestUsageSourceChangeKeepsTunnelsAndForwardSourceChangeStopsThem(t *testing.T) {
	profile := SSHProfile{ID: "profile", Name: "Host", Origin: "manual", Host: "host", Username: "user", Password: "secret", Port: 22}
	cfg := defaultConfig()
	cfg.SSHProfiles = []SSHProfile{profile}
	cfg.PortSources = []PortSource{{ID: "local", Name: "本机", Kind: "local"}, {ID: "usage", Name: "Host", Kind: "ssh", SSHProfileID: "profile"}}
	cfg.PortForwardSources = []PortSource{{ID: "local", Name: "本机", Kind: "local"}, {ID: "fwd", Name: "Host", Kind: "ssh", SSHProfileID: "profile"}}
	cfg.PortForwards = []PortForwardConfig{
		{ID: "keep", SourceID: "fwd", Direction: "local", ListenHost: "127.0.0.1", ListenPort: 8080, TargetHost: "127.0.0.1", TargetPort: 80},
		{ID: "changed", SourceID: "fwd", Direction: "local", ListenHost: "127.0.0.1", ListenPort: 8081, TargetHost: "127.0.0.1", TargetPort: 80},
	}
	config := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(cfg)}
	service := NewPortService(config)
	definitions := config.Get().PortForwards
	keepCtx, keepCancel := service.core.RegisterTestTunnel(definitions[0], profile.ID)
	defer keepCancel()
	changedCtx, changedCancel := service.core.RegisterTestTunnel(definitions[1], profile.ID)
	defer changedCancel()

	if err := config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		cfg.PortSources = append(cfg.PortSources, PortSource{ID: "usage-2", Name: "Host", Kind: "ssh", SSHProfileID: "profile"})
		return nil
	}); err != nil {
		t.Fatalf("更新占用来源失败: %v", err)
	}
	select {
	case <-keepCtx.Done():
		t.Fatal("占用来源变化不应停掉转发隧道")
	default:
	}

	if err := config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		for index := range cfg.PortForwards {
			if cfg.PortForwards[index].ID == "changed" {
				cfg.PortForwards[index].ListenPort = 9090
			}
		}
		return nil
	}); err != nil {
		t.Fatalf("更新转发定义失败: %v", err)
	}
	select {
	case <-keepCtx.Done():
		t.Fatal("只改一条转发不应停掉其它隧道")
	default:
	}
	select {
	case <-changedCtx.Done():
	default:
		t.Fatal("被改写的转发隧道应停掉")
	}

	if err := config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		cfg.PortForwardSources = []PortSource{{ID: "local", Name: "本机", Kind: "local"}}
		return nil
	}); err != nil {
		t.Fatalf("更新转发来源失败: %v", err)
	}
	select {
	case <-keepCtx.Done():
	default:
		t.Fatal("转发来源变化应停掉全部隧道")
	}
}

func TestSaveColumnWidthsKeepsOtherHostsAndForwards(t *testing.T) {
	cfg := defaultConfig()
	cfg.SSHProfiles = []SSHProfile{{ID: "profile", Name: "Host", Origin: "manual", Host: "host", Username: "user", Password: "secret", Port: 22}}
	cfg.PortSources = []PortSource{
		{ID: "local", Name: "本机", Kind: "local"},
		{ID: "port:remote", Name: "Host", Kind: "ssh", SSHProfileID: "profile"},
	}
	config := &ConfigService{path: filepath.Join(t.TempDir(), "config.json"), cfg: normalizeConfig(cfg)}
	service := NewPortService(config)

	if err := service.SaveColumnWidths(PortColumnWidths{Ports: map[string][]int{"local": {80, 90}}, Forwards: []int{170, 150}}); err != nil {
		t.Fatalf("SaveColumnWidths() error = %v", err)
	}
	if err := service.SaveColumnWidths(PortColumnWidths{Ports: map[string][]int{"port:remote": {120}, "port:gone": {140}}}); err != nil {
		t.Fatalf("SaveColumnWidths() error = %v", err)
	}
	got := service.GetColumnWidths()
	if len(got.Ports["local"]) != 2 || got.Ports["local"][0] != 80 {
		t.Fatalf("existing host widths must be kept: %+v", got.Ports)
	}
	if len(got.Ports["port:remote"]) != 1 || got.Ports["port:remote"][0] != 120 {
		t.Fatalf("new host widths must be saved: %+v", got.Ports)
	}
	if _, ok := got.Ports["port:gone"]; ok {
		t.Fatalf("widths of unknown hosts must be dropped: %+v", got.Ports)
	}
	if len(got.Forwards) != 2 || got.Forwards[0] != 170 {
		t.Fatalf("forward widths must survive host-only saves: %+v", got.Forwards)
	}
}
