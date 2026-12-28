package servicemanager

import (
	"context"
	"errors"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type Service struct {
	deps        Dependencies
	ctx         context.Context
	cancel      context.CancelFunc
	mu          sync.Mutex
	monitors    map[string]*logMonitorState
	remoteEnvMu sync.Mutex
	remoteEnv   map[string]RemoteCommandEnv
	emit        atomic.Pointer[func(string, any)]
	sequence    atomic.Uint64

	metricMu        sync.Mutex
	metricRunning   bool
	metricCtx       context.Context
	metricCancel    context.CancelFunc
	metricTargets   []string
	metricSequence  uint64
	metricPoints    []ServiceMetricTrendPoint
	metricRaw       map[string]serviceMetricRaw
	metricSnapshots map[string]ServiceMetricSnapshot

	composeMu    sync.Mutex
	composeCache map[string]composeCommand
}

func NewService(deps Dependencies) *Service {
	ctx, cancel := context.WithCancel(context.Background())
	return &Service{
		deps:            deps,
		ctx:             ctx,
		cancel:          cancel,
		monitors:        map[string]*logMonitorState{},
		remoteEnv:       map[string]RemoteCommandEnv{},
		metricRaw:       map[string]serviceMetricRaw{},
		metricSnapshots: map[string]ServiceMetricSnapshot{},
		composeCache:    map[string]composeCommand{},
	}
}

func (s *Service) SetEventEmitter(emit func(string, any)) {
	if s == nil {
		return
	}
	if emit == nil {
		s.emit.Store(nil)
		return
	}
	s.emit.Store(&emit)
}

func (s *Service) emitEvent(name string, payload any) {
	if s == nil {
		return
	}
	if emit := s.emit.Load(); emit != nil && *emit != nil {
		(*emit)(name, payload)
	}
}

func (s *Service) Start() {
	if s == nil {
		return
	}
	go func() {
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-s.ctx.Done():
				s.flushLogBatches()
				return
			case <-ticker.C:
				s.flushLogBatches()
			}
		}
	}()
}

func (s *Service) Shutdown() {
	if s != nil && s.cancel != nil {
		s.cancel()
	}
}

func (s *Service) userError(key string) error {
	if s != nil && s.deps.UserError != nil {
		return s.deps.UserError(key)
	}
	return errors.New(key)
}

func (s *Service) userErrorParams(key string, params map[string]any) error {
	if s != nil && s.deps.UserErrorParams != nil {
		return s.deps.UserErrorParams(key, params)
	}
	return errors.New(key)
}

func (s *Service) userErrorParamsCause(key string, params map[string]any, cause error) error {
	if s != nil && s.deps.UserErrorParamsCause != nil {
		return s.deps.UserErrorParamsCause(key, params, cause)
	}
	if cause != nil {
		return cause
	}
	return errors.New(key)
}

func (s *Service) shellQuote(value string) string {
	if s != nil && s.deps.ShellQuote != nil {
		return s.deps.ShellQuote(value)
	}
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

func (s *Service) shellJoin(args []string) string {
	if s != nil && s.deps.ShellJoin != nil {
		return s.deps.ShellJoin(args)
	}
	quoted := make([]string, len(args))
	for i, arg := range args {
		quoted[i] = s.shellQuote(arg)
	}
	return strings.Join(quoted, " ")
}

func CopyServiceTargets(items []ServiceTarget) []ServiceTarget {
	return append([]ServiceTarget(nil), items...)
}

// GetServiceTargets 返回配置中选择的目标主机，而不是全部 SSH 配置。
func (s *Service) GetServiceTargets() []ServiceTarget {
	if s == nil {
		return nil
	}
	if s.deps.GetServiceTargets != nil {
		return CopyServiceTargets(s.deps.GetServiceTargets())
	}
	if s.deps.DefaultServiceTargets != nil {
		return s.deps.DefaultServiceTargets()
	}
	return []ServiceTarget{{ID: "local", Name: "本机", Kind: "local"}}
}

// SaveServiceTargets 只持久化容器与服务工具选择的目标主机；SSH 凭据保存在
// ConfigService.SSHProfiles，目标仅引用配置 ID。
func (s *Service) SaveServiceTargets(targets []ServiceTarget) error {
	if s == nil || s.deps.SaveServiceTargets == nil {
		return s.userError("errors.common.configNotInitialized")
	}
	return s.deps.SaveServiceTargets(CopyServiceTargets(targets))
}

func (s *Service) targetSnapshot(id string) (ServiceTarget, TargetSource, string, error) {
	if s == nil || s.deps.ResolveTarget == nil {
		return ServiceTarget{}, TargetSource{}, "", s.userError("errors.service.targetNotFound")
	}
	return s.deps.ResolveTarget(id)
}

func (s *Service) run(ctx context.Context, source TargetSource, command string, args ...string) ([]byte, error) {
	if source.Kind == "local" {
		out, err := exec.CommandContext(ctx, command, args...).CombinedOutput()
		if err != nil {
			return out, s.userErrorParamsCause("errors.service.commandFailed", map[string]any{"command": command}, err)
		}
		return out, nil
	}
	name, label, err := s.remoteCommandLine(ctx, source, command, args)
	if err != nil {
		return nil, err
	}
	if s.deps.RunAuthenticatedSSHLine == nil {
		return nil, s.userError("errors.service.targetNotFound")
	}
	return s.deps.RunAuthenticatedSSHLine(ctx, source.Raw, label, "zh-CN", name)
}

// remoteCommandLine 返回远端命令的执行串与错误信息用的命令名。它会先用远端
// 登录 shell 解析出的 PATH 前置，使 nvm/volta 等仅存在于交互式 PATH 的命令
// 也能被找到；探测失败时退回裸命令，不因探测本身改变可用性。
func (s *Service) remoteCommandLine(ctx context.Context, source TargetSource, command string, args []string) (string, string, error) {
	env, ok := s.remoteCommandEnv(ctx, source)
	if !ok || env.Path == "" {
		return s.shellJoin(append([]string{command}, args...)), command, nil
	}
	if found, checked := env.Commands[command]; checked && !found {
		return "", "", s.userErrorParams("errors.service.remoteCommandMissing", map[string]any{"command": command})
	}
	return "PATH=" + s.shellQuote(env.Path) + " " + s.shellJoin(append([]string{command}, args...)), command, nil
}

// remoteEnvKey 用连接信息标识一次远端环境解析，SSH 配置变化时自动重新探测。
func remoteEnvKey(source TargetSource) string {
	return source.ID + "|" + source.SSHHost + "|" + source.SSHUsername + "|" + strconv.Itoa(source.SSHPort)
}

func (s *Service) remoteCommandEnv(ctx context.Context, source TargetSource) (RemoteCommandEnv, bool) {
	key := remoteEnvKey(source)
	s.remoteEnvMu.Lock()
	cached, ok := s.remoteEnv[key]
	s.remoteEnvMu.Unlock()
	if ok && time.Since(cached.Resolved) < remoteEnvTTL {
		return cached, true
	}
	if s.deps.ProbeRemoteCommandEnv == nil {
		return RemoteCommandEnv{}, false
	}
	probeCtx, cancel := context.WithTimeout(ctx, remoteEnvProbeTimeout)
	defer cancel()
	env, err := s.deps.ProbeRemoteCommandEnv(probeCtx, source.Raw, remoteCommandNames, "zh-CN")
	if err != nil {
		return RemoteCommandEnv{}, false
	}
	env.Resolved = time.Now()
	s.remoteEnvMu.Lock()
	s.remoteEnv[key] = env
	s.remoteEnvMu.Unlock()
	return env, true
}

// GetServiceInventory 的 ctx 来自 Wails 绑定调用；前端取消时会中断正在连接的
// Docker、PM2 与 systemd 查询，而不是继续占用 SSH 会话。
func (s *Service) GetServiceInventory(ctx context.Context, targetID string) ServiceInventory {
	target, source, dockerCLI, err := s.targetSnapshot(targetID)
	if err != nil {
		return ServiceInventory{Target: ServiceTarget{ID: targetID}, Docker: ServiceRuntimeStatus{Error: err.Error()}, PM2: ServiceRuntimeStatus{Error: err.Error()}, Systemd: ServiceRuntimeStatus{Error: err.Error()}}
	}
	// 各运行时独立查询，避免慢命令耗尽其他运行时的超时预算。
	result := ServiceInventory{Target: target, DockerGroups: []DockerComposeGroup{}, Containers: []DockerContainer{}, PM2Processes: []PM2Process{}, SystemUnits: []SystemdUnit{}}
	var wg sync.WaitGroup
	wg.Add(4)
	go func() {
		defer wg.Done()
		queryCtx, cancel := context.WithTimeout(ctx, serviceCommandTimeout)
		defer cancel()
		if containers, e := s.listContainers(queryCtx, source, dockerCLI); e != nil {
			result.Docker.Error = e.Error()
		} else {
			result.Docker.Available = true
			result.DockerGroups, result.Containers = groupDockerContainers(containers)
		}
	}()
	go func() {
		defer wg.Done()
		queryCtx, cancel := context.WithTimeout(ctx, serviceCommandTimeout)
		defer cancel()
		if processes, e := s.listPM2(queryCtx, source); e != nil {
			result.PM2.Error = e.Error()
		} else {
			result.PM2.Available = true
			result.PM2Processes = processes
		}
	}()
	var systemUnits, userUnits []SystemdUnit
	for _, scope := range []string{"system", "user"} {
		go func(scope string) {
			defer wg.Done()
			queryCtx, cancel := context.WithTimeout(ctx, serviceCommandTimeout)
			defer cancel()
			units, e := s.listSystemd(queryCtx, source, scope)
			status := ServiceRuntimeStatus{Available: e == nil}
			if e != nil {
				status.Error = e.Error()
			}
			if scope == "system" {
				result.SystemdSystem = status
				systemUnits = units
			} else {
				result.SystemdUser = status
				userUnits = units
			}
		}(scope)
	}
	wg.Wait()
	result.SystemUnits = append(systemUnits, userUnits...)
	result.Systemd.Available = result.SystemdSystem.Available || result.SystemdUser.Available
	result.Systemd.Error = strings.Join(nonEmptyServiceErrors(result.SystemdSystem.Error, result.SystemdUser.Error), "; ")
	return result
}

func nonEmptyServiceErrors(values ...string) []string {
	var result []string
	for _, value := range values {
		if value != "" {
			result = append(result, value)
		}
	}
	return result
}
