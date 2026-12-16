package main

import (
	"context"
	"io"
	"sort"
	"strings"
	"sync"

	"tinkerkit/internal/servicemanager"
)

type ServiceTarget = servicemanager.ServiceTarget
type ServiceRuntimeStatus = servicemanager.ServiceRuntimeStatus
type DockerContainer = servicemanager.DockerContainer
type DockerComposeGroup = servicemanager.DockerComposeGroup
type PM2Process = servicemanager.PM2Process
type SystemdUnit = servicemanager.SystemdUnit
type ServiceInventory = servicemanager.ServiceInventory
type ServiceResourceRef = servicemanager.ServiceResourceRef
type ServiceActionRequest = servicemanager.ServiceActionRequest
type ServiceActionItemResult = servicemanager.ServiceActionItemResult
type ServiceActionResult = servicemanager.ServiceActionResult
type DockerContainerDetail = servicemanager.DockerContainerDetail
type DockerContainerMountSize = servicemanager.DockerContainerMountSize
type DockerContainerSize = servicemanager.DockerContainerSize
type PM2ProcessDetail = servicemanager.PM2ProcessDetail
type SystemdUnitDetail = servicemanager.SystemdUnitDetail
type ServiceLogLine = servicemanager.ServiceLogLine
type LogMonitor = servicemanager.LogMonitor
type StartLogMonitorsRequest = servicemanager.StartLogMonitorsRequest
type ServiceLogFilter = servicemanager.ServiceLogFilter
type QueryLogBufferRequest = servicemanager.QueryLogBufferRequest
type ServiceLogSnapshot = servicemanager.ServiceLogSnapshot
type ServiceMetricAvailability = servicemanager.ServiceMetricAvailability
type ServiceMetricSample = servicemanager.ServiceMetricSample
type ServiceMetricSnapshot = servicemanager.ServiceMetricSnapshot
type ServiceMetricTrendPoint = servicemanager.ServiceMetricTrendPoint
type ServiceMetricTrend = servicemanager.ServiceMetricTrend

type logMonitorState struct {
	LogMonitor
	lines []ServiceLogLine
}

type ServiceManagerService struct {
	config   *ConfigService
	monitors map[string]*logMonitorState
	once     sync.Once
	impl     *servicemanager.Service
}

func NewServiceManagerService(config *ConfigService) *ServiceManagerService {
	s := &ServiceManagerService{config: config}
	s.ensureImpl()
	return s
}

func (s *ServiceManagerService) ensureImpl() *servicemanager.Service {
	if s == nil {
		return nil
	}
	s.once.Do(func() {
		if s.impl == nil {
			s.impl = servicemanager.NewService(buildServiceManagerDeps(s.config))
		}
	})
	return s.impl
}

func buildServiceManagerDeps(config *ConfigService) servicemanager.Dependencies {
	return servicemanager.Dependencies{
		DefaultServiceTargets: defaultServiceTargets,
		GetServiceTargets: func() []ServiceTarget {
			if config == nil {
				return defaultServiceTargets()
			}
			return copyServiceTargets(config.Get().ServiceTargets)
		},
		SaveServiceTargets: func(targets []ServiceTarget) error {
			return saveServiceTargetsToConfig(config, targets)
		},
		ResolveTarget: func(targetID string) (ServiceTarget, servicemanager.TargetSource, string, error) {
			return resolveServiceTarget(config, targetID)
		},
		UserError:            userError,
		UserErrorParams:      userErrorParams,
		UserErrorParamsCause: userErrorParamsCause,
		ShellQuote:           shellQuote,
		ShellJoin:            shellJoin,
		ProbeRemoteCommandEnv: func(ctx context.Context, rawSource any, commandNames []string, language string) (servicemanager.RemoteCommandEnv, error) {
			source, ok := rawSource.(ImageSource)
			if !ok {
				return servicemanager.RemoteCommandEnv{}, userError("errors.service.targetNotFound")
			}
			env, err := probeRemoteCommandEnv(ctx, source, commandNames, language)
			if err != nil {
				return servicemanager.RemoteCommandEnv{}, err
			}
			return servicemanager.RemoteCommandEnv{
				Path:     env.path,
				Commands: env.commands,
				Resolved: env.resolvedAt,
			}, nil
		},
		RunAuthenticatedSSHLine: func(ctx context.Context, rawSource any, label, language, commandLine string) ([]byte, error) {
			source, ok := rawSource.(ImageSource)
			if !ok {
				return nil, userError("errors.service.targetNotFound")
			}
			return runAuthenticatedSSHLine(ctx, source, label, language, commandLine)
		},
		RunAuthenticatedSSHStream: func(ctx context.Context, rawSource any, label, language, commandLine string, writer io.Writer) error {
			source, ok := rawSource.(ImageSource)
			if !ok {
				return userError("errors.service.targetNotFound")
			}
			return runAuthenticatedSSHCombinedLine(ctx, source, label, language, commandLine, writer)
		},
		ParseDockerImageSize: parseDockerImageSize,
		CompileLogExpression: func(f ServiceLogFilter) (func(ServiceLogLine) bool, []servicemanager.LogHighlightTerm, error) {
			pred, terms, err := compileLogExpression(f)
			if err != nil {
				return nil, nil, err
			}
			out := make([]servicemanager.LogHighlightTerm, len(terms))
			for i, term := range terms {
				out[i] = servicemanager.LogHighlightTerm{Value: term.value, Scopes: term.scopes}
			}
			return pred, out, nil
		},
		LogHighlightPattern: logHighlightPattern,
	}
}

func saveServiceTargetsToConfig(config *ConfigService, targets []ServiceTarget) error {
	if config == nil {
		return userError("errors.common.configNotInitialized")
	}
	targets = copyServiceTargets(targets)
	return config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		names := make(map[string]string, len(cfg.SSHProfiles))
		for _, profile := range cfg.SSHProfiles {
			names[profile.ID] = profile.Name
		}
		normalized := make([]ServiceTarget, 0, len(targets)+1)
		seen := make(map[string]bool, len(targets)+1)
		hasLocal := false
		for index, target := range targets {
			kind := strings.TrimSpace(strings.ToLower(target.Kind))
			if strings.TrimSpace(target.ID) == "local" || kind == "local" {
				if !hasLocal {
					normalized = append(normalized, defaultServiceTargets()[0])
					seen["local"] = true
					hasLocal = true
				}
				continue
			}
			if kind == "" {
				continue
			}
			if kind != "ssh" {
				return userErrorParams("errors.service.targetKindInvalid", map[string]any{"index": index + 1})
			}
			profileID := strings.TrimSpace(target.SSHProfileID)
			if profileID == "" && strings.HasPrefix(strings.TrimSpace(target.ID), "ssh:") {
				profileID = strings.TrimPrefix(strings.TrimSpace(target.ID), "ssh:")
			}
			if profileID == "" {
				return userErrorParams("errors.service.targetMissingSSH", map[string]any{"index": index + 1})
			}
			if _, ok := names[profileID]; !ok {
				known := make([]string, 0, len(names))
				for id := range names {
					known = append(known, id)
				}
				sort.Strings(known)
				return userErrorParams("errors.service.targetSSHProfileMissing", map[string]any{"index": index + 1, "profileID": profileID, "available": strings.Join(known, ", ")})
			}
			id := "ssh:" + profileID
			if seen[id] {
				continue
			}
			seen[id] = true
			name := strings.TrimSpace(target.Name)
			if name == "" {
				name = names[profileID]
			}
			if name == "" {
				name = profileID
			}
			if !validTextValue(name, 128) {
				return userErrorParams("errors.service.targetNameInvalid", map[string]any{"index": index + 1})
			}
			normalized = append(normalized, ServiceTarget{ID: id, Name: name, Kind: "ssh", SSHProfileID: profileID})
		}
		if !hasLocal {
			normalized = append([]ServiceTarget{defaultServiceTargets()[0]}, normalized...)
		}
		cfg.ServiceTargets = normalized
		return nil
	})
}

func resolveServiceTarget(config *ConfigService, id string) (ServiceTarget, servicemanager.TargetSource, string, error) {
	id = strings.TrimSpace(id)
	if id == "local" {
		cli := "docker"
		if config != nil && config.Get().DockerCLIPath != "" {
			cli = config.Get().DockerCLIPath
		}
		imgSource := ImageSource{ID: "local", Name: "本机", Kind: "local"}
		return ServiceTarget{ID: "local", Name: "本机", Kind: "local"}, servicemanager.TargetSource{
			ID:   imgSource.ID,
			Name: imgSource.Name,
			Kind: imgSource.Kind,
			Raw:  imgSource,
		}, cli, nil
	}
	if !strings.HasPrefix(id, "ssh:") || config == nil {
		return ServiceTarget{}, servicemanager.TargetSource{}, "", userError("errors.service.targetNotFound")
	}
	profileID := strings.TrimPrefix(id, "ssh:")
	for _, profile := range config.GetSSHProfiles() {
		if profile.ID != profileID {
			continue
		}
		source, err := imageSourceFromSSHProfile(ImageSource{ID: id, Name: profile.Name, Kind: "ssh", SSHProfileID: profile.ID}, profile, config.GetSSHProfiles())
		if err != nil {
			return ServiceTarget{}, servicemanager.TargetSource{}, "", err
		}
		return ServiceTarget{ID: id, Name: profile.Name, Kind: "ssh", SSHProfileID: profile.ID}, servicemanager.TargetSource{
			ID:          source.ID,
			Name:        source.Name,
			Kind:        source.Kind,
			SSHHost:     source.SSHHost,
			SSHPort:     source.SSHPort,
			SSHUsername: source.SSHUsername,
			Raw:         source,
		}, "docker", nil
	}
	return ServiceTarget{}, servicemanager.TargetSource{}, "", userError("errors.service.targetSSHProfileNotFound")
}

func copyServiceTargets(items []ServiceTarget) []ServiceTarget {
	return servicemanager.CopyServiceTargets(items)
}

func stripAnsiSequences(text string) string {
	return servicemanager.StripAnsiSequences(text)
}

func compileLogFilter(f ServiceLogFilter) (logPredicate, string, map[string]string, error) {
	return servicemanager.CompileLogFilter(f, buildServiceManagerDeps(nil))
}

func newLogFilter(f ServiceLogFilter) (func(ServiceLogLine) bool, error) {
	match, _, _, err := compileLogFilter(f)
	return match, err
}

func (s *ServiceManagerService) ServiceName() string { return "ServiceManagerService" }
func (s *ServiceManagerService) setEventEmitter(emit func(string, any)) {
	s.ensureImpl().SetEventEmitter(emit)
}
func (s *ServiceManagerService) start() {
	s.ensureImpl().Start()
}
func (s *ServiceManagerService) shutdown() {
	if s != nil && s.impl != nil {
		s.impl.Shutdown()
	}
}

func (s *ServiceManagerService) GetServiceTargets() []ServiceTarget {
	return s.ensureImpl().GetServiceTargets()
}

func (s *ServiceManagerService) SaveServiceTargets(targets []ServiceTarget) error {
	return s.ensureImpl().SaveServiceTargets(targets)
}

func (s *ServiceManagerService) GetServiceInventory(ctx context.Context, targetID string) ServiceInventory {
	return s.ensureImpl().GetServiceInventory(ctx, targetID)
}

func (s *ServiceManagerService) GetDockerContainerDetail(ctx context.Context, targetID, id string) (DockerContainerDetail, error) {
	return s.ensureImpl().GetDockerContainerDetail(ctx, targetID, id)
}

func (s *ServiceManagerService) GetDockerContainerSize(ctx context.Context, targetID, id string) (DockerContainerSize, error) {
	return s.ensureImpl().GetDockerContainerSize(ctx, targetID, id)
}

func (s *ServiceManagerService) GetPM2ProcessDetail(ctx context.Context, targetID, id string) (PM2ProcessDetail, error) {
	return s.ensureImpl().GetPM2ProcessDetail(ctx, targetID, id)
}

func (s *ServiceManagerService) GetSystemdUnitDetail(ctx context.Context, targetID, id, scope string) (SystemdUnitDetail, error) {
	return s.ensureImpl().GetSystemdUnitDetail(ctx, targetID, id, scope)
}

func (s *ServiceManagerService) PerformServiceAction(ctx context.Context, req ServiceActionRequest) ServiceActionResult {
	return s.ensureImpl().PerformServiceAction(ctx, req)
}

func (s *ServiceManagerService) StartLogMonitors(req StartLogMonitorsRequest) ([]LogMonitor, error) {
	return s.ensureImpl().StartLogMonitors(req)
}

func (s *ServiceManagerService) StopLogMonitor(id string) error {
	return s.ensureImpl().StopLogMonitor(id)
}

func (s *ServiceManagerService) RemoveLogMonitor(id string) error {
	return s.ensureImpl().RemoveLogMonitor(id)
}

func (s *ServiceManagerService) ClearLogBuffer(id string) error {
	return s.ensureImpl().ClearLogBuffer(id)
}

func (s *ServiceManagerService) GetLogMonitors(targetID string) []LogMonitor {
	return s.ensureImpl().GetLogMonitors(targetID)
}

func (s *ServiceManagerService) QueryLogBuffer(req QueryLogBufferRequest) (ServiceLogSnapshot, error) {
	if s != nil && s.impl == nil && len(s.monitors) > 0 {
		buffers := make(map[string]servicemanager.LogMonitorBuffer, len(s.monitors))
		for id, m := range s.monitors {
			buffers[id] = servicemanager.LogMonitorBuffer{
				Monitor: m.LogMonitor,
				Lines:   m.lines,
			}
		}
		return servicemanager.QueryLogBufferFromMonitors(buffers, req, buildServiceManagerDeps(s.config))
	}
	return s.ensureImpl().QueryLogBuffer(req)
}

func (s *ServiceManagerService) StartServiceMetrics(targetIDs []string) error {
	return s.ensureImpl().StartServiceMetrics(targetIDs)
}

func (s *ServiceManagerService) StopServiceMetrics() error {
	return s.ensureImpl().StopServiceMetrics()
}

func (s *ServiceManagerService) GetServiceMetricsTrend(sinceSequence uint64) ServiceMetricTrend {
	return s.ensureImpl().GetServiceMetricsTrend(sinceSequence)
}
