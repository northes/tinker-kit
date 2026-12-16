package ssh

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/crypto/ssh"
)

var (
	depsMu                 sync.RWMutex
	appDataDirProvider     = defaultAppDataDir
	hostKeyPromptEmitter   func(name string, payload any) bool
	SSHConfigCommand       = func(ctx context.Context, alias string) *exec.Cmd { return exec.CommandContext(ctx, "ssh", "-G", alias) }
)

func defaultAppDataDir() string {
	dir, err := os.UserConfigDir()
	if err != nil || strings.TrimSpace(dir) == "" {
		return os.TempDir()
	}
	return filepath.Join(dir, "TinkerKit")
}

// SetAppDataDirProvider 注入应用数据目录获取函数（用于存放 known_hosts）。
func SetAppDataDirProvider(fn func() string) {
	depsMu.Lock()
	defer depsMu.Unlock()
	if fn != nil {
		appDataDirProvider = fn
	} else {
		appDataDirProvider = defaultAppDataDir
	}
}

func appDataDir() string {
	depsMu.RLock()
	fn := appDataDirProvider
	depsMu.RUnlock()
	return fn()
}

// SetHostKeyPromptEmitter 注入主机指纹确认弹窗事件发送函数。
// 返回 true 表示发送失败或未发送。
func SetHostKeyPromptEmitter(fn func(name string, payload any) bool) {
	depsMu.Lock()
	defer depsMu.Unlock()
	hostKeyPromptEmitter = fn
}

func emitHostKeyPrompt(name string, payload any) bool {
	depsMu.RLock()
	fn := hostKeyPromptEmitter
	depsMu.RUnlock()
	if fn == nil {
		return true
	}
	return fn(name, payload)
}

// CloseClient 安全关闭 SSH 客户端连接。
func CloseClient(client *ssh.Client) {
	if client != nil {
		_ = client.Close()
	}
}

func validConfigValue(value string, maxLength int) bool {
	if value == "" || len(value) > maxLength {
		return false
	}
	for _, r := range value {
		if r == '\x00' || r == '\n' || r == '\r' || r == '\t' || r == ' ' || r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func validTextValue(value string, maxLength int) bool {
	if value == "" || len(value) > maxLength {
		return false
	}
	for _, r := range value {
		if r == '\x00' || r == '\n' || r == '\r' || r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func validSSHHost(host string) bool {
	if !validConfigValue(host, 255) || strings.HasPrefix(host, "-") {
		return false
	}
	for _, r := range host {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || strings.ContainsRune(".-:_[]", r) {
			continue
		}
		return false
	}
	return true
}

func validSecretValue(value string, maxLength int) bool {
	if len(value) > maxLength {
		return false
	}
	return !strings.ContainsRune(value, '\x00')
}

func validPathValue(path string, maxLength int) bool {
	if path == "" || len(path) > maxLength {
		return false
	}
	for _, r := range path {
		if r == '\x00' || r == '\n' || r == '\r' || r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}
