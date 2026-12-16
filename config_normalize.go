package main

import "strings"

func normalizeThemeID(theme string, defaultID string) string {
	if theme != defaultID {
		return defaultID
	}
	return theme
}

// normalizeTabWidth 把标签宽度归到最近的合法档位。非正数按最小档位处理。
func normalizeTabWidth(value int) int {
	nearest := tabWidthOptions[0]
	for _, option := range tabWidthOptions[1:] {
		if absInt(value-option) < absInt(value-nearest) {
			nearest = option
		}
	}
	return nearest
}

// normalizeWindowOpacity 把透明度收到 30–100。缺字段不会走到这里：读取时先填入 defaultConfig 的 100。
func normalizeWindowOpacity(value int) int {
	if value < minWindowOpacity {
		return minWindowOpacity
	}
	if value > maxWindowOpacity {
		return maxWindowOpacity
	}
	return value
}

func normalizeDockerCLIPath(path string) string {
	path = strings.TrimSpace(path)
	if path == "" || !validPathValue(path, 4096) || strings.HasPrefix(path, "-") {
		return ""
	}
	return path
}

func normalizeFavoritePaths(paths []string) []string {
	const maxFavoritePaths = 128
	normalized := make([]string, 0, min(len(paths), maxFavoritePaths))
	seen := make(map[string]struct{}, len(paths))
	for _, favoritePath := range paths {
		favoritePath = strings.TrimSpace(favoritePath)
		if favoritePath == "" || !validPathValue(favoritePath, 4096) {
			continue
		}
		favoritePath = normalizedRemotePath(favoritePath)
		if _, ok := seen[favoritePath]; ok {
			continue
		}
		seen[favoritePath] = struct{}{}
		normalized = append(normalized, favoritePath)
		if len(normalized) == maxFavoritePaths {
			break
		}
	}
	return normalized
}

func normalizeConfig(cfg Config) Config {
	if cfg.TaskConcurrency < 1 || cfg.TaskConcurrency > 16 {
		cfg.TaskConcurrency = 4
	}
	if cfg.TaskChunkConcurrency < 1 || cfg.TaskChunkConcurrency > 16 {
		cfg.TaskChunkConcurrency = 4
	}
	// 缺失或越界（含旧配置文件里的 0）都回退默认值，避免出现折叠 0 行的非法状态。
	if cfg.ServiceLogCollapseLines < minServiceLogCollapseLines || cfg.ServiceLogCollapseLines > maxServiceLogCollapseLines {
		cfg.ServiceLogCollapseLines = defaultServiceLogCollapseLines
	}
	switch cfg.TaskNotificationMode {
	case "off", "always", "unfocused":
	default:
		cfg.TaskNotificationMode = "unfocused"
	}
	switch cfg.TabCloseActivation {
	case "previous", "next", "recent":
	default:
		cfg.TabCloseActivation = "recent"
	}
	switch cfg.TabCloseButton {
	case "always", "hover", "never":
	default:
		cfg.TabCloseButton = "always"
	}
	switch cfg.TabWidthMode {
	case "fixed", "auto":
	default:
		cfg.TabWidthMode = "fixed"
	}
	// 自适应模式只影响渲染，仍保留存储的档位，切回固定时继续用它。
	cfg.TabWidth = normalizeTabWidth(cfg.TabWidth)
	cfg.TextGeneratorSources = normalizeTextGeneratorSources(cfg.TextGeneratorSources)
	cfg.DockerCLIPath = normalizeDockerCLIPath(cfg.DockerCLIPath)
	cfg.SSHProfiles = normalizeSSHProfiles(cfg.SSHProfiles)
	cfg.NetworkTestSources = normalizeNetworkTestSources(cfg.NetworkTestSources, sshProfileNameMap(cfg.SSHProfiles))
	cfg.ImageSources = normalizeImageSources(cfg.ImageSources, sshProfileNameMap(cfg.SSHProfiles))
	if cfg.FileSources == nil {
		cfg.FileSources = []FileSource{}
	}
	for index := range cfg.FileSources {
		cfg.FileSources[index].FavoritePaths = normalizeFavoritePaths(cfg.FileSources[index].FavoritePaths)
		cfg.FileSources[index].SSHProfileID = strings.TrimSpace(cfg.FileSources[index].SSHProfileID)
	}
	cfg.ServiceTargets = normalizeServiceTargets(cfg.ServiceTargets, sshProfileNameMap(cfg.SSHProfiles))
	cfg.PortSources = normalizePortSources(cfg.PortSources, sshProfileNameMap(cfg.SSHProfiles))
	// 转发来源单独规范化：缺字段或空列表只补本机，不从占用来源复制 SSH。
	cfg.PortForwardSources = normalizePortSources(cfg.PortForwardSources, sshProfileNameMap(cfg.SSHProfiles))
	cfg.PortForwards = normalizePortForwards(cfg.PortForwards)
	cfg.PortColumnWidths = normalizePortColumnWidths(cfg.PortColumnWidths, cfg.PortSources)
	validSidebarTool := make(map[string]bool, len(defaultSidebarToolIDs))
	for _, id := range defaultSidebarToolIDs {
		validSidebarTool[id] = true
	}
	if cfg.SidebarTools == nil {
		cfg.SidebarTools = defaultSidebarTools()
	} else {
		tools := make([]SidebarToolConfig, 0, len(defaultSidebarToolIDs))
		seen := make(map[string]bool, len(defaultSidebarToolIDs))
		for _, tool := range cfg.SidebarTools {
			if validSidebarTool[tool.ID] && !seen[tool.ID] {
				tools = append(tools, tool)
				seen[tool.ID] = true
			}
		}
		for _, id := range defaultSidebarToolIDs {
			// 先按原规则补齐其余缺失工具（包括缺失的 ports），port-forwards 留到下面插到 ports 后面。
			if id == "port-forwards" || seen[id] {
				continue
			}
			tools = append(tools, SidebarToolConfig{ID: id, Enabled: true})
			seen[id] = true
		}
		if !seen["port-forwards"] {
			tools = insertPortForwardsToolAfterPorts(tools)
		}
		cfg.SidebarTools = tools
	}
	trayTools := []string{"json", "time-convert", "text", "base64", "diff", "jwt", "url"}
	validTrayTool := make(map[string]bool, len(trayTools))
	for _, id := range trayTools {
		validTrayTool[id] = true
	}
	if cfg.TrayMatchTools == nil {
		cfg.TrayMatchTools = append([]string(nil), trayTools...)
	} else {
		matched := make([]string, 0, len(cfg.TrayMatchTools))
		seen := make(map[string]bool, len(trayTools))
		for _, id := range cfg.TrayMatchTools {
			if validTrayTool[id] && !seen[id] {
				matched = append(matched, id)
				seen[id] = true
			}
		}
		if len(matched) == 0 {
			matched = append([]string(nil), trayTools...)
		}
		cfg.TrayMatchTools = matched
	}
	if cfg.DiffClipboardTargetMode == "" {
		cfg.DiffClipboardTargetMode = "alternate"
	}
	if cfg.DiffClipboardTargetMode == "off" {
		matched := cfg.TrayMatchTools[:0]
		for _, id := range cfg.TrayMatchTools {
			if id != "diff" {
				matched = append(matched, id)
			}
		}
		if len(matched) == 0 {
			matched = []string{"json", "time-convert", "text", "base64", "jwt", "url"}
		}
		cfg.TrayMatchTools = matched
	}
	switch cfg.ThemeMode {
	case "light", "dark", "system":
	default:
		cfg.ThemeMode = "dark"
	}
	cfg.LightTheme = normalizeThemeID(cfg.LightTheme, "default-light")
	cfg.DarkTheme = normalizeThemeID(cfg.DarkTheme, "default-dark")
	cfg.WindowOpacity = normalizeWindowOpacity(cfg.WindowOpacity)
	switch cfg.DiffClipboardTargetMode {
	case "off", "alternate", "before", "after":
	default:
		cfg.DiffClipboardTargetMode = "alternate"
	}
	switch cfg.CodeEditorFontSize {
	case 12, 14, 16, 18:
	default:
		cfg.CodeEditorFontSize = 16
	}
	timeResults := []string{"local", "dateTime", "dateOnly", "timeOnly", "zonedIso8601", "rfc3339", "utc", "compact", "underscore", "unixSeconds", "unixMilliseconds", "unixNanoseconds"}
	validTimeResult := make(map[string]bool, len(timeResults))
	for _, id := range timeResults {
		validTimeResult[id] = true
	}
	seenTimeResult := make(map[string]bool, len(timeResults))
	order := make([]string, 0, len(timeResults))
	for _, id := range cfg.TimeResultOrder {
		if validTimeResult[id] && !seenTimeResult[id] {
			order = append(order, id)
			seenTimeResult[id] = true
		}
	}
	for _, id := range timeResults {
		if !seenTimeResult[id] {
			order = append(order, id)
		}
	}
	cfg.TimeResultOrder = order
	hidden := make([]string, 0, len(cfg.HiddenTimeResults))
	seenHidden := make(map[string]bool, len(timeResults))
	for _, id := range cfg.HiddenTimeResults {
		if validTimeResult[id] && !seenHidden[id] {
			hidden = append(hidden, id)
			seenHidden[id] = true
		}
	}
	cfg.HiddenTimeResults = hidden
	switch cfg.TimeWeekStart {
	case "monday", "sunday":
	default:
		cfg.TimeWeekStart = "monday"
	}
	cfg.NtpServers = normalizeNtpServers(cfg.NtpServers)
	cfg.NetworkTestSettings = normalizeNetworkTestSettings(cfg.NetworkTestSettings)
	return cfg
}

func normalizeNetworkTestSettings(settings NetworkTestSettings) NetworkTestSettings {
	if settings.TimeoutSeconds < 1 || settings.TimeoutSeconds > 300 {
		settings.TimeoutSeconds = 30
	}
	if settings.MaxRedirects < 0 || settings.MaxRedirects > 10 {
		settings.MaxRedirects = 10
	}
	settings.Method = strings.TrimSpace(settings.Method)
	if settings.Method == "" {
		settings.Method = "GET"
	}
	// User-Agent 会原样写进请求报文：去掉首尾空白与 CR/LF，其余按用户输入保留。
	settings.UserAgent = sanitizeHeaderValue(strings.TrimSpace(settings.UserAgent))
	switch settings.ProxyType {
	case "", "system", "http", "socks5":
	default:
		settings.ProxyType = ""
		settings.ProxyAddress = ""
	}
	switch settings.DNSMode {
	case "system", "custom", "proxy":
	default:
		settings.DNSMode = "system"
		settings.DNSAddress = ""
	}
	if settings.DNSMode == "proxy" && settings.ProxyType != "socks5" && settings.ProxyType != "system" {
		settings.DNSMode = "system"
	}
	return settings
}

func normalizeTextGeneratorSources(sources []TextGeneratorSource) []TextGeneratorSource {
	if sources == nil {
		return []TextGeneratorSource{}
	}
	result := make([]TextGeneratorSource, 0, len(sources))
	seen := make(map[string]bool, len(sources))
	for _, source := range sources {
		source.ID = strings.TrimSpace(source.ID)
		source.Name = strings.TrimSpace(source.Name)
		if source.ID == "" || source.Name == "" || source.Content == "" || seen[source.ID] {
			continue
		}
		if source.Mode != "line" {
			source.Mode = "character"
		}
		seen[source.ID] = true
		result = append(result, source)
	}
	return result
}
