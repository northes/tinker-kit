package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type ConfigService struct {
	mu       sync.Mutex
	path     string
	cfg      Config
	onChange func(Config)
}

func NewConfigService() *ConfigService {
	cfg := defaultConfig()
	path := configPath()
	if b, err := os.ReadFile(path); err == nil {
		if unmarshalErr := json.Unmarshal(b, &cfg); unmarshalErr != nil {
			backupPath := fmt.Sprintf("%s.corrupt-%s", path, time.Now().Format("20060102150405"))
			if writeErr := writeConfigAtomically(backupPath, b); writeErr != nil {
				log.Printf("[config] failed to parse %s (%v); backup failed (%v)", path, unmarshalErr, writeErr)
			} else {
				log.Printf("[config] failed to parse %s (%v); backed up to %s", path, unmarshalErr, backupPath)
			}
			cfg = defaultConfig()
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		log.Printf("[config] failed to read %s (%v); using default config in memory", path, err)
	}
	cfg = normalizeConfig(cfg)
	return &ConfigService{path: path, cfg: cfg}
}

func (s *ConfigService) ServiceName() string { return "ConfigService" }
func (s *ConfigService) GetAppName() string  { return appName }
func (s *ConfigService) Get() Config {
	s.mu.Lock()
	defer s.mu.Unlock()
	return cloneConfig(s.cfg)
}

// IsAutostartEnabled 返回当前平台是否已将 TinkerKit 登记为登录时启动。
func (s *ConfigService) IsAutostartEnabled() (bool, error) {
	app := application.Get()
	if app == nil || app.Autostart == nil {
		return false, userError("errors.common.notInitialized")
	}
	return app.Autostart.IsEnabled()
}

// SetAutostart 为当前用户登记或移除 TinkerKit 的登录启动项。
func (s *ConfigService) SetAutostart(enabled bool) error {
	app := application.Get()
	if app == nil || app.Autostart == nil {
		return userError("errors.common.notInitialized")
	}
	if enabled {
		return app.Autostart.Enable()
	}
	return app.Autostart.Disable()
}

// SetTaskSettings 更新后台任务调度与通知设置，并返回规范化后的应用配置。
func (s *ConfigService) SetTaskSettings(taskConcurrency, chunkConcurrency int, notificationMode string) (Config, error) {
	s.mu.Lock()
	cfg := s.cfg
	cfg.TaskConcurrency = taskConcurrency
	cfg.TaskChunkConcurrency = chunkConcurrency
	cfg.TaskNotificationMode = notificationMode
	cfg = normalizeConfig(cfg)
	b, err := marshalConfig(cfg)
	if err == nil {
		err = writeConfigAtomically(s.path, b)
	}
	if err != nil {
		s.mu.Unlock()
		return Config{}, err
	}
	s.cfg = cfg
	onChange := s.onChange
	s.mu.Unlock()
	if onChange != nil {
		onChange(cfg)
	}
	return cfg, nil
}

func (s *ConfigService) setOnChange(callback func(Config)) {
	s.mu.Lock()
	previous := s.onChange
	if previous == nil {
		s.onChange = callback
	} else if callback != nil {
		s.onChange = func(cfg Config) {
			previous(cfg)
			callback(cfg)
		}
	}
	s.mu.Unlock()
}

func (s *ConfigService) Save(cfg Config) error {
	s.mu.Lock()
	// SSH 配置和文件来源由各自的定向服务负责；保留内存值，避免设置页旧快照
	// 覆盖其他入口刚刚修改的配置或来源。
	cfg.SSHProfiles = copySSHProfiles(s.cfg.SSHProfiles)
	cfg.FileSources = copyFileSources(s.cfg.FileSources)
	cfg.ServiceTargets = copyServiceTargets(s.cfg.ServiceTargets)
	cfg.PortSources = append([]PortSource(nil), s.cfg.PortSources...)
	cfg.PortForwardSources = append([]PortSource(nil), s.cfg.PortForwardSources...)
	cfg.PortForwards = append([]PortForwardConfig(nil), s.cfg.PortForwards...)
	cfg.NetworkTestSources = append([]NetworkTestSource(nil), s.cfg.NetworkTestSources...)
	// 网络测试工具通过定向接口维护设置，避免设置页旧快照覆盖新值。
	cfg.NetworkTestSettings = s.cfg.NetworkTestSettings
	// 删除 SSH 配置后，工具引用可以暂时悬空；镜像/文件来源定向接口会在写入新引用前
	// 校验配置，而设置页快照仍应能保存无关设置，交由界面修复悬空来源。
	if err := validateConfigForSave(cfg, true); err != nil {
		s.mu.Unlock()
		return err
	}
	cfg = normalizeConfig(cfg)
	b, err := marshalConfig(cfg)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if err := writeConfigAtomically(s.path, b); err != nil {
		s.mu.Unlock()
		return err
	}
	s.cfg = cfg
	onChange := s.onChange
	s.mu.Unlock()
	if onChange != nil {
		onChange(cfg)
	}
	return nil
}

func writeConfigAtomically(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tinkerkit-config-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}()
	if err := tmp.Chmod(0o600); err != nil {
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	return nil
}

func (s *ConfigService) SaveBase64File(path string, data string) error {
	if path == "" {
		return errors.New("missing save path")
	}
	if comma := strings.IndexByte(data, ','); strings.HasPrefix(data, "data:") && comma >= 0 {
		data = data[comma+1:]
	}
	data = strings.Map(func(r rune) rune {
		switch r {
		case ' ', '\t', '\r', '\n':
			return -1
		case '-':
			return '+'
		case '_':
			return '/'
		default:
			return r
		}
	}, data)
	if rem := len(data) % 4; rem != 0 {
		data += strings.Repeat("=", 4-rem)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tinkerkit-save-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)
	reader := base64.NewDecoder(base64.StdEncoding, strings.NewReader(data))
	written, copyErr := io.Copy(tmp, io.LimitReader(reader, (100<<20)+1))
	closeErr := tmp.Close()
	if copyErr != nil {
		return copyErr
	}
	if closeErr != nil {
		return closeErr
	}
	if written > 100<<20 {
		return userError("errors.config.decodedFileTooLarge")
	}
	if err := os.Chmod(tmpPath, 0o600); err != nil {
		return err
	}
	return os.Rename(tmpPath, path)
}
