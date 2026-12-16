package ssh

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"
)

const configResolveTimeout = 10 * time.Second

var profileIDCounter atomic.Uint64

// Profile 是应用全局复用的 SSH 连接配置。JumpProfileID 指向另一条配置，
// 表示该配置只经那台机器可达；跳板机自身的连接参数与认证仍保存在被引用配置里。
type Profile struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Origin          string `json:"origin"`
	OriginAlias     string `json:"originAlias"`
	Host            string `json:"host"`
	Port            int    `json:"port"`
	Username        string `json:"username"`
	Password        string `json:"password"`
	PrivateKey      string `json:"privateKey"`
	PrivateKeyPath  string `json:"privateKeyPath"`
	KeyPassphrase   string `json:"keyPassphrase"`
	JumpProfileID   string `json:"jumpProfileID"`
	OriginUpdatedAt string `json:"originUpdatedAt"`
}

// Connection 是一次 SSH 拨号的连接参数，也是跳板机链每一跳的单位。
type Connection struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Mode           string `json:"mode"`
	Alias          string `json:"alias"`
	Host           string `json:"host"`
	Port           int    `json:"port"`
	Username       string `json:"username"`
	Password       string `json:"password"`
	PrivateKey     string `json:"privateKey"`
	PrivateKeyPath string `json:"privateKeyPath"`
	KeyPassphrase  string `json:"keyPassphrase"`
	JumpProfileID  string `json:"jumpProfileID"`
}

// ProfileImportResult 是一次从本机 SSH config 批量导入的结果。
// Created、Updated 只统计本次新建和覆盖的条数；Profiles 是导入后的完整列表。
type ProfileImportResult struct {
	Created  int       `json:"created"`
	Updated  int       `json:"updated"`
	Profiles []Profile `json:"profiles"`
}

// ProfileStore 抽象配置持久化，由根包 ConfigService 实现。
type ProfileStore interface {
	GetProfiles() []Profile
	Language() string
	UpdateProfilesAllowDanglingRefs(mutator func(profiles []Profile) ([]Profile, error)) error
}

// ProfileService 是全局 SSH 配置的核心业务逻辑。
type ProfileService struct {
	store ProfileStore
}

func NewProfileService(store ProfileStore) *ProfileService {
	return &ProfileService{store: store}
}

func (s *ProfileService) ServiceName() string { return "SSHProfileService" }

func (s *ProfileService) requireStore() (ProfileStore, error) {
	if s == nil || s.store == nil {
		return nil, userError("errors.common.configNotInitialized")
	}
	return s.store, nil
}

func (s *ProfileService) GetSSHProfiles() []Profile {
	if s == nil || s.store == nil {
		return []Profile{}
	}
	return CopyProfiles(s.store.GetProfiles())
}

func (s *ProfileService) SaveSSHProfile(profile Profile) (Profile, error) {
	store, err := s.requireStore()
	if err != nil {
		return Profile{}, err
	}
	return SaveProfile(store, profile, false)
}

func (s *ProfileService) DeleteSSHProfile(id string) error {
	store, err := s.requireStore()
	if err != nil {
		return err
	}
	return DeleteProfile(store, id)
}

func (s *ProfileService) GetSSHConfigProfiles() ([]Profile, error) {
	if _, err := s.requireStore(); err != nil {
		return []Profile{}, err
	}
	return GetConfigProfiles()
}

func (s *ProfileService) ImportSSHConfigProfile(alias string) (Profile, error) {
	store, err := s.requireStore()
	if err != nil {
		return Profile{}, err
	}
	return ImportConfigProfile(store, alias)
}

func (s *ProfileService) ImportSSHProfilesFromLocal() (ProfileImportResult, error) {
	store, err := s.requireStore()
	if err != nil {
		return ProfileImportResult{}, err
	}
	return ImportProfilesFromLocal(store)
}

func (s *ProfileService) RefreshSSHConfigProfile(id string) (Profile, error) {
	store, err := s.requireStore()
	if err != nil {
		return Profile{}, err
	}
	return RefreshConfigProfile(store, id)
}

func (s *ProfileService) TestSSHProfile(profile Profile) error {
	store, err := s.requireStore()
	if err != nil {
		return err
	}
	return TestProfileWithStore(store, profile)
}

// NormalizeProfile 应用默认值并校验连接字段，但不会静默改变已保存配置的认证语义。
// ID 是持久化身份，不属于连接参数：未保存的草稿允许为空，由保存和列表校验负责。
func NormalizeProfile(profile Profile) (Profile, error) {
	profile.ID = strings.TrimSpace(profile.ID)
	profile.Name = strings.TrimSpace(profile.Name)
	profile.Origin = strings.TrimSpace(strings.ToLower(profile.Origin))
	profile.OriginAlias = strings.TrimSpace(profile.OriginAlias)
	profile.Host = strings.TrimSpace(profile.Host)
	profile.Username = strings.TrimSpace(profile.Username)
	profile.PrivateKeyPath = strings.TrimSpace(profile.PrivateKeyPath)
	profile.JumpProfileID = strings.TrimSpace(profile.JumpProfileID)
	profile.OriginUpdatedAt = strings.TrimSpace(profile.OriginUpdatedAt)
	if profile.Origin == "" {
		profile.Origin = "manual"
	}
	if profile.Origin != "manual" && profile.Origin != "ssh-config" {
		return Profile{}, userError("errors.sshProfile.invalidOrigin")
	}
	if profile.Name == "" {
		profile.Name = profile.OriginAlias
		if profile.Name == "" {
			profile.Name = profile.Host
		}
	}
	if !validTextValue(profile.Name, 256) {
		return Profile{}, userError("errors.sshProfile.invalidName")
	}
	if profile.Port == 0 {
		profile.Port = 22
	}
	if profile.Port < 1 || profile.Port > 65535 {
		return Profile{}, userError("errors.sshProfile.portOutOfRange")
	}
	if !validSSHHost(profile.Host) {
		return Profile{}, userError("errors.sshProfile.invalidHost")
	}
	if profile.Origin == "ssh-config" {
		if !validSSHHost(profile.OriginAlias) {
			return Profile{}, userError("errors.sshProfile.invalidConfigAlias")
		}
	} else {
		if profile.Username == "" || !validConfigValue(profile.Username, 256) || strings.HasPrefix(profile.Username, "-") {
			return Profile{}, userError("errors.sshProfile.invalidUsername")
		}
		if profile.Password == "" && profile.PrivateKey == "" && profile.PrivateKeyPath == "" {
			return Profile{}, userError("errors.sshProfile.missingAuth")
		}
	}
	if !validSecretValue(profile.Password, 4096) || !validSecretValue(profile.PrivateKey, 128<<10) || !validSecretValue(profile.KeyPassphrase, 4096) {
		return Profile{}, userError("errors.sshProfile.invalidAuth")
	}
	if profile.PrivateKeyPath != "" && (!validPathValue(profile.PrivateKeyPath, 4096) || strings.HasPrefix(profile.PrivateKeyPath, "-")) {
		return Profile{}, userError("errors.sshProfile.invalidKeyPath")
	}
	if profile.KeyPassphrase != "" && profile.PrivateKey == "" && profile.PrivateKeyPath == "" {
		return Profile{}, userError("errors.sshProfile.keyPassphraseWithoutKey")
	}
	if profile.JumpProfileID != "" {
		if !validConfigValue(profile.JumpProfileID, 128) {
			return Profile{}, userError("errors.sshProfile.invalidJumpProfileID")
		}
		if profile.ID != "" && profile.JumpProfileID == profile.ID {
			return Profile{}, userErrorParams("errors.sshProfile.jumpCycle", map[string]any{"name": profile.Name})
		}
	}
	return profile, nil
}

func NormalizeProfiles(profiles []Profile) []Profile {
	result := make([]Profile, 0, len(profiles))
	seen := make(map[string]struct{}, len(profiles))
	for _, profile := range profiles {
		normalized, err := NormalizeProfile(profile)
		if err != nil {
			continue
		}
		if !validConfigValue(normalized.ID, 128) {
			continue
		}
		if _, ok := seen[normalized.ID]; ok {
			continue
		}
		seen[normalized.ID] = struct{}{}
		result = append(result, normalized)
	}
	return result
}

func ValidateProfiles(profiles []Profile) error {
	seen := make(map[string]struct{}, len(profiles))
	normalized := make([]Profile, 0, len(profiles))
	for index, profile := range profiles {
		item, err := NormalizeProfile(profile)
		if err != nil {
			return userErrorParamsCause("errors.sshProfile.invalidProfileAt", map[string]any{"index": index + 1}, err)
		}
		if !validConfigValue(item.ID, 128) {
			return userErrorParams("errors.sshProfile.invalidIdAt", map[string]any{"index": index + 1})
		}
		if _, ok := seen[item.ID]; ok {
			return userErrorParams("errors.sshProfile.duplicateId", map[string]any{"id": item.ID})
		}
		seen[item.ID] = struct{}{}
		normalized = append(normalized, item)
	}
	return ValidateJumpReferences(normalized)
}

// ValidateJumpReferences 允许跳板机被删除后留下悬空引用（连接时给出明确错误），
// 但循环引用会让相关配置全部无法连接，必须在保存时拒绝。
func ValidateJumpReferences(profiles []Profile) error {
	byID := make(map[string]Profile, len(profiles))
	for _, profile := range profiles {
		byID[profile.ID] = profile
	}
	for _, profile := range profiles {
		visited := map[string]struct{}{profile.ID: {}}
		current := profile
		for current.JumpProfileID != "" {
			next, ok := byID[current.JumpProfileID]
			if !ok {
				break
			}
			if _, cycle := visited[next.ID]; cycle {
				return userErrorParams("errors.sshProfile.jumpCycle", map[string]any{"name": profile.Name})
			}
			visited[next.ID] = struct{}{}
			current = next
		}
	}
	return nil
}

func CopyProfiles(profiles []Profile) []Profile {
	return append([]Profile(nil), profiles...)
}

func NewProfileID() string {
	return fmt.Sprintf("ssh-profile-%d-%d", time.Now().UnixNano(), profileIDCounter.Add(1))
}

func SaveProfile(store ProfileStore, profile Profile, allowImportedUpdate bool) (Profile, error) {
	profile.ID = strings.TrimSpace(profile.ID)
	if profile.ID == "" {
		profile.ID = NewProfileID()
	}
	var normalized Profile
	if err := store.UpdateProfilesAllowDanglingRefs(func(current []Profile) ([]Profile, error) {
		profiles := CopyProfiles(current)
		found := false
		for index := range profiles {
			if profiles[index].ID == profile.ID {
				found = true
				if profiles[index].Origin == "ssh-config" && !allowImportedUpdate {
					// 来源身份仍由导入关系决定，连接字段按调用方提交保存。
					profile.Origin = profiles[index].Origin
					profile.OriginAlias = profiles[index].OriginAlias
					profile.OriginUpdatedAt = profiles[index].OriginUpdatedAt
				}
				break
			}
		}
		var err error
		normalized, err = NormalizeProfile(profile)
		if err != nil {
			return nil, err
		}
		if !validConfigValue(normalized.ID, 128) {
			return nil, userError("errors.sshProfile.invalidId")
		}
		for index := range profiles {
			if profiles[index].ID == normalized.ID {
				profiles[index] = normalized
				break
			}
		}
		if !found {
			profiles = append(profiles, normalized)
		}
		return profiles, nil
	}); err != nil {
		return Profile{}, err
	}
	return normalized, nil
}

func DeleteProfile(store ProfileStore, id string) error {
	id = strings.TrimSpace(id)
	if !validConfigValue(id, 128) {
		return userError("errors.sshProfile.invalidId")
	}
	return store.UpdateProfilesAllowDanglingRefs(func(current []Profile) ([]Profile, error) {
		profiles := make([]Profile, 0, len(current))
		for _, profile := range current {
			if profile.ID != id {
				profiles = append(profiles, profile)
			}
		}
		return profiles, nil
	})
}

func GetConfigProfiles() ([]Profile, error) {
	hosts, err := getConfigAliases()
	if err != nil {
		return []Profile{}, err
	}
	profiles := make([]Profile, 0, len(hosts))
	for _, alias := range hosts {
		profile, err := ResolveConfigProfile(alias)
		if err != nil {
			continue
		}
		profiles = append(profiles, profile)
	}
	return profiles, nil
}

func getConfigAliases() ([]string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return []string{}, userErrorCause("errors.sshProfile.homeDirFailed", err)
	}
	hosts, err := ParseConfigFileTree(filepath.Join(home, ".ssh", "config"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []string{}, nil
		}
		return []string{}, err
	}
	aliases := make([]string, 0, len(hosts))
	for _, host := range hosts {
		if host.Alias != "" {
			aliases = append(aliases, host.Alias)
		}
	}
	return aliases, nil
}

func ImportConfigProfile(store ProfileStore, alias string) (Profile, error) {
	if err := ensureConfigAlias(alias); err != nil {
		return Profile{}, err
	}
	profile, err := ResolveConfigProfile(alias)
	if err != nil {
		return Profile{}, err
	}
	profile.ID = NewProfileID()
	return SaveProfile(store, profile, false)
}

func ImportProfilesFromLocal(store ProfileStore) (ProfileImportResult, error) {
	aliases, err := getConfigAliases()
	if err != nil {
		return ProfileImportResult{}, err
	}
	resolved := make([]Profile, 0, len(aliases))
	for _, alias := range aliases {
		profile, resolveErr := ResolveConfigProfile(alias)
		if resolveErr != nil {
			continue
		}
		resolved = append(resolved, profile)
	}
	if len(resolved) == 0 {
		return ProfileImportResult{}, userError("errors.sshProfile.nothingToImport")
	}

	var created, updated int
	if err := store.UpdateProfilesAllowDanglingRefs(func(current []Profile) ([]Profile, error) {
		profiles := CopyProfiles(current)
		for _, incoming := range resolved {
			matches := sshConfigProfileIndexes(profiles, incoming.OriginAlias)
			if len(matches) == 0 {
				incoming.ID = NewProfileID()
				normalized, normalizeErr := NormalizeProfile(incoming)
				if normalizeErr != nil {
					return nil, normalizeErr
				}
				profiles = append(profiles, normalized)
				created++
				continue
			}
			for _, index := range matches {
				applied, applyErr := applyResolvedSSHConfigProfile(profiles[index], incoming)
				if applyErr != nil {
					return nil, applyErr
				}
				if sameSSHConfigProfileContent(profiles[index], applied) {
					continue
				}
				profiles[index] = applied
				updated++
			}
		}
		return profiles, nil
	}); err != nil {
		return ProfileImportResult{}, err
	}
	return ProfileImportResult{Created: created, Updated: updated, Profiles: store.GetProfiles()}, nil
}

func sshConfigProfileIndexes(profiles []Profile, alias string) []int {
	indexes := make([]int, 0, 1)
	for index, profile := range profiles {
		if profile.Origin == "ssh-config" && profile.OriginAlias == alias {
			indexes = append(indexes, index)
		}
	}
	return indexes
}

func sameSSHConfigProfileContent(current, applied Profile) bool {
	current.OriginUpdatedAt = ""
	applied.OriginUpdatedAt = ""
	return current == applied
}

func applyResolvedSSHConfigProfile(current, resolved Profile) (Profile, error) {
	resolved.ID = current.ID
	resolved.Name = current.Name
	resolved.JumpProfileID = current.JumpProfileID
	return NormalizeProfile(resolved)
}

func RefreshConfigProfile(store ProfileStore, id string) (Profile, error) {
	id = strings.TrimSpace(id)
	var current Profile
	for _, profile := range store.GetProfiles() {
		if profile.ID == id {
			current = profile
			break
		}
	}
	if current.ID == "" || current.Origin != "ssh-config" || current.OriginAlias == "" {
		return Profile{}, userError("errors.sshProfile.refreshTargetNotFound")
	}
	if err := ensureConfigAlias(current.OriginAlias); err != nil {
		return Profile{}, err
	}
	updated, err := ResolveConfigProfile(current.OriginAlias)
	if err != nil {
		return Profile{}, err
	}
	updated.ID = current.ID
	updated.Name = current.Name
	// 跳板机是应用内配置之间的关系，本机 SSH config 不提供，刷新时保留用户选择。
	updated.JumpProfileID = current.JumpProfileID
	return SaveProfile(store, updated, true)
}

func ensureConfigAlias(alias string) error {
	alias = strings.TrimSpace(alias)
	if !validSSHHost(alias) {
		return userError("errors.sshProfile.invalidConfigAlias")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return userErrorCause("errors.sshProfile.homeDirFailed", err)
	}
	hosts, err := ParseConfigFileTree(filepath.Join(home, ".ssh", "config"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return userErrorParams("errors.sshProfile.configAliasMissing", map[string]any{"alias": alias})
		}
		return err
	}
	for _, host := range hosts {
		if host.Alias == alias {
			return nil
		}
	}
	return userErrorParams("errors.sshProfile.configAliasMissing", map[string]any{"alias": alias})
}

func TestProfileWithStore(store ProfileStore, profile Profile) error {
	normalized, err := NormalizeProfile(profile)
	if err != nil {
		return err
	}
	profiles := ReplaceProfile(store.GetProfiles(), normalized)
	if err := ValidateJumpReferences(profiles); err != nil {
		return err
	}
	return TestProfile(context.Background(), profiles, normalized, store.Language())
}

func TestProfile(ctx context.Context, profiles []Profile, profile Profile, language string) error {
	client, err := DialProfileClient(ctx, profiles, profile, language)
	if err != nil {
		return err
	}
	CloseClient(client)
	return nil
}

// DialProfileClient 建立 profile 的客户端；跳板机链路按 profiles 中的引用展开。
func DialProfileClient(ctx context.Context, profiles []Profile, profile Profile, language string) (*ssh.Client, error) {
	hostKeyCallback, err := NewAppHostKeyCallback(language)
	if err != nil {
		return nil, userErrorCause("errors.sshProfile.knownHostsFailed", err)
	}
	hops, err := ConnectionChainHops(profiles, ProfileToConnection(profile), hostKeyCallback)
	if err != nil {
		return nil, err
	}
	return DialChain(ctx, hops)
}

// ReplaceProfile 用最新配置替换同 ID 的已保存配置，未保存的草稿直接追加，
// 让校验与连接测试都基于同一份候选列表。
func ReplaceProfile(profiles []Profile, profile Profile) []Profile {
	result := CopyProfiles(profiles)
	if profile.ID != "" {
		for index := range result {
			if result[index].ID == profile.ID {
				result[index] = profile
				return result
			}
		}
	}
	return append(result, profile)
}

// AuthMethodsForConnection 从连接配置构建认证方法；跳板机与目标共用同一套凭据解析。
func AuthMethodsForConnection(conn Connection) ([]ssh.AuthMethod, error) {
	methods := make([]ssh.AuthMethod, 0, 3)
	if conn.Password != "" {
		methods = append(methods, PasswordAuthMethods(conn.Password)...)
	}
	keyData := conn.PrivateKey
	var err error
	if keyData == "" && conn.PrivateKeyPath != "" {
		keyData, err = ReadPrivateKeyFile(conn.PrivateKeyPath)
		if err != nil {
			return nil, userError("errors.sshProfile.readPrivateKeyFailed")
		}
	}
	if keyData != "" {
		var signer ssh.Signer
		if conn.KeyPassphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase([]byte(keyData), []byte(conn.KeyPassphrase))
		} else {
			signer, err = ssh.ParsePrivateKey([]byte(keyData))
		}
		if err != nil {
			return nil, userError("errors.sshProfile.parsePrivateKeyFailed")
		}
		methods = append(methods, ssh.PublicKeys(signer))
	}
	if len(methods) == 0 {
		return nil, userError("errors.sshProfile.missingAuthCredentials")
	}
	return methods, nil
}

func ResolveConfigProfile(alias string) (Profile, error) {
	alias = strings.TrimSpace(alias)
	if !validSSHHost(alias) {
		return Profile{}, userError("errors.sshProfile.invalidConfigAlias")
	}
	ctx, cancel := context.WithTimeout(context.Background(), configResolveTimeout)
	defer cancel()
	output, err := SSHConfigCommand(ctx, alias).Output()
	if err != nil {
		if ctx.Err() != nil {
			return Profile{}, ctx.Err()
		}
		return Profile{}, userErrorCause("errors.sshProfile.readConfigFailed", err)
	}
	profile := Profile{ID: alias, Name: alias, Origin: "ssh-config", OriginAlias: alias, Port: 22, Host: alias, OriginUpdatedAt: time.Now().UTC().Format(time.RFC3339Nano)}
	seenHost, seenPort, seenUser := false, false, false
	for _, line := range strings.Split(string(output), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch strings.ToLower(fields[0]) {
		case "hostname":
			profile.Host = strings.TrimSpace(fields[1])
			seenHost = true
		case "port":
			port, parseErr := strconv.Atoi(fields[1])
			if parseErr != nil {
				return Profile{}, userError("errors.sshProfile.parseConfigPortFailed")
			}
			profile.Port = port
			seenPort = true
		case "user":
			profile.Username = strings.TrimSpace(fields[1])
			seenUser = true
		case "identityfile":
			if profile.PrivateKeyPath == "" && fields[1] != "none" {
				profile.PrivateKeyPath = expandSSHConfigPath(fields[1])
			}
		}
	}
	if !seenHost || !seenPort || !seenUser {
		return Profile{}, userError("errors.sshProfile.configOutputIncomplete")
	}
	if _, err := NormalizeProfile(profile); err != nil {
		return Profile{}, err
	}
	return profile, nil
}

func expandSSHConfigPath(value string) string {
	if value == "~" {
		if home, err := userHomeDir(); err == nil {
			return home
		}
	}
	if strings.HasPrefix(value, "~/") {
		if home, err := userHomeDir(); err == nil {
			return filepath.Join(home, value[2:])
		}
	}
	return value
}

func userHomeDir() (string, error) {
	return os.UserHomeDir()
}

func ProfileToConnection(profile Profile) Connection {
	return Connection{
		ID: profile.ID, Name: profile.Name, Host: profile.Host, Port: profile.Port,
		Username: profile.Username, Password: profile.Password, PrivateKey: profile.PrivateKey,
		PrivateKeyPath: profile.PrivateKeyPath, KeyPassphrase: profile.KeyPassphrase,
		JumpProfileID: profile.JumpProfileID,
		Mode:          "manual", Alias: profile.OriginAlias,
	}
}
