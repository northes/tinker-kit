package main

import (
	"context"
	"net"
	"strings"

	"golang.org/x/crypto/ssh"

	"tinkerkit/internal/networktest"
)

type NetworkInterface = networktest.NetworkInterface

type NetworkTestRequest = networktest.NetworkTestRequest

type NetworkTestStage = networktest.NetworkTestStage

type NetworkTestUpdate = networktest.NetworkTestUpdate

type NetworkTestResult = networktest.NetworkTestResult

type NetworkTestService struct {
	engine *networktest.Service
	config *ConfigService
}

func NewNetworkTestService(config ...*ConfigService) *NetworkTestService {
	service := &NetworkTestService{}
	if len(config) > 0 {
		service.config = config[0]
	}
	service.engine = networktest.NewService(networktest.Dependencies{
		ResolveSource: service.resolveNetworkTestSource,
		Errors: networktest.ErrorFormatter{
			UserError:            userError,
			UserErrorParams:      userErrorParams,
			UserErrorCause:       userErrorCause,
			UserErrorParamsCause: userErrorParamsCause,
		},
	})
	return service
}

type sshTunnelAdapter struct {
	client *ssh.Client
}

func (a *sshTunnelAdapter) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	return a.client.DialContext(ctx, network, address)
}

func (a *sshTunnelAdapter) Close() error {
	closeSSHClient(a.client)
	return nil
}

func (s *NetworkTestService) resolveNetworkTestSource(sourceID string) (networktest.ResolvedSource, error) {
	sourceID = strings.TrimSpace(sourceID)
	if sourceID == "" || sourceID == "local" {
		local := defaultNetworkTestSources()[0]
		return networktest.ResolvedSource{Kind: local.Kind, Name: local.Name}, nil
	}
	if s == nil || s.config == nil {
		return networktest.ResolvedSource{}, userError("networkTestTool.backend.sourceMissing")
	}
	var source NetworkTestSource
	found := false
	for _, candidate := range s.config.GetNetworkTestSources() {
		if candidate.ID == sourceID {
			source = candidate
			found = true
			break
		}
	}
	if !found || source.Kind != "ssh" {
		return networktest.ResolvedSource{}, userError("networkTestTool.backend.sourceMissing")
	}
	for _, profile := range s.config.GetSSHProfiles() {
		if profile.ID == source.SSHProfileID {
			selectedProfile := profile
			return networktest.ResolvedSource{
				Kind:    source.Kind,
				Name:    source.Name,
				SSHHost: selectedProfile.Host,
				DialSSH: func(ctx context.Context) (networktest.SSHTunnel, error) {
					language := s.config.Get().Language
					profiles := replaceSSHProfile(s.config.GetSSHProfiles(), selectedProfile)
					client, err := dialSSHProfileClient(ctx, profiles, selectedProfile, language)
					if err != nil {
						return nil, err
					}
					return &sshTunnelAdapter{client: client}, nil
				},
			}, nil
		}
	}
	return networktest.ResolvedSource{}, userError("networkTestTool.backend.sourceProfileMissing")
}

func (s *NetworkTestService) ServiceName() string {
	if s == nil || s.engine == nil {
		return "NetworkTestService"
	}
	return s.engine.ServiceName()
}

func (s *NetworkTestService) setEventEmitter(emit func(string, any)) {
	if s == nil || s.engine == nil {
		return
	}
	s.engine.SetEventEmitter(emit)
}

func (s *NetworkTestService) ListNetworkInterfaces() []NetworkInterface {
	if s == nil || s.engine == nil {
		return []NetworkInterface{}
	}
	return s.engine.ListNetworkInterfaces()
}

func (s *NetworkTestService) CancelNetworkTest(runID string) {
	if s == nil || s.engine == nil {
		return
	}
	s.engine.CancelNetworkTest(runID)
}

func (s *NetworkTestService) shutdown() {
	if s == nil || s.engine == nil {
		return
	}
	s.engine.Shutdown()
}

func sanitizeHeaderValue(value string) string {
	return networktest.SanitizeHeaderValue(value)
}

func (s *NetworkTestService) RunNetworkTest(request NetworkTestRequest) NetworkTestResult {
	if s == nil || s.engine == nil {
		return NetworkTestResult{}
	}
	return s.engine.RunNetworkTest(request)
}
