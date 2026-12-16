package main

import (
	"net/url"
	"strings"
	"unicode/utf8"
)

func normalizeRegistryURL(value string) (string, bool) {
	value = strings.TrimSpace(value)
	u, err := url.Parse(value)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	if u.Path != "" && u.Path != "/" {
		return "", false
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), true
}

// validateRegistryCustomCA 只检查自定义 CA 的形状：路径不读盘，PEM 只确认能存进配置。
func validateRegistryCustomCA(source ImageSource) error {
	if source.RegistryCAPath == "" && source.RegistryCAPEM == "" {
		return userError("errors.config.registryCustomCARequired")
	}
	if source.RegistryCAPath != "" && (!validPathValue(source.RegistryCAPath, 4096) || strings.HasPrefix(source.RegistryCAPath, "-")) {
		return userError("errors.config.registryCAPathInvalid")
	}
	if source.RegistryCAPEM != "" && (!utf8.ValidString(source.RegistryCAPEM) || !validSecretValue(source.RegistryCAPEM, 1<<20)) {
		return userError("errors.config.registryCAPEMInvalid")
	}
	return nil
}

func validImageSourceID(value string) bool {
	if prefix, suffix, ok := strings.Cut(value, ":"); ok {
		if suffix == "" || (prefix != "ssh" && prefix != "registry") {
			return false
		}
		if prefix == "ssh" {
			return validSSHHost(suffix)
		}
		return validSourceSuffix(suffix)
	}
	if !validConfigValue(value, 64) {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			continue
		}
		return false
	}
	return true
}

func validSourceSuffix(value string) bool {
	if !validConfigValue(value, 60) {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || strings.ContainsRune("-_.", r) {
			continue
		}
		return false
	}
	return true
}

// normalizeImageSource 规范化单个镜像来源并判断其合法性，是来源校验/规范化的唯一权威，
// 供批量 normalizeImageSources 与 Save 的提交验证共用。seen 用于跨来源去重（成功时写入），
// hasLocal 用于本地来源追踪（Save 校验时传 nil）。无法合法化的来源返回非 nil error。
func normalizeImageSource(
	source ImageSource,
	seen map[string]bool,
	hasLocal *bool,
	sshProfileNames map[string]string,
) (ImageSource, error) {
	source.ID = strings.TrimSpace(source.ID)
	source.Name = strings.TrimSpace(source.Name)
	source.Kind = strings.TrimSpace(strings.ToLower(source.Kind))
	source.SSHProfileID = strings.TrimSpace(source.SSHProfileID)
	source.SSHHost = strings.TrimSpace(source.SSHHost)
	source.SSHUsername = strings.TrimSpace(source.SSHUsername)
	source.RegistryURL = strings.TrimSpace(source.RegistryURL)
	source.RegistryUsername = strings.TrimSpace(source.RegistryUsername)
	source.RegistryTransport = strings.TrimSpace(source.RegistryTransport)
	source.RegistryCAPath = strings.TrimSpace(source.RegistryCAPath)
	source.RegistryCAPEM = strings.TrimSpace(source.RegistryCAPEM)
	if source.Kind == "" && (source.ID == "" || source.ID == localImageSourceID) {
		source.Kind = "local"
	}
	switch source.Kind {
	case "local":
		if source.ID != localImageSourceID {
			return ImageSource{}, userError("errors.config.localImageSourceIDInvalid")
		}
		if seen[source.ID] {
			return ImageSource{}, userErrorParams("errors.config.imageSourceIDDuplicate", map[string]any{"id": source.ID})
		}
		if source.Name == "" {
			source.Name = "本机"
		}
		if !validTextValue(source.Name, 128) {
			return ImageSource{}, userError("errors.config.localImageSourceNameInvalid")
		}
		source.SSHHost = ""
		source.SSHPort = 0
		source.SSHUsername = ""
		source.SSHPassword = ""
		source.SSHPrivateKey = ""
		source.SSHPrivateKeyPath = ""
		source.SSHKeyPassphrase = ""
		source.SSHProfileID = ""
		source.RegistryURL = ""
		source.RegistryUsername = ""
		source.RegistryPassword = ""
		source.RegistryTransport = ""
		source.RegistryCAPath = ""
		source.RegistryCAPEM = ""
		source.RegistryRepositories = nil
		source.DockerCommand = ""
		source.SudoPassword = ""
		if hasLocal != nil {
			*hasLocal = true
		}
	case "ssh":
		if source.ID == localImageSourceID {
			return ImageSource{}, userError("errors.config.sshImageSourceIDForbiddenLocal")
		}
		if !validImageSourceID(source.ID) {
			return ImageSource{}, userError("errors.config.sshImageSourceIDInvalid")
		}
		if seen[source.ID] {
			return ImageSource{}, userErrorParams("errors.config.imageSourceIDDuplicate", map[string]any{"id": source.ID})
		}
		prefix, err := imageSSHCommandPrefix(source)
		if err != nil {
			return ImageSource{}, err
		}
		source.DockerCommand = strings.Join(prefix, " ")
		if source.SSHProfileID != "" {
			if !validConfigValue(source.SSHProfileID, 128) {
				return ImageSource{}, userError("errors.config.sshProfileIDInvalid")
			}
			if source.Name == "" {
				if name := sshProfileNames[source.SSHProfileID]; name != "" {
					source.Name = name
				} else {
					source.Name = source.SSHProfileID
				}
			}
			if !validTextValue(source.Name, 128) {
				return ImageSource{}, userError("errors.config.sshImageSourceNameInvalid")
			}
			source.SSHHost = ""
			source.SSHPort = 0
			source.SSHUsername = ""
			source.SSHPassword = ""
			source.SSHPrivateKey = ""
			source.SSHPrivateKeyPath = ""
			source.SSHKeyPassphrase = ""
			source.RegistryURL = ""
			source.RegistryUsername = ""
			source.RegistryPassword = ""
			source.RegistryTransport = ""
			source.RegistryCAPath = ""
			source.RegistryCAPEM = ""
			source.RegistryRepositories = nil
			break
		}
		// SSH 来源必须引用 SSHProfiles；未绑定配置的来源不保留。
		if !validSSHHost(source.SSHHost) {
			return ImageSource{}, userError("errors.config.sshHostInvalid")
		}
		if source.SSHPort < 0 || source.SSHPort > 65535 {
			return ImageSource{}, userError("errors.config.sshPortOutOfRange")
		}
		if source.SSHUsername != "" && (!validConfigValue(source.SSHUsername, 256) || strings.HasPrefix(source.SSHUsername, "-")) {
			return ImageSource{}, userError("errors.config.sshUsernameInvalid")
		}
		if !validSecretValue(source.SSHPassword, 4096) {
			return ImageSource{}, userError("errors.config.sshPasswordInvalid")
		}
		if !validSecretValue(source.SSHPrivateKey, 128<<10) {
			return ImageSource{}, userError("errors.config.sshPrivateKeyInvalid")
		}
		if source.SSHPrivateKeyPath != "" && (!validPathValue(source.SSHPrivateKeyPath, 4096) || strings.HasPrefix(source.SSHPrivateKeyPath, "-")) {
			return ImageSource{}, userError("errors.config.sshPrivateKeyPathInvalid")
		}
		if !validSecretValue(source.SSHKeyPassphrase, 4096) {
			return ImageSource{}, userError("errors.config.sshKeyPassphraseInvalid")
		}
		if source.SSHKeyPassphrase != "" && source.SSHPrivateKey == "" && source.SSHPrivateKeyPath == "" {
			return ImageSource{}, userError("errors.config.sshKeyPassphraseWithoutKey")
		}
		if source.SSHPort == 0 {
			source.SSHPort = 22
		}
		if source.Name == "" {
			source.Name = source.SSHHost
		}
		if !validTextValue(source.Name, 128) {
			return ImageSource{}, userError("errors.config.sshImageSourceNameInvalid")
		}
		source.RegistryURL = ""
		source.RegistryUsername = ""
		source.RegistryPassword = ""
		source.RegistryTransport = ""
		source.RegistryCAPath = ""
		source.RegistryCAPEM = ""
		source.RegistryRepositories = nil
	case "registry":
		if source.ID == localImageSourceID {
			return ImageSource{}, userError("errors.config.registryImageSourceIDForbiddenLocal")
		}
		if !validImageSourceID(source.ID) {
			return ImageSource{}, userError("errors.config.registryImageSourceIDInvalid")
		}
		if seen[source.ID] {
			return ImageSource{}, userErrorParams("errors.config.imageSourceIDDuplicate", map[string]any{"id": source.ID})
		}
		mode, ok := registryTransportMode(source.RegistryTransport)
		if !ok {
			return ImageSource{}, userError("errors.config.registryTransportInvalid")
		}
		source.RegistryTransport = mode
		source.RegistryURL, ok = normalizeRegistryURL(source.RegistryURL)
		if !ok {
			return ImageSource{}, userError("errors.config.registryURLInvalid")
		}
		scheme := "https"
		if strings.HasPrefix(source.RegistryURL, "http://") {
			scheme = "http"
		}
		if !registrySchemeMatches(mode, scheme) {
			return ImageSource{}, userError("errors.config.registryURLSchemeMismatch")
		}
		if !validSecretValue(source.RegistryPassword, 4096) {
			return ImageSource{}, userError("errors.config.registryPasswordInvalid")
		}
		if source.RegistryPassword != "" && source.RegistryUsername == "" {
			return ImageSource{}, userError("errors.config.registryPasswordWithoutUsername")
		}
		if source.RegistryUsername != "" && !validTextValue(source.RegistryUsername, 256) {
			return ImageSource{}, userError("errors.config.registryUsernameInvalid")
		}
		if source.Name == "" {
			source.Name = source.RegistryURL
		}
		if !validTextValue(source.Name, 128) {
			return ImageSource{}, userError("errors.config.registryImageSourceNameInvalid")
		}
		if mode != registryTransportTLSCustomCA {
			source.RegistryCAPath = ""
			source.RegistryCAPEM = ""
		} else if err := validateRegistryCustomCA(source); err != nil {
			return ImageSource{}, err
		}
		repositories, err := normalizeRegistryRepositories(source)
		if err != nil {
			return ImageSource{}, err
		}
		source.RegistryRepositories = repositories
		source.SSHHost = ""
		source.SSHPort = 0
		source.SSHUsername = ""
		source.SSHPassword = ""
		source.SSHPrivateKey = ""
		source.SSHPrivateKeyPath = ""
		source.SSHKeyPassphrase = ""
		source.SSHProfileID = ""
		source.DockerCommand = ""
		source.SudoPassword = ""
	default:
		return ImageSource{}, userErrorParams("errors.config.imageSourceKindUnknown", map[string]any{"kind": source.Kind})
	}
	seen[source.ID] = true
	return source, nil
}

func normalizeRegistryRepositories(source ImageSource) ([]string, error) {
	if len(source.RegistryRepositories) == 0 {
		return nil, nil
	}
	seen := make(map[string]bool, len(source.RegistryRepositories))
	result := make([]string, 0, len(source.RegistryRepositories))
	for _, raw := range source.RegistryRepositories {
		repo := strings.Trim(strings.TrimSpace(raw), "/")
		if repo == "" {
			continue
		}
		if strings.ContainsAny(repo, ":@ \t\r\n\x00") {
			return nil, userErrorParams("errors.config.registryRepositoryInvalid", map[string]any{"repository": repo})
		}
		if _, err := registryRepository(source, repo); err != nil {
			return nil, userErrorParams("errors.config.registryRepositoryInvalid", map[string]any{"repository": repo})
		}
		if seen[repo] {
			continue
		}
		if len(result) >= maxRegistryRepositories {
			return nil, userError("errors.image.registryRepositoryLimitExceeded")
		}
		seen[repo] = true
		result = append(result, repo)
	}
	if len(result) == 0 {
		return nil, nil
	}
	return result, nil
}

// sshProfileNameMap 建立 SSH 配置 ID 到名称的映射，供镜像来源默认名称使用。
func sshProfileNameMap(profiles []SSHProfile) map[string]string {
	names := make(map[string]string, len(profiles))
	for _, profile := range profiles {
		if name := strings.TrimSpace(profile.Name); name != "" {
			names[profile.ID] = name
		}
	}
	return names
}

func normalizeImageSources(
	sources []ImageSource,
	sshProfileNames map[string]string,
) []ImageSource {
	result := make([]ImageSource, 0, len(sources)+1)
	seen := make(map[string]bool, len(sources)+1)
	hasLocal := false
	for _, source := range sources {
		if normalized, err := normalizeImageSource(source, seen, &hasLocal, sshProfileNames); err == nil {
			result = append(result, normalized)
		}
	}
	if !hasLocal {
		result = append([]ImageSource{{ID: localImageSourceID, Name: "本机", Kind: "local"}}, result...)
	}
	return result
}

// normalizeServiceTargets 保证本机目标唯一且始终存在，保留来源顺序并清理重复或非法的目标；
// 已失效的 SSH 引用会被保留，交由界面展示并修复（与镜像/文件来源一致）。
func normalizeServiceTargets(
	targets []ServiceTarget,
	sshProfileNames map[string]string,
) []ServiceTarget {
	result := make([]ServiceTarget, 0, len(targets)+1)
	seen := make(map[string]bool, len(targets)+1)
	hasLocal := false
	for _, target := range targets {
		target.ID = strings.TrimSpace(target.ID)
		target.Name = strings.TrimSpace(target.Name)
		target.Kind = strings.TrimSpace(strings.ToLower(target.Kind))
		target.SSHProfileID = strings.TrimSpace(target.SSHProfileID)
		if target.ID == "local" || target.Kind == "local" {
			if !hasLocal {
				result = append(result, defaultServiceTargets()[0])
				seen["local"] = true
				hasLocal = true
			}
			continue
		}
		if target.Kind != "ssh" {
			continue
		}
		if target.SSHProfileID == "" {
			continue
		}
		target.ID = "ssh:" + target.SSHProfileID
		target.Kind = "ssh"
		if seen[target.ID] {
			continue
		}
		seen[target.ID] = true
		if name := sshProfileNames[target.SSHProfileID]; name != "" && target.Name == "" {
			target.Name = name
		}
		if target.Name == "" {
			target.Name = target.SSHProfileID
		}
		result = append(result, target)
	}
	if !hasLocal {
		result = append([]ServiceTarget{defaultServiceTargets()[0]}, result...)
	}
	return result
}

// imageSourceIdentifier 返回用于错误提示的来源标识，优先 Name，其次 ID、Kind。
func imageSourceIdentifier(source ImageSource) string {
	if name := strings.TrimSpace(source.Name); name != "" {
		return name
	}
	if id := strings.TrimSpace(source.ID); id != "" {
		return id
	}
	return strings.TrimSpace(source.Kind)
}

// imageSourceValidationError 依据来源标识构造镜像来源校验错误。
// 标识缺失（来源字段全空）时使用不带名称的文案，避免在参数里出现未翻译的占位文本。
func imageSourceValidationError(index int, source ImageSource, cause error) error {
	if identifier := imageSourceIdentifier(source); identifier != "" {
		return userErrorParamsCause("errors.config.imageSourceInvalid", map[string]any{"index": index, "name": identifier}, cause)
	}
	return userErrorParamsCause("errors.config.imageSourceInvalidUnnamed", map[string]any{"index": index}, cause)
}

// validateImageSourcesForSave 严格校验客户端提交的镜像来源；任一来源无法合法规范化
// 即返回错误，并携带来源标识（优先 Name/ID）与序号。与 normalizeImageSources 共用
// normalizeImageSource 同一套校验规则，避免复制。
func validateImageSourcesForSave(sources []ImageSource) error {
	seen := make(map[string]bool, len(sources))
	for i, source := range sources {
		if _, err := normalizeImageSource(source, seen, nil, nil); err != nil {
			return imageSourceValidationError(i+1, source, err)
		}
	}
	return nil
}

// ValidateImageSource 校验并规范化单个镜像来源，但不会写入配置。
// 编辑镜像来源时用它尽早反馈输入错误，最终 Save 仍会校验完整列表。
func (s *ConfigService) ValidateImageSource(source ImageSource) (ImageSource, error) {
	profiles := s.GetSSHProfiles()
	normalized, err := normalizeImageSource(
		source,
		make(map[string]bool, 1),
		nil,
		sshProfileNameMap(profiles),
	)
	if err != nil || normalized.Kind != "ssh" || normalized.SSHProfileID == "" {
		return normalized, err
	}
	for _, profile := range profiles {
		if profile.ID == normalized.SSHProfileID {
			return normalized, nil
		}
	}
	return ImageSource{}, userErrorParams("errors.config.imageSourceSSHProfileNotFound", map[string]any{"name": imageSourceIdentifier(normalized)})
}

// SaveImageSources 只持久化镜像管理拥有的设置，包括来源自己的 sudo 密码。
// SSH 来源在原子写入时必须引用现有全局 SSH 配置，SSH 登录凭据仍由该配置管理。
func (s *ConfigService) SaveImageSources(dockerCLIPath string, imageSources []ImageSource) error {
	imageSources = append([]ImageSource(nil), imageSources...)
	return s.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		seen := make(map[string]bool, len(imageSources))
		normalized := make([]ImageSource, 0, len(imageSources))
		profiles := make(map[string]struct{}, len(cfg.SSHProfiles))
		for _, profile := range cfg.SSHProfiles {
			profiles[profile.ID] = struct{}{}
		}
		profileNames := sshProfileNameMap(cfg.SSHProfiles)
		for index, source := range imageSources {
			item, err := normalizeImageSource(source, seen, nil, profileNames)
			if err != nil {
				return imageSourceValidationError(index+1, source, err)
			}
			if item.Kind == "ssh" {
				if item.SSHProfileID == "" {
					return userErrorParams("errors.config.imageSourceMissingSSHProfile", map[string]any{"name": imageSourceIdentifier(item)})
				}
				if _, ok := profiles[item.SSHProfileID]; !ok {
					return userErrorParams("errors.config.imageSourceSSHProfileNotFound", map[string]any{"name": imageSourceIdentifier(item)})
				}
			}
			normalized = append(normalized, item)
		}
		cfg.DockerCLIPath = dockerCLIPath
		cfg.ImageSources = normalized
		return nil
	})
}

// GetNetworkTestSettings 返回网络测试工具保存的配置。
func (s *ConfigService) GetNetworkTestSettings() NetworkTestSettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cfg.NetworkTestSettings
}

// SaveNetworkTestSettings 只更新网络测试工具拥有的配置项。
func (s *ConfigService) SaveNetworkTestSettings(settings NetworkTestSettings) error {
	return s.updateConfigAllowDanglingRefs(func(cfg *Config) error {
		cfg.NetworkTestSettings = settings
		return nil
	})
}

// ResolveSSHHostKeyPrompt 响应前端显示的 SSH 主机指纹确认。
func (s *ConfigService) ResolveSSHHostKeyPrompt(promptID string, accepted bool) error {
	return resolveSSHHostKeyPrompt(promptID, accepted)
}

// GetSSHKnownHosts 返回应用内保存的 SSH 主机指纹记录。
func (s *ConfigService) GetSSHKnownHosts() ([]SSHKnownHost, error) {
	return applicationSSHKnownHostStore().list()
}

// UpdateSSHKnownHost 更新应用内保存的 SSH 主机指纹记录。
func (s *ConfigService) UpdateSSHKnownHost(entry SSHKnownHost) (SSHKnownHost, error) {
	return applicationSSHKnownHostStore().update(entry)
}

// DeleteSSHKnownHost 删除应用内保存的 SSH 主机指纹记录。
func (s *ConfigService) DeleteSSHKnownHost(id string) error {
	return applicationSSHKnownHostStore().delete(id)
}
