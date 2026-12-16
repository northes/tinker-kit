package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDeleteSSHProfileLeavesDanglingReferences(t *testing.T) {
	profile := SSHProfile{ID: "profile-1", Name: "生产", Host: "prod.example.com", Username: "deploy", Password: "secret"}
	service := &ConfigService{
		path: filepath.Join(t.TempDir(), "config.json"),
		cfg: normalizeConfig(Config{
			ImageSources: []ImageSource{
				{ID: localImageSourceID, Name: "本机", Kind: "local"},
				{ID: "images", Name: "生产镜像", Kind: "ssh", SSHProfileID: profile.ID},
			},
			SSHProfiles: []SSHProfile{profile},
			FileSources: []FileSource{{ID: "files", Name: "生产文件", SSHProfileID: profile.ID}},
		}),
	}
	if err := service.DeleteSSHProfile(profile.ID); err != nil {
		t.Fatalf("删除被引用的 SSH 配置不应失败: %v", err)
	}
	got := service.Get()
	if len(got.SSHProfiles) != 0 {
		t.Fatalf("SSH 配置未删除: %#v", got.SSHProfiles)
	}
	if got.ImageSources[1].SSHProfileID != profile.ID || got.FileSources[0].SSHProfileID != profile.ID {
		t.Fatalf("删除配置时不应清理工具引用: %#v %#v", got.ImageSources, got.FileSources)
	}
}

func TestSaveFileSourcesRequiresGlobalSSHProfile(t *testing.T) {
	profile := SSHProfile{ID: "profile-1", Name: "生产", Host: "prod.example.com", Username: "deploy", Password: "secret"}
	config := &ConfigService{
		path: filepath.Join(t.TempDir(), "config.json"),
		cfg:  normalizeConfig(Config{SSHProfiles: []SSHProfile{profile}}),
	}
	service := &FileService{config: config}
	if err := service.SaveFileSources([]FileSource{{ID: "files", Name: "生产文件", SSHProfileID: profile.ID}}); err != nil {
		t.Fatalf("有效的全局 SSH 配置引用不应失败: %v", err)
	}
	if err := service.SaveFileSources([]FileSource{{ID: "missing", Name: "失效文件", SSHProfileID: "does-not-exist"}}); err == nil {
		t.Fatal("文件源引用不存在的全局 SSH 配置时应失败")
	}
	if len(service.GetFileSources()) != 1 {
		t.Fatalf("文件源列表异常: %#v", service.GetFileSources())
	}
	if _, err := os.Stat(config.path); err != nil {
		t.Fatalf("保存文件源后配置文件不存在: %v", err)
	}
}

func TestSaveImageSourcesUsesProfileReferencesAtomically(t *testing.T) {
	profile := SSHProfile{ID: "profile-1", Name: "生产", Host: "prod.example.com", Username: "deploy", Password: "secret"}
	service := &ConfigService{
		path: filepath.Join(t.TempDir(), "config.json"),
		cfg:  normalizeConfig(Config{SSHProfiles: []SSHProfile{profile}}),
	}
	if err := service.SaveImageSources("/custom/docker", []ImageSource{
		{ID: localImageSourceID, Name: "本机", Kind: "local"},
		{ID: "remote", Name: "生产", Kind: "ssh", SSHProfileID: profile.ID},
	}); err != nil {
		t.Fatalf("有效镜像来源保存失败: %v", err)
	}
	got := service.Get()
	if got.DockerCLIPath != "/custom/docker" || got.ImageSources[1].SSHProfileID != profile.ID {
		t.Fatalf("镜像来源未保存为全局 SSH 配置引用: %#v", got)
	}
	if got.ImageSources[1].SSHHost != "" || got.ImageSources[1].SSHPassword != "" {
		t.Fatalf("镜像来源不应保存内嵌 SSH 凭据: %#v", got.ImageSources[1])
	}
	if err := service.SaveImageSources("docker", []ImageSource{
		{ID: localImageSourceID, Name: "本机", Kind: "local"},
		{ID: "remote", Name: "失效", Kind: "ssh", SSHProfileID: "missing"},
	}); err == nil {
		t.Fatal("镜像来源引用不存在的全局 SSH 配置时应失败")
	}
}
