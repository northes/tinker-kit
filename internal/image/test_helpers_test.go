package image

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

const localImageSourceID = "local"

type ConfigService = testConfigStore

func defaultConfig() ConfigSnapshot {
	return ConfigSnapshot{
		Language:     "zh-CN",
		ImageSources: []ImageSource{{ID: localImageSourceID, Name: "本机", Kind: "local"}},
	}
}

func normalizeConfig(cfg ConfigSnapshot) ConfigSnapshot {
	if cfg.Language == "" {
		cfg.Language = "zh-CN"
	}
	hasLocal := false
	sources := make([]ImageSource, 0, len(cfg.ImageSources)+1)
	for _, src := range cfg.ImageSources {
		if src.ID == localImageSourceID || src.Kind == "local" {
			hasLocal = true
		}
		if len(src.RegistryRepositories) > 0 {
			seen := make(map[string]struct{}, len(src.RegistryRepositories))
			repos := make([]string, 0, len(src.RegistryRepositories))
			for _, repo := range src.RegistryRepositories {
				clean := strings.Trim(strings.TrimSpace(repo), "/")
				if clean == "" {
					continue
				}
				if _, ok := seen[clean]; ok {
					continue
				}
				seen[clean] = struct{}{}
				repos = append(repos, clean)
			}
			src.RegistryRepositories = repos
		}
		sources = append(sources, src)
	}
	if !hasLocal {
		sources = append([]ImageSource{{ID: localImageSourceID, Name: "本机", Kind: "local"}}, sources...)
	}
	cfg.ImageSources = sources
	return cfg
}

func stringSlicesEqual(a, b []string) bool {
	return slices.Equal(a, b)
}

type testTaskScheduler struct {
	sem chan struct{}
}

func newTaskScheduler(limit int) *testTaskScheduler {
	if limit <= 0 {
		limit = 1
	}
	return &testTaskScheduler{sem: make(chan struct{}, limit)}
}

func (s *testTaskScheduler) Acquire(ctx context.Context) (func(), error) {
	select {
	case s.sem <- struct{}{}:
		return func() { <-s.sem }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

type testConfigStore struct {
	mu       sync.RWMutex
	path     string
	cfg      ConfigSnapshot
	onChange []func()
}

func newTestConfigStore(cfg ConfigSnapshot) *testConfigStore {
	if cfg.Language == "" {
		cfg.Language = "zh-CN"
	}
	return &testConfigStore{cfg: cfg}
}

func (c *testConfigStore) Get() ConfigSnapshot {
	if c == nil {
		return ConfigSnapshot{}
	}
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.cfg
}

func (c *testConfigStore) Set(cfg ConfigSnapshot) {
	c.mu.Lock()
	c.cfg = cfg
	listeners := append([]func(){}, c.onChange...)
	c.mu.Unlock()
	for _, listener := range listeners {
		listener()
	}
}

func (c *testConfigStore) Save(cfg ConfigSnapshot) error {
	c.Set(cfg)
	return nil
}

func (c *testConfigStore) SaveImageSources(dockerCLIPath string, sources []ImageSource) error {
	cfg := c.Get()
	cfg.DockerCLIPath = dockerCLIPath
	cfg.ImageSources = sources
	c.Set(cfg)
	return nil
}

func localizedMessageKey(t *testing.T, msg string) string {
	t.Helper()
	var payload struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal([]byte(msg), &payload); err != nil {
		t.Fatalf("解析本地化错误失败 %q: %v", msg, err)
	}
	return payload.Key
}

func (c *testConfigStore) Deps() Dependencies {
	return Dependencies{
		HasConfig: func() bool { return c != nil },
		GetConfig: func() ConfigSnapshot { return c.Get() },
		OnConfigChange: func(fn func()) {
			if c == nil || fn == nil {
				return
			}
			c.mu.Lock()
			c.onChange = append(c.onChange, fn)
			c.mu.Unlock()
		},
		ValidateImageSource: func(source ImageSource) (ImageSource, error) {
			source.ID = strings.TrimSpace(source.ID)
			source.Name = strings.TrimSpace(source.Name)
			source.Kind = strings.TrimSpace(source.Kind)
			source.RegistryURL = strings.TrimSpace(source.RegistryURL)
			if source.Kind == "registry" {
				if _, ok := normalizeRegistryURL(source.RegistryURL); !ok {
					return ImageSource{}, userError("errors.image.registryURLInvalid")
				}
			}
			return source, nil
		},
		ResolveSSHProfile: func(source ImageSource, profile SSHProfile, profiles []SSHProfile) (ImageSource, error) {
			source.SSHHost = profile.Host
			source.SSHPort = profile.Port
			source.SSHUsername = profile.Username
			source.SSHPassword = profile.Password
			source.SSHPrivateKey = profile.PrivateKey
			source.SSHPrivateKeyPath = profile.PrivateKeyPath
			source.SSHKeyPassphrase = profile.KeyPassphrase
			return source, nil
		},
		NormalizeRegistryURL: normalizeRegistryURL,
		GetCacheDir: func() (string, error) {
			return filepath.Join(os.TempDir(), "tinkerkit-test-image-cache"), nil
		},
		ShellQuote: defaultShellQuote,
		ShellJoin:  defaultShellJoin,
		UserError:  userError,
		UserErrorCause:       userErrorCause,
		UserErrorParams:      userErrorParams,
		UserErrorParamsCause: userErrorParamsCause,
		BuildRemoteEnvProbeScript: func(commandNames []string) string {
			return "probe"
		},
		ProbeRemoteCommandEnvWithRunner: func(ctx context.Context, script string, run func(context.Context, string, ...string) ([]byte, error)) (RemoteCommandEnv, error) {
			out, err := run(ctx, "sh", "-lc", script)
			if err != nil {
				return RemoteCommandEnv{}, err
			}
			env := RemoteCommandEnv{Commands: map[string]bool{}, CommandPaths: map[string]string{}}
			for _, line := range strings.Split(string(out), "\n") {
				line = strings.TrimSpace(line)
				if rest, ok := strings.CutPrefix(line, "__TK_PATH__ "); ok {
					env.Path = strings.TrimSpace(rest)
					continue
				}
				if rest, ok := strings.CutPrefix(line, "__TK_CWD__ "); ok {
					env.Cwd = rest
					continue
				}
				if rest, ok := strings.CutPrefix(line, "__TK_CMD__ "); ok {
					name, cmdPath, _ := strings.Cut(rest, " ")
					if name != "" {
						env.CommandPaths[name] = strings.TrimSpace(cmdPath)
						env.Commands[name] = env.CommandPaths[name] != ""
					}
				}
			}
			if env.Path == "" {
				return RemoteCommandEnv{}, userError("errors.image.remoteEnvProbeFailed")
			}
			return env, nil
		},
	}
}

func newTestService(cfg *testConfigStore) *Service {
	if cfg == nil {
		return NewService(Dependencies{})
	}
	return NewService(cfg.Deps())
}

func newTestServiceWithRunner(cfg *testConfigStore, runner imageCommandRunner) *Service {
	s := newTestService(cfg)
	s.runner = runner
	return s
}
