package image

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"path/filepath"
	"strings"
)

type fallbackLocalizedError struct {
	Key    string         `json:"key"`
	Params map[string]any `json:"params,omitempty"`
	Detail string         `json:"detail,omitempty"`
	cause  error
}

func (e *fallbackLocalizedError) Error() string {
	data, err := json.Marshal(e)
	if err != nil {
		return e.Key
	}
	return string(data)
}

func (e *fallbackLocalizedError) Unwrap() error { return e.cause }

// LocalizedParts 返回本地化错误的字段，供根包 facade 还原为根包 localizedError。
func (e *fallbackLocalizedError) LocalizedParts() (key string, params map[string]any, detail string, cause error) {
	return e.Key, e.Params, e.Detail, e.cause
}

// userError 等包级函数供不持有 *Service 的纯工具函数使用，序列化格式与根包 localizedError 完全一致。
func userError(key string) error {
	return &fallbackLocalizedError{Key: key}
}

func userErrorParams(key string, params map[string]any) error {
	return &fallbackLocalizedError{Key: key, Params: params}
}

func userErrorCause(key string, cause error) error {
	e := &fallbackLocalizedError{Key: key, cause: cause}
	if cause != nil {
		e.Detail = cause.Error()
	}
	return e
}

func userErrorParamsCause(key string, params map[string]any, cause error) error {
	e := &fallbackLocalizedError{Key: key, Params: params, cause: cause}
	if cause != nil {
		e.Detail = cause.Error()
	}
	return e
}

func shellQuote(value string) string { return defaultShellQuote(value) }
func shellJoin(args []string) string { return defaultShellJoin(args) }

func (s *Service) userError(key string) error {
	if s != nil && s.deps.UserError != nil {
		return s.deps.UserError(key)
	}
	return &fallbackLocalizedError{Key: key}
}

func (s *Service) userErrorCause(key string, cause error) error {
	if s != nil && s.deps.UserErrorCause != nil {
		return s.deps.UserErrorCause(key, cause)
	}
	e := &fallbackLocalizedError{Key: key, cause: cause}
	if cause != nil {
		e.Detail = cause.Error()
	}
	return e
}

func (s *Service) userErrorParams(key string, params map[string]any) error {
	if s != nil && s.deps.UserErrorParams != nil {
		return s.deps.UserErrorParams(key, params)
	}
	return &fallbackLocalizedError{Key: key, Params: params}
}

func (s *Service) userErrorParamsCause(key string, params map[string]any, cause error) error {
	if s != nil && s.deps.UserErrorParamsCause != nil {
		return s.deps.UserErrorParamsCause(key, params, cause)
	}
	e := &fallbackLocalizedError{Key: key, Params: params, cause: cause}
	if cause != nil {
		e.Detail = cause.Error()
	}
	return e
}

// localizedErrorKey 提取错误中的本地化 key，兼容根包注入的 localizedError 与包内 fallback。
func localizedErrorKey(err error) string {
	if err == nil {
		return ""
	}
	var fb *fallbackLocalizedError
	if errors.As(err, &fb) {
		return fb.Key
	}
	for current := err; current != nil; current = errors.Unwrap(current) {
		var payload struct {
			Key string `json:"key"`
		}
		if json.Unmarshal([]byte(current.Error()), &payload) == nil && payload.Key != "" {
			return payload.Key
		}
	}
	return ""
}

func defaultShellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}

func defaultShellJoin(args []string) string {
	quoted := make([]string, 0, len(args))
	for _, arg := range args {
		quoted = append(quoted, defaultShellQuote(arg))
	}
	return strings.Join(quoted, " ")
}

func (s *Service) shellQuote(value string) string {
	if s != nil && s.deps.ShellQuote != nil {
		return s.deps.ShellQuote(value)
	}
	return defaultShellQuote(value)
}

func (s *Service) shellJoin(args []string) string {
	if s != nil && s.deps.ShellJoin != nil {
		return s.deps.ShellJoin(args)
	}
	return defaultShellJoin(args)
}

func (s *Service) hasConfig() bool {
	return s != nil && s.deps.HasConfig != nil && s.deps.HasConfig()
}

func (s *Service) getConfig() ConfigSnapshot {
	if s != nil && s.deps.GetConfig != nil {
		return s.deps.GetConfig()
	}
	return ConfigSnapshot{}
}

func (s *Service) normalizeRegistryURL(raw string) (string, bool) {
	if s != nil && s.deps.NormalizeRegistryURL != nil {
		return s.deps.NormalizeRegistryURL(raw)
	}
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", false
	}
	return trimmed, true
}

func (s *Service) buildRemoteEnvProbeScript(commandNames []string) string {
	if s != nil && s.deps.BuildRemoteEnvProbeScript != nil {
		return s.deps.BuildRemoteEnvProbeScript(commandNames)
	}
	return "PATH=\"$PATH:/usr/local/bin:/opt/homebrew/bin\"; printf '__TK_PATH__ %s\\n' \"$PATH\"; command -v docker >/dev/null 2>&1 && printf '__TK_CMD_FOUND__ docker\\n'\n"
}

func (s *Service) probeRemoteCommandEnvWithRunner(ctx context.Context, script string, run func(context.Context, string, ...string) ([]byte, error)) (RemoteCommandEnv, error) {
	if s != nil && s.deps.ProbeRemoteCommandEnvWithRunner != nil {
		return s.deps.ProbeRemoteCommandEnvWithRunner(ctx, script, run)
	}
	var lastErr error
	for _, sh := range []string{"bash", "zsh", "sh"} {
		if err := ctx.Err(); err != nil {
			return RemoteCommandEnv{}, err
		}
		out, err := run(ctx, sh, "-lc", script)
		if err != nil {
			lastErr = err
			continue
		}
		env := RemoteCommandEnv{Commands: map[string]bool{}, CommandPaths: map[string]string{}}
		for _, line := range strings.Split(string(out), "\n") {
			line = strings.TrimSpace(line)
			if rest, ok := strings.CutPrefix(line, "__TK_PATH__ "); ok {
				env.Path = strings.TrimSpace(rest)
			} else if rest, ok := strings.CutPrefix(line, "__TK_CWD__ "); ok {
				env.Cwd = rest
			} else if rest, ok := strings.CutPrefix(line, "__TK_CMD__ "); ok {
				name, cmdPath, _ := strings.Cut(rest, " ")
				if name != "" {
					env.CommandPaths[name] = strings.TrimSpace(cmdPath)
					env.Commands[name] = env.CommandPaths[name] != ""
				}
			}
		}
		if env.Path != "" {
			return env, nil
		}
		lastErr = userError("errors.image.remoteEnvProbeFailed")
	}
	if lastErr != nil {
		return RemoteCommandEnv{}, lastErr
	}
	return RemoteCommandEnv{}, s.userError("errors.image.sshUnsupported")
}

func (s *Service) runAuthenticatedSSH(ctx context.Context, source ImageSource, command, language string, args ...string) ([]byte, error) {
	if s != nil && s.deps.RunAuthenticatedSSH != nil {
		return s.deps.RunAuthenticatedSSH(ctx, source, command, language, args...)
	}
	return nil, s.userError("errors.image.sshUnsupported")
}

func (s *Service) runAuthenticatedSSHInputLine(ctx context.Context, source ImageSource, label, language string, src io.Reader, commandLine string) error {
	if s != nil && s.deps.RunAuthenticatedSSHInputLine != nil {
		return s.deps.RunAuthenticatedSSHInputLine(ctx, source, label, language, src, commandLine)
	}
	return s.userError("errors.image.sshUnsupported")
}

func (s *Service) runAuthenticatedSSHWritersLine(ctx context.Context, source ImageSource, label, language, commandLine string, stdin io.Reader, stdout, stderr io.Writer) error {
	if s != nil && s.deps.RunAuthenticatedSSHWritersLine != nil {
		return s.deps.RunAuthenticatedSSHWritersLine(ctx, source, label, language, commandLine, stdin, stdout, stderr)
	}
	return s.userError("errors.image.sshUnsupported")
}

func (s *Service) runAuthenticatedSSHLineCapture(ctx context.Context, source ImageSource, label, language, commandLine string, stdin io.Reader) ([]byte, []byte, error) {
	if s != nil && s.deps.RunAuthenticatedSSHLineCapture != nil {
		return s.deps.RunAuthenticatedSSHLineCapture(ctx, source, label, language, commandLine, stdin)
	}
	return nil, nil, s.userError("errors.image.sshUnsupported")
}

func (s *Service) acquireTaskSlot(ctx context.Context, taskID string) (func(), bool) {
	if s == nil || s.deps.AcquireTaskSlot == nil {
		return func() {}, true
	}
	release, err := s.deps.AcquireTaskSlot(ctx)
	if err != nil {
		s.updateTask(taskID, func(task *imageTaskState) {
			task.Status, task.Stage, task.cancel = imageTaskCanceled, imageTaskCanceled, nil
		})
		return nil, false
	}
	if release == nil {
		release = func() {}
	}
	return release, true
}

func (s *Service) emitEvent(name string, data any) {
	if s != nil && s.deps.EmitEvent != nil {
		s.deps.EmitEvent(name, data)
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

func imageSourceIdentifier(source ImageSource) string {
	if name := strings.TrimSpace(source.Name); name != "" {
		return name
	}
	if id := strings.TrimSpace(source.ID); id != "" {
		return id
	}
	return strings.TrimSpace(source.Kind)
}

func remoteCommandLabel(cliPath string) string {
	name := filepath.Base(strings.TrimSpace(cliPath))
	if name != "" && name != "." && name != string(filepath.Separator) {
		return name
	}
	return strings.TrimSpace(cliPath)
}

func waitWithCommandInput(src io.Reader, input io.WriteCloser, wait func() error) error {
	done := make(chan error, 1)
	go func() {
		_, err := io.Copy(input, src)
		_ = input.Close()
		done <- err
	}()
	err := wait()
	if closer, ok := src.(io.Closer); ok {
		_ = closer.Close()
	}
	copyErr := <-done
	if err != nil {
		return err
	}
	return copyErr
}

func normalizeRegistryURL(raw string) (string, bool) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", false
	}
	return trimmed, true
}
