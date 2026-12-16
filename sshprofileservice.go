package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"

	internalssh "tinkerkit/internal/ssh"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/crypto/ssh"
)

func init() {
	internalssh.SetAppDataDirProvider(appDataDir)
	internalssh.SetHostKeyPromptEmitter(func(name string, payload any) bool {
		app := application.Get()
		if app == nil || app.Event == nil {
			return true
		}
		return app.Event.Emit(name, payload)
	})
}

type SSHConfigHost = internalssh.ConfigHost
type SSHKnownHost = internalssh.KnownHost
type sshChainHop = internalssh.ChainHop

// SSHProfileImportResult 是一次从本机 SSH config 批量导入的结果。
// Created、Updated 只统计本次新建和覆盖的条数；Profiles 是导入后的完整列表。
type SSHProfileImportResult struct {
	Created  int          `json:"created"`
	Updated  int          `json:"updated"`
	Profiles []SSHProfile `json:"profiles"`
}

func toSSHMainError(err error) error {
	if err == nil {
		return nil
	}
	var le *internalssh.LocalizedError
	if errors.As(err, &le) {
		return &localizedError{
			Key:    le.Key,
			Params: le.Params,
			Detail: le.Detail,
			cause:  le.Cause,
		}
	}
	return err
}

func toSSHProfile(p SSHProfile) internalssh.Profile {
	return internalssh.Profile{
		ID:              p.ID,
		Name:            p.Name,
		Origin:          p.Origin,
		OriginAlias:     p.OriginAlias,
		Host:            p.Host,
		Port:            p.Port,
		Username:        p.Username,
		Password:        p.Password,
		PrivateKey:      p.PrivateKey,
		PrivateKeyPath:  p.PrivateKeyPath,
		KeyPassphrase:   p.KeyPassphrase,
		JumpProfileID:   p.JumpProfileID,
		OriginUpdatedAt: p.OriginUpdatedAt,
	}
}

func fromSSHProfile(p internalssh.Profile) SSHProfile {
	return SSHProfile{
		ID:              p.ID,
		Name:            p.Name,
		Origin:          p.Origin,
		OriginAlias:     p.OriginAlias,
		Host:            p.Host,
		Port:            p.Port,
		Username:        p.Username,
		Password:        p.Password,
		PrivateKey:      p.PrivateKey,
		PrivateKeyPath:  p.PrivateKeyPath,
		KeyPassphrase:   p.KeyPassphrase,
		JumpProfileID:   p.JumpProfileID,
		OriginUpdatedAt: p.OriginUpdatedAt,
	}
}

func toSSHProfiles(items []SSHProfile) []internalssh.Profile {
	if items == nil {
		return nil
	}
	out := make([]internalssh.Profile, len(items))
	for i, item := range items {
		out[i] = toSSHProfile(item)
	}
	return out
}

func fromSSHProfiles(items []internalssh.Profile) []SSHProfile {
	if items == nil {
		return nil
	}
	out := make([]SSHProfile, len(items))
	for i, item := range items {
		out[i] = fromSSHProfile(item)
	}
	return out
}

func toSSHConnection(c SSHConnection) internalssh.Connection {
	return internalssh.Connection{
		ID:             c.ID,
		Name:           c.Name,
		Mode:           c.Mode,
		Alias:          c.Alias,
		Host:           c.Host,
		Port:           c.Port,
		Username:       c.Username,
		Password:       c.Password,
		PrivateKey:     c.PrivateKey,
		PrivateKeyPath: c.PrivateKeyPath,
		KeyPassphrase:  c.KeyPassphrase,
		JumpProfileID:  c.JumpProfileID,
	}
}

func fromSSHConnection(c internalssh.Connection) SSHConnection {
	return SSHConnection{
		ID:             c.ID,
		Name:           c.Name,
		Mode:           c.Mode,
		Alias:          c.Alias,
		Host:           c.Host,
		Port:           c.Port,
		Username:       c.Username,
		Password:       c.Password,
		PrivateKey:     c.PrivateKey,
		PrivateKeyPath: c.PrivateKeyPath,
		KeyPassphrase:  c.KeyPassphrase,
		JumpProfileID:  c.JumpProfileID,
	}
}

type configProfileStore struct {
	config *ConfigService
}

func (s *configProfileStore) GetProfiles() []internalssh.Profile {
	return toSSHProfiles(s.config.Get().SSHProfiles)
}

func (s *configProfileStore) Language() string {
	return s.config.Get().Language
}

func (s *configProfileStore) UpdateProfilesAllowDanglingRefs(mutator func(profiles []internalssh.Profile) ([]internalssh.Profile, error)) error {
	return s.config.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		next, err := mutator(toSSHProfiles(cfg.SSHProfiles))
		if err != nil {
			return toSSHMainError(err)
		}
		cfg.SSHProfiles = fromSSHProfiles(next)
		return nil
	})
}

// SSHProfileService 是全局 SSH 配置的 Wails 服务门面。
// 实际持久化仍由 ConfigService 负责，避免产生第二套配置状态；保留
// ConfigService 上的方法也让内部调用和旧测试可以复用同一套原子实现。
type SSHProfileService struct {
	config *ConfigService
	core   *internalssh.ProfileService
}

func NewSSHProfileService(config *ConfigService) *SSHProfileService {
	var store internalssh.ProfileStore
	if config != nil {
		store = &configProfileStore{config: config}
	}
	return &SSHProfileService{
		config: config,
		core:   internalssh.NewProfileService(store),
	}
}

func (s *SSHProfileService) ServiceName() string { return "SSHProfileService" }

func (s *SSHProfileService) profileCore() *internalssh.ProfileService {
	if s == nil {
		return internalssh.NewProfileService(nil)
	}
	if s.core != nil {
		return s.core
	}
	if s.config != nil {
		return internalssh.NewProfileService(&configProfileStore{config: s.config})
	}
	return internalssh.NewProfileService(nil)
}

func (s *SSHProfileService) GetSSHProfiles() []SSHProfile {
	return fromSSHProfiles(s.profileCore().GetSSHProfiles())
}

func (s *SSHProfileService) SaveSSHProfile(profile SSHProfile) (SSHProfile, error) {
	saved, err := s.profileCore().SaveSSHProfile(toSSHProfile(profile))
	return fromSSHProfile(saved), toSSHMainError(err)
}

func (s *SSHProfileService) DeleteSSHProfile(id string) error {
	return toSSHMainError(s.profileCore().DeleteSSHProfile(id))
}

func (s *SSHProfileService) GetSSHConfigProfiles() ([]SSHProfile, error) {
	profiles, err := s.profileCore().GetSSHConfigProfiles()
	return fromSSHProfiles(profiles), toSSHMainError(err)
}

func (s *SSHProfileService) ImportSSHConfigProfile(alias string) (SSHProfile, error) {
	profile, err := s.profileCore().ImportSSHConfigProfile(alias)
	return fromSSHProfile(profile), toSSHMainError(err)
}

func (s *SSHProfileService) ImportSSHProfilesFromLocal() (SSHProfileImportResult, error) {
	res, err := s.profileCore().ImportSSHProfilesFromLocal()
	if err != nil {
		return SSHProfileImportResult{}, toSSHMainError(err)
	}
	return SSHProfileImportResult{
		Created:  res.Created,
		Updated:  res.Updated,
		Profiles: fromSSHProfiles(res.Profiles),
	}, nil
}

func (s *SSHProfileService) RefreshSSHConfigProfile(id string) (SSHProfile, error) {
	profile, err := s.profileCore().RefreshSSHConfigProfile(id)
	return fromSSHProfile(profile), toSSHMainError(err)
}

func (s *SSHProfileService) TestSSHProfile(profile SSHProfile) error {
	return toSSHMainError(s.profileCore().TestSSHProfile(toSSHProfile(profile)))
}

func (s *ConfigService) GetSSHProfiles() []SSHProfile {
	return copySSHProfiles(s.Get().SSHProfiles)
}

func (s *ConfigService) SaveSSHProfile(profile SSHProfile) (SSHProfile, error) {
	return s.saveSSHProfile(profile, false)
}

func (s *ConfigService) saveSSHProfile(profile SSHProfile, allowImportedUpdate bool) (SSHProfile, error) {
	saved, err := internalssh.SaveProfile(&configProfileStore{config: s}, toSSHProfile(profile), allowImportedUpdate)
	return fromSSHProfile(saved), toSSHMainError(err)
}

func (s *ConfigService) DeleteSSHProfile(id string) error {
	return toSSHMainError(internalssh.DeleteProfile(&configProfileStore{config: s}, id))
}

func (s *ConfigService) GetSSHConfigProfiles() ([]SSHProfile, error) {
	profiles, err := internalssh.GetConfigProfiles()
	return fromSSHProfiles(profiles), toSSHMainError(err)
}

func (s *ConfigService) ImportSSHConfigProfile(alias string) (SSHProfile, error) {
	profile, err := internalssh.ImportConfigProfile(&configProfileStore{config: s}, alias)
	return fromSSHProfile(profile), toSSHMainError(err)
}

func (s *ConfigService) ImportSSHProfilesFromLocal() (SSHProfileImportResult, error) {
	res, err := internalssh.ImportProfilesFromLocal(&configProfileStore{config: s})
	if err != nil {
		return SSHProfileImportResult{}, toSSHMainError(err)
	}
	return SSHProfileImportResult{
		Created:  res.Created,
		Updated:  res.Updated,
		Profiles: fromSSHProfiles(res.Profiles),
	}, nil
}

func (s *ConfigService) RefreshSSHConfigProfile(id string) (SSHProfile, error) {
	profile, err := internalssh.RefreshConfigProfile(&configProfileStore{config: s}, id)
	return fromSSHProfile(profile), toSSHMainError(err)
}

func (s *ConfigService) TestSSHProfile(profile SSHProfile) error {
	return toSSHMainError(internalssh.TestProfileWithStore(&configProfileStore{config: s}, toSSHProfile(profile)))
}

func (s *ImageService) GetSSHConfigHosts() ([]SSHConfigHost, error) {
	hosts, err := internalssh.GetConfigHosts()
	return hosts, toSSHMainError(err)
}

// 以下为根包内部消费者（configservice / portservice / networktestservice / imageservice / servicemanagerservice）的薄转发辅助函数。

func normalizeSSHProfiles(profiles []SSHProfile) []SSHProfile {
	return fromSSHProfiles(internalssh.NormalizeProfiles(toSSHProfiles(profiles)))
}

func copySSHProfiles(profiles []SSHProfile) []SSHProfile {
	return append([]SSHProfile(nil), profiles...)
}

func replaceSSHProfile(profiles []SSHProfile, profile SSHProfile) []SSHProfile {
	return fromSSHProfiles(internalssh.ReplaceProfile(toSSHProfiles(profiles), toSSHProfile(profile)))
}

func dialSSHProfileClient(ctx context.Context, profiles []SSHProfile, profile SSHProfile, language string) (*ssh.Client, error) {
	client, err := internalssh.DialProfileClient(ctx, toSSHProfiles(profiles), toSSHProfile(profile), language)
	return client, toSSHMainError(err)
}

func newAppSSHHostKeyCallback(language string) (ssh.HostKeyCallback, error) {
	cb, err := internalssh.NewAppHostKeyCallback(language)
	return cb, toSSHMainError(err)
}

func sshProfileToConnection(profile SSHProfile) SSHConnection {
	return fromSSHConnection(internalssh.ProfileToConnection(toSSHProfile(profile)))
}

func sshConnectionChainHops(profiles []SSHProfile, target SSHConnection, callback ssh.HostKeyCallback) ([]sshChainHop, error) {
	hops, err := internalssh.ConnectionChainHops(toSSHProfiles(profiles), toSSHConnection(target), callback)
	return hops, toSSHMainError(err)
}

func sshJumpConnections(profiles []SSHProfile, target SSHConnection) ([]SSHConnection, error) {
	jumps, err := internalssh.JumpConnections(toSSHProfiles(profiles), toSSHConnection(target))
	if err != nil {
		return nil, toSSHMainError(err)
	}
	out := make([]SSHConnection, len(jumps))
	for i, j := range jumps {
		out[i] = fromSSHConnection(j)
	}
	return out, nil
}

func dialSSHChain(ctx context.Context, hops []sshChainHop) (*ssh.Client, error) {
	client, err := internalssh.DialChain(ctx, hops)
	return client, toSSHMainError(err)
}

func closeSSHClient(client *ssh.Client) {
	internalssh.CloseClient(client)
}

func resolveSSHHostKeyPrompt(promptID string, accepted bool) error {
	return toSSHMainError(internalssh.ResolveHostKeyPrompt(promptID, accepted))
}

type sshKnownHostStoreAdapter struct {
	store *internalssh.KnownHostStore
}

func applicationSSHKnownHostStore() *sshKnownHostStoreAdapter {
	return &sshKnownHostStoreAdapter{store: internalssh.ApplicationKnownHostStore()}
}

func (a *sshKnownHostStoreAdapter) list() ([]SSHKnownHost, error) {
	entries, err := a.store.List()
	return entries, toSSHMainError(err)
}

func (a *sshKnownHostStoreAdapter) update(entry SSHKnownHost) (SSHKnownHost, error) {
	updated, err := a.store.Update(entry)
	return updated, toSSHMainError(err)
}

func (a *sshKnownHostStoreAdapter) delete(id string) error {
	return toSSHMainError(a.store.Delete(id))
}

func shellQuote(value string) string {
	return internalssh.ShellQuote(value)
}

func shellJoin(args []string) string {
	return internalssh.ShellJoin(args)
}

func remoteCommandLabel(cliPath string) string {
	return internalssh.RemoteCommandLabel(cliPath)
}

func parseSSHConfigHosts(reader io.Reader) []SSHConfigHost {
	return internalssh.ParseConfigHosts(reader)
}

func toSSHCommandTarget(source ImageSource) internalssh.CommandTarget {
	jumps := make([]internalssh.Connection, len(source.SSHJump))
	for i, j := range source.SSHJump {
		jumps[i] = toSSHConnection(j)
	}
	return internalssh.CommandTarget{
		Name:              source.Name,
		SSHHost:           source.SSHHost,
		SSHPort:           source.SSHPort,
		SSHUsername:       source.SSHUsername,
		SSHPassword:       source.SSHPassword,
		SSHPrivateKey:     source.SSHPrivateKey,
		SSHPrivateKeyPath: source.SSHPrivateKeyPath,
		SSHKeyPassphrase:  source.SSHKeyPassphrase,
		SSHJump:           jumps,
		Timeout:           imageCommandTimeout,
	}
}

func runAuthenticatedSSH(ctx context.Context, source ImageSource, cliPath, language string, dockerArgs ...string) ([]byte, error) {
	out, err := internalssh.RunAuthenticated(ctx, toSSHCommandTarget(source), cliPath, language, dockerArgs...)
	return out, toSSHMainError(err)
}

func runAuthenticatedSSHLine(ctx context.Context, source ImageSource, label, language, commandLine string) ([]byte, error) {
	out, err := internalssh.RunAuthenticatedLine(ctx, toSSHCommandTarget(source), label, language, commandLine)
	return out, toSSHMainError(err)
}

func runAuthenticatedSSHCombinedLine(ctx context.Context, source ImageSource, label, language, commandLine string, dst io.Writer) error {
	return toSSHMainError(internalssh.RunAuthenticatedCombinedLine(ctx, toSSHCommandTarget(source), label, language, commandLine, dst))
}

func runAuthenticatedSSHWritersLine(ctx context.Context, source ImageSource, label, language, commandLine string, stdin io.Reader, stdout, stderr io.Writer) error {
	return toSSHMainError(internalssh.RunAuthenticatedWritersLine(ctx, toSSHCommandTarget(source), label, language, commandLine, stdin, stdout, stderr))
}

func runAuthenticatedSSHLineCapture(ctx context.Context, source ImageSource, label, language, commandLine string, stdin io.Reader) (stdout, stderr []byte, err error) {
	stdout, stderr, err = internalssh.RunAuthenticatedLineCapture(ctx, toSSHCommandTarget(source), label, language, commandLine, stdin)
	return stdout, stderr, toSSHMainError(err)
}

func runAuthenticatedSSHInputLine(ctx context.Context, source ImageSource, label, language string, src io.Reader, commandLine string) error {
	return toSSHMainError(internalssh.RunAuthenticatedInputLine(ctx, toSSHCommandTarget(source), label, language, src, commandLine))
}

func runSSHCommandWritersLine(ctx context.Context, client *ssh.Client, label, commandLine string, stdin io.Reader, stdout, stderr io.Writer) error {
	return toSSHMainError(internalssh.RunCommandWritersLine(ctx, client, label, commandLine, stdin, stdout, stderr))
}

func (s *ConfigService) updateConfig(mutator func(*Config) error) error {
	return s.updateConfigInternal(mutator, false)
}

func (s *ConfigService) updateConfigAllowDanglingRefs(mutator func(*Config) error) error {
	return s.updateConfigInternal(mutator, true)
}

func (s *ConfigService) updateConfigInternal(mutator func(*Config) error, allowDanglingRefs bool) error {
	s.mu.Lock()
	cfg := s.cfg
	if err := mutator(&cfg); err != nil {
		s.mu.Unlock()
		return err
	}
	if err := validateConfigForSave(cfg, allowDanglingRefs); err != nil {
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

func validateConfigForSave(cfg Config, allowDanglingRefs ...bool) error {
	if err := validateImageSourcesForSave(cfg.ImageSources); err != nil {
		return err
	}
	if err := toSSHMainError(internalssh.ValidateProfiles(toSSHProfiles(cfg.SSHProfiles))); err != nil {
		return err
	}
	profiles := make(map[string]struct{}, len(cfg.SSHProfiles))
	for _, profile := range cfg.SSHProfiles {
		profiles[profile.ID] = struct{}{}
	}
	if len(allowDanglingRefs) > 0 && allowDanglingRefs[0] {
		return nil
	}
	for index, source := range cfg.ImageSources {
		if source.Kind == "ssh" && source.SSHProfileID != "" {
			if _, ok := profiles[source.SSHProfileID]; !ok {
				return userErrorParams("errors.sshProfile.imageSourceProfileMissing", map[string]any{"index": index + 1})
			}
		}
	}
	for index, source := range cfg.FileSources {
		if source.SSHProfileID != "" {
			if _, ok := profiles[source.SSHProfileID]; !ok {
				return userErrorParams("errors.sshProfile.fileSourceProfileMissing", map[string]any{"index": index + 1})
			}
		}
	}
	for index, target := range cfg.ServiceTargets {
		if target.Kind == "ssh" && target.SSHProfileID != "" {
			if _, ok := profiles[target.SSHProfileID]; !ok {
				return userErrorParams("errors.sshProfile.serviceTargetProfileMissing", map[string]any{"index": index + 1})
			}
		}
	}
	if err := validateUniqueConfigIDs("network test source", idsOfNetworkTestSources(cfg.NetworkTestSources)); err != nil {
		return err
	}
	for index, source := range cfg.NetworkTestSources {
		id := strings.TrimSpace(source.ID)
		kind := strings.ToLower(strings.TrimSpace(source.Kind))
		if id == "local" || kind == "local" {
			continue
		}
		if kind != "ssh" || !validConfigValue(id, 128) || !validTextValue(strings.TrimSpace(source.Name), 128) || !validConfigValue(strings.TrimSpace(source.SSHProfileID), 128) {
			return userErrorParams("errors.networkTest.sourceInvalid", map[string]any{"index": index + 1})
		}
		if _, ok := profiles[strings.TrimSpace(source.SSHProfileID)]; !ok {
			return userErrorParams("errors.networkTest.sourceProfileNotFound", map[string]any{"index": index + 1})
		}
	}
	return nil
}

func marshalConfig(cfg Config) ([]byte, error) {
	return json.Marshal(cfg)
}
