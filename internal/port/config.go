package port

import (
	"strings"
)

const (
	ColumnMinWidth = 56
	ColumnMaxWidth = 800
	ColumnMaxCount = 32
)

// DefaultSources 返回默认的本机端口来源。
func DefaultSources() []Source {
	return []Source{{ID: "local", Name: "本机", Kind: "local"}}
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

// NormalizeSources 规范化读取时的来源列表，确保本机始终存在且保留有效 SSH 来源。
func NormalizeSources(sources []Source, profileNames map[string]string) []Source {
	result := make([]Source, 0, len(sources)+1)
	seen := make(map[string]bool, len(sources)+1)
	hasLocal := false
	for _, source := range sources {
		id := strings.TrimSpace(source.ID)
		kind := strings.ToLower(strings.TrimSpace(source.Kind))
		profileID := strings.TrimSpace(source.SSHProfileID)
		if id == "local" || kind == "local" {
			if !hasLocal {
				result = append(result, DefaultSources()[0])
				seen["local"] = true
				hasLocal = true
			}
			continue
		}
		if id == "" || seen[id] || kind != "ssh" || profileID == "" {
			continue
		}
		name := strings.TrimSpace(source.Name)
		if name == "" || name == profileID {
			name = profileNames[profileID]
		}
		if name == "" {
			continue
		}
		seen[id] = true
		result = append(result, Source{ID: id, Name: name, Kind: "ssh", SSHProfileID: profileID})
	}
	if !hasLocal {
		result = append([]Source{DefaultSources()[0]}, result...)
	}
	return result
}

// NormalizeSavedSources 校验前端提交的来源列表。占用和转发各保存一份，规则相同：本机始终留下，其余只能是 SSH。
func NormalizeSavedSources(sources []Source, profileNames map[string]string) ([]Source, error) {
	normalized := make([]Source, 0, len(sources)+1)
	seen := make(map[string]bool, len(sources)+1)
	hasLocal := false
	for index, source := range sources {
		if strings.TrimSpace(source.ID) == "local" || strings.EqualFold(strings.TrimSpace(source.Kind), "local") {
			if !hasLocal {
				normalized = append(normalized, DefaultSources()[0])
				seen["local"] = true
				hasLocal = true
			}
			continue
		}
		id := strings.TrimSpace(source.ID)
		name := strings.TrimSpace(source.Name)
		profileID := strings.TrimSpace(source.SSHProfileID)
		if !validConfigValue(id, 128) || seen[id] || !validTextValue(name, 128) || !validConfigValue(profileID, 128) {
			return nil, userErrorParams("errors.port.invalidSource", map[string]any{"index": index + 1})
		}
		if _, ok := profileNames[profileID]; !ok {
			return nil, userErrorParams("errors.port.sourceProfileNotFound", map[string]any{"index": index + 1})
		}
		seen[id] = true
		normalized = append(normalized, Source{ID: id, Name: name, Kind: "ssh", SSHProfileID: profileID})
	}
	if !hasLocal {
		normalized = append([]Source{DefaultSources()[0]}, normalized...)
	}
	return normalized, nil
}

func validForwardPort(port int) bool { return port > 0 && port <= 65535 }

func validForwardHost(host string) bool {
	if host == "" || len(host) > 255 {
		return false
	}
	return !strings.ContainsAny(host, " \t\r\n/\\")
}

// NormalizeForward 校验并补全端口转发请求参数。
func NormalizeForward(request ForwardRequest) (ForwardRequest, error) {
	request.Name = strings.TrimSpace(request.Name)
	request.SourceID = strings.TrimSpace(request.SourceID)
	request.ListenHost = strings.TrimSpace(request.ListenHost)
	request.TargetHost = strings.TrimSpace(request.TargetHost)
	if request.ListenHost == "" {
		request.ListenHost = "127.0.0.1"
	}
	if request.TargetHost == "" {
		request.TargetHost = "127.0.0.1"
	}
	// 名称可选；留空时界面回退到监听地址作为显示名。
	if request.Name != "" && !validTextValue(request.Name, 64) {
		return request, userError("errors.port.invalidForward")
	}
	if request.SourceID == "" || request.SourceID == "local" || (request.Direction != "local" && request.Direction != "remote") || !validForwardHost(request.ListenHost) || !validForwardHost(request.TargetHost) || !validForwardPort(request.ListenPort) || !validForwardPort(request.TargetPort) {
		return request, userError("errors.port.invalidForward")
	}
	return request, nil
}

// NormalizeForwards 通过 NormalizeForward 统一校验转发定义，丢弃非法或重复项。
// 来源已失效（引用的 Source 被删除）的定义会保留，交由界面提示，不在此处静默删除。
func NormalizeForwards(forwards []ForwardConfig) []ForwardConfig {
	result := make([]ForwardConfig, 0, len(forwards))
	seen := make(map[string]bool, len(forwards))
	for _, forward := range forwards {
		forward.ID = strings.TrimSpace(forward.ID)
		if forward.ID == "" || seen[forward.ID] {
			continue
		}
		request, err := NormalizeForward(ForwardRequest{
			Name:       forward.Name,
			SourceID:   forward.SourceID,
			Direction:  forward.Direction,
			ListenHost: forward.ListenHost,
			ListenPort: forward.ListenPort,
			TargetHost: forward.TargetHost,
			TargetPort: forward.TargetPort,
		})
		if err != nil {
			continue
		}
		seen[forward.ID] = true
		result = append(result, ForwardConfig{
			ID:         forward.ID,
			Name:       request.Name,
			SourceID:   request.SourceID,
			Direction:  request.Direction,
			ListenHost: request.ListenHost,
			ListenPort: request.ListenPort,
			TargetHost: request.TargetHost,
			TargetPort: request.TargetPort,
		})
	}
	return result
}

// normalizeColumnWidths 把列宽收敛到可用范围；列顺序与含义由前端列定义决定，这里只做边界保护。
func normalizeColumnWidths(widths []int) []int {
	result := make([]int, 0, min(len(widths), ColumnMaxCount))
	for _, width := range widths {
		if len(result) == ColumnMaxCount {
			break
		}
		if width < ColumnMinWidth {
			width = ColumnMinWidth
		}
		if width > ColumnMaxWidth {
			width = ColumnMaxWidth
		}
		result = append(result, width)
	}
	return result
}

// NormalizeHostColumnWidths 丢弃已不存在主机的列宽，避免来源删除后留下孤儿配置。
func NormalizeHostColumnWidths(widths ColumnWidths, sources []Source) ColumnWidths {
	valid := make(map[string]bool, len(sources))
	for _, source := range sources {
		valid[source.ID] = true
	}
	ports := make(map[string][]int, len(widths.Ports))
	for host, value := range widths.Ports {
		host = strings.TrimSpace(host)
		if !valid[host] {
			continue
		}
		if normalized := normalizeColumnWidths(value); len(normalized) > 0 {
			ports[host] = normalized
		}
	}
	return ColumnWidths{Ports: ports, Forwards: normalizeColumnWidths(widths.Forwards)}
}

func sshProfileIDForSource(id string, sources []Source, profileNames map[string]string) (string, error) {
	var profileID string
	for _, source := range sources {
		if source.ID == id && source.Kind == "ssh" {
			profileID = source.SSHProfileID
			break
		}
	}
	if profileID == "" {
		return "", userError("errors.port.sourceNotFound")
	}
	if _, ok := profileNames[profileID]; !ok {
		return "", userError("errors.port.profileNotFound")
	}
	return profileID, nil
}
