package servicemanager

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type dockerInspect struct {
	ID      string `json:"Id"`
	Name    string `json:"Name"`
	Created string `json:"Created"`
	SizeRw  int64  `json:"SizeRw"`
	Config  struct {
		Image      string            `json:"Image"`
		Labels     map[string]string `json:"Labels"`
		Cmd        []string          `json:"Cmd"`
		Entrypoint []string          `json:"Entrypoint"`
	} `json:"Config"`
	State struct {
		Status  string `json:"Status"`
		Running bool   `json:"Running"`
	} `json:"State"`
	NetworkSettings struct {
		Ports map[string][]struct {
			HostIP   string `json:"HostIp"`
			HostPort string `json:"HostPort"`
		} `json:"Ports"`
		Networks map[string]any `json:"Networks"`
	} `json:"NetworkSettings"`
	Mounts     []dockerMount `json:"Mounts"`
	HostConfig struct {
		Binds         []string `json:"Binds"`
		RestartPolicy struct {
			Name string `json:"Name"`
		} `json:"RestartPolicy"`
	} `json:"HostConfig"`
}

type dockerMount struct {
	Name        string `json:"Name"`
	Source      string `json:"Source"`
	Destination string `json:"Destination"`
	Type        string `json:"Type"`
}

func orderedDockerMounts(item dockerInspect) []dockerMount {
	if len(item.HostConfig.Binds) == 0 || len(item.Mounts) < 2 {
		return item.Mounts
	}
	ordered := make([]dockerMount, 0, len(item.Mounts))
	used := make([]bool, len(item.Mounts))
	for _, bind := range item.HostConfig.Binds {
		for index, mount := range item.Mounts {
			if used[index] || !dockerBindTargetsMount(bind, mount.Destination) {
				continue
			}
			ordered = append(ordered, mount)
			used[index] = true
			break
		}
	}
	for index, mount := range item.Mounts {
		if !used[index] {
			ordered = append(ordered, mount)
		}
	}
	return ordered
}

func dockerBindTargetsMount(bind, destination string) bool {
	return strings.HasSuffix(bind, ":"+destination) || strings.Contains(bind, ":"+destination+":")
}

func (s *Service) listContainers(ctx context.Context, source TargetSource, cli string) ([]DockerContainer, error) {
	idsOut, err := s.run(ctx, source, cli, "container", "ls", "-aq", "--no-trunc")
	if err != nil {
		return nil, err
	}
	ids := strings.Fields(string(idsOut))
	if len(ids) == 0 {
		return []DockerContainer{}, nil
	}
	args := append([]string{"container", "inspect"}, ids...)
	out, err := s.run(ctx, source, cli, args...)
	if err != nil {
		return nil, err
	}
	var raw []dockerInspect
	if err := json.Unmarshal(out, &raw); err != nil {
		return nil, s.userError("errors.service.dockerInventoryParseFailed")
	}
	containers := make([]DockerContainer, 0, len(raw))
	for _, item := range raw {
		containers = append(containers, dockerContainerFromInspect(item))
	}
	sort.Slice(containers, func(i, j int) bool { return containers[i].Name < containers[j].Name })
	return containers, nil
}

func dockerContainerFromInspect(item dockerInspect) DockerContainer {
	ports := []string{}
	for internal, values := range item.NetworkSettings.Ports {
		for _, value := range values {
			ports = append(ports, value.HostIP+":"+value.HostPort+"→"+internal)
		}
	}
	sort.Strings(ports)
	labels := item.Config.Labels
	if labels == nil {
		labels = map[string]string{}
	}
	return DockerContainer{
		ID:             item.ID,
		Name:           strings.TrimPrefix(item.Name, "/"),
		Image:          item.Config.Image,
		Status:         item.State.Status,
		Running:        item.State.Running,
		CreatedAt:      item.Created,
		Ports:          ports,
		Labels:         labels,
		ComposeProject: labels["com.docker.compose.project"],
		ComposeService: labels["com.docker.compose.service"],
	}
}

func groupDockerContainers(containers []DockerContainer) ([]DockerComposeGroup, []DockerContainer) {
	byProject := map[string][]DockerContainer{}
	standalone := []DockerContainer{}
	for _, c := range containers {
		if c.ComposeProject == "" {
			standalone = append(standalone, c)
		} else {
			byProject[c.ComposeProject] = append(byProject[c.ComposeProject], c)
		}
	}
	groups := make([]DockerComposeGroup, 0, len(byProject))
	for name, items := range byProject {
		sort.Slice(items, func(i, j int) bool { return items[i].Name < items[j].Name })
		groups = append(groups, DockerComposeGroup{ID: "compose:" + name, Name: name, Containers: items})
	}
	sort.Slice(groups, func(i, j int) bool { return groups[i].Name < groups[j].Name })
	return groups, standalone
}

func (s *Service) GetDockerContainerDetail(ctx context.Context, targetID, id string) (result DockerContainerDetail, err error) {
	defer func() {
		if errors.Is(ctx.Err(), context.Canceled) {
			result, err = DockerContainerDetail{}, nil
		}
	}()
	if errors.Is(ctx.Err(), context.Canceled) {
		return DockerContainerDetail{}, nil
	}
	target, source, cli, err := s.targetSnapshot(targetID)
	_ = target
	if err != nil {
		return DockerContainerDetail{}, err
	}
	if !validContainerID(id) {
		return DockerContainerDetail{}, s.userError("errors.service.containerIDInvalid")
	}
	queryCtx, cancel := context.WithTimeout(ctx, serviceCommandTimeout)
	defer cancel()
	out, err := s.run(queryCtx, source, cli, "container", "inspect", id)
	if err != nil {
		if errors.Is(queryCtx.Err(), context.Canceled) {
			return DockerContainerDetail{}, nil
		}
		return DockerContainerDetail{}, err
	}
	var raw []dockerInspect
	if json.Unmarshal(out, &raw) != nil || len(raw) != 1 {
		return DockerContainerDetail{}, s.userError("errors.service.dockerDetailParseFailed")
	}
	v := raw[0]
	detail := DockerContainerDetail{
		Container:     dockerContainerFromInspect(v),
		Command:       v.Config.Cmd,
		Entrypoint:    v.Config.Entrypoint,
		Mounts:        []string{},
		Networks:      []string{},
		RestartPolicy: v.HostConfig.RestartPolicy.Name,
	}
	for _, m := range orderedDockerMounts(v) {
		detail.Mounts = append(detail.Mounts, m.Type+": "+m.Source+" → "+m.Destination)
	}
	for n := range v.NetworkSettings.Networks {
		detail.Networks = append(detail.Networks, n)
	}
	sort.Strings(detail.Networks)
	return detail, nil
}

func (s *Service) GetDockerContainerSize(ctx context.Context, targetID, id string) (size DockerContainerSize, err error) {
	defer func() {
		if errors.Is(ctx.Err(), context.Canceled) {
			size, err = DockerContainerSize{}, nil
		}
	}()
	if errors.Is(ctx.Err(), context.Canceled) {
		return DockerContainerSize{}, nil
	}
	target, source, cli, err := s.targetSnapshot(targetID)
	_ = target
	if err != nil {
		return DockerContainerSize{}, err
	}
	if !validContainerID(id) {
		return DockerContainerSize{}, s.userError("errors.service.containerIDInvalid")
	}
	queryCtx, cancel := context.WithTimeout(ctx, serviceSizeTimeout)
	defer cancel()
	out, err := s.run(queryCtx, source, cli, "container", "inspect", "--size", id)
	if err != nil {
		if errors.Is(queryCtx.Err(), context.Canceled) {
			return DockerContainerSize{}, nil
		}
		return DockerContainerSize{}, err
	}
	var raw []dockerInspect
	if json.Unmarshal(out, &raw) != nil || len(raw) != 1 {
		return DockerContainerSize{}, s.userError("errors.service.dockerDetailParseFailed")
	}
	v := raw[0]
	result := DockerContainerSize{Container: v.SizeRw, Total: v.SizeRw, Mounts: []DockerContainerMountSize{}, Complete: true}
	needsVolumeFallback := false
	for _, mount := range orderedDockerMounts(v) {
		if mount.Type != "volume" && mount.Type != "bind" {
			continue
		}
		item := DockerContainerMountSize{Type: mount.Type, Name: mount.Name, Source: mount.Source, Destination: mount.Destination}
		if mount.Type == "bind" {
			item.Size, item.Available = s.hostPathSize(queryCtx, source, mount.Source)
		} else if v.State.Running {
			item.Size, item.Available = s.containerPathSize(queryCtx, source, cli, id, mount.Destination)
			needsVolumeFallback = needsVolumeFallback || !item.Available
		} else {
			needsVolumeFallback = true
		}
		result.Mounts = append(result.Mounts, item)
	}
	volumeSizes := map[string]int64{}
	volumeSizesAvailable := true
	if needsVolumeFallback {
		volumeSizes, volumeSizesAvailable = s.dockerVolumeSizes(queryCtx, source, cli)
	}
	for index := range result.Mounts {
		item := &result.Mounts[index]
		if item.Type == "volume" && !item.Available && volumeSizesAvailable {
			item.Size, item.Available = volumeSizes[item.Name]
		}
		if item.Available {
			result.Total += item.Size
		} else {
			result.Complete = false
		}
	}
	return result, nil
}

const dockerVolumeSizeFormat = `{{range .Volumes}}{{.Name}}:::{{.Size}};;;{{end}}`

func (s *Service) dockerVolumeSizes(ctx context.Context, source TargetSource, cli string) (map[string]int64, bool) {
	out, err := s.run(ctx, source, cli, "system", "df", "--verbose", "--format", dockerVolumeSizeFormat)
	if err != nil {
		return map[string]int64{}, false
	}
	return s.parseDockerVolumeSizes(string(out)), true
}

func (s *Service) parseDockerVolumeSizes(output string) map[string]int64 {
	result := map[string]int64{}
	for _, item := range strings.Split(output, ";;;") {
		name, value, ok := strings.Cut(strings.TrimSpace(item), ":::")
		if !ok || name == "" {
			continue
		}
		if size, valid := s.parseDockerDiskSize(value); valid {
			result[name] = size
		}
	}
	return result
}

func (s *Service) parseDockerDiskSize(value string) (int64, bool) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" || strings.EqualFold(trimmed, "N/A") {
		return 0, false
	}
	if trimmed == "0" || strings.EqualFold(trimmed, "0B") {
		return 0, true
	}
	if s != nil && s.deps.ParseDockerImageSize != nil {
		size := s.deps.ParseDockerImageSize(trimmed)
		return size, size > 0
	}
	size := parseFallbackDiskSize(trimmed)
	return size, size > 0
}

func parseFallbackDiskSize(value string) int64 {
	if bytes := parseMetricBytes(value); bytes != nil {
		return int64(*bytes)
	}
	return 0
}

func (s *Service) hostPathSize(ctx context.Context, source TargetSource, path string) (int64, bool) {
	out, err := s.run(ctx, source, "du", "-sk", "--", path)
	if err != nil {
		return 0, false
	}
	return parseDUSize(out)
}

func (s *Service) containerPathSize(ctx context.Context, source TargetSource, cli, id, path string) (int64, bool) {
	out, err := s.run(ctx, source, cli, "exec", id, "du", "-sk", "--", path)
	if err != nil {
		return 0, false
	}
	return parseDUSize(out)
}

func parseDUSize(out []byte) (int64, bool) {
	fields := strings.Fields(string(out))
	if len(fields) == 0 {
		return 0, false
	}
	blocks, err := strconv.ParseInt(fields[0], 10, 64)
	if err != nil || blocks < 0 || blocks > (1<<63-1)/1024 {
		return 0, false
	}
	return blocks * 1024, true
}

var containerIDPattern = regexp.MustCompile(`^[a-fA-F0-9]{12,64}$`)

func validContainerID(id string) bool {
	return containerIDPattern.MatchString(id)
}

func isComposeResource(resource ServiceResourceRef) bool {
	return resource.Runtime == "docker-compose" || (resource.Runtime == "docker" && resource.Group != "")
}

// performComposeAction 把分组或其成员的操作折叠成一次 compose 调用：先按项目解析出
// 目标容器与服务名，再复用 compose 的项目目录与配置文件信息执行。
func (s *Service) performComposeAction(ctx context.Context, source TargetSource, cli string, req ServiceActionRequest) ServiceActionResult {
	containers, err := s.listContainers(ctx, source, cli)
	if err != nil {
		return serviceActionFailure(req.Resource, err)
	}
	project := req.Resource.Group
	if req.Resource.Runtime == "docker-compose" {
		project = strings.TrimPrefix(req.Resource.ID, "compose:")
	}
	if project == "" {
		return serviceActionFailure(req.Resource, s.userError("errors.service.composeProjectNotFound"))
	}
	selected := make([]DockerContainer, 0, len(containers))
	found := false
	for _, container := range containers {
		if container.ComposeProject != project {
			continue
		}
		if req.Resource.Runtime == "docker" && container.ID != req.Resource.ID {
			continue
		}
		if container.ID == req.Resource.ID {
			found = true
		}
		selected = append(selected, container)
	}
	if len(selected) == 0 || (req.Resource.Runtime == "docker" && !found) {
		return serviceActionFailure(req.Resource, s.userError("errors.service.composeProjectNotFound"))
	}
	if err := s.runComposeAction(ctx, source, cli, project, selected, req.Action); err != nil {
		return serviceActionFailure(req.Resource, err)
	}
	return ServiceActionResult{Succeeded: []ServiceActionItemResult{{ID: req.Resource.ID, Name: req.Resource.Name}}, Failed: []ServiceActionItemResult{}}
}

func (s *Service) runComposeAction(ctx context.Context, source TargetSource, cli, project string, selected []DockerContainer, action string) error {
	labels := selected[0].Labels
	if labels == nil {
		return s.userError("errors.service.composeMetadataMissing")
	}
	services := make([]string, 0, len(selected))
	seen := map[string]bool{}
	for _, container := range selected {
		if container.ComposeService == "" {
			return s.userError("errors.service.composeMetadataMissing")
		}
		if seen[container.ComposeService] {
			continue
		}
		seen[container.ComposeService] = true
		services = append(services, container.ComposeService)
	}
	sort.Strings(services)
	command, err := s.resolveComposeCommand(ctx, source, cli)
	if err != nil {
		return err
	}
	base, err := s.composeCommandArgs(command, labels, project)
	if err != nil {
		return err
	}
	runComposeServices := func(parts ...string) error {
		args := append(composeArgs(base, parts...), services...)
		_, runErr := s.run(ctx, source, command.command, args...)
		return runErr
	}
	switch action {
	case "start", "stop", "restart":
		return runComposeServices(action)
	case "delete":
		for _, container := range selected {
			if container.Running {
				return s.userError("errors.service.containerRunningDelete")
			}
		}
		return runComposeServices("rm", "-f")
	case "update-pull":
		return runComposeServices("pull")
	case "update-start":
		if err := runComposeServices("pull"); err != nil {
			return err
		}
		return runComposeServices("up", "-d", "--no-deps")
	default:
		return s.userError("errors.service.dockerActionUnsupported")
	}
}

// composeCommand 表示目标主机上可用的 compose 调用方式：docker compose 插件或独立的
// docker-compose 命令。
type composeCommand struct {
	command string
	prefix  []string
}

// resolveComposeCommand 探测 compose 的调用方式并缓存结果。优先使用 `<docker> compose` 插件，
// 不可用时回退到独立的 docker-compose。
func (s *Service) resolveComposeCommand(ctx context.Context, source TargetSource, cli string) (composeCommand, error) {
	key := remoteEnvKey(source) + "|" + cli
	s.composeMu.Lock()
	cached, ok := s.composeCache[key]
	s.composeMu.Unlock()
	if ok {
		return cached, nil
	}
	candidates := []composeCommand{{command: cli, prefix: []string{"compose"}}}
	if cli != "docker-compose" {
		candidates = append(candidates, composeCommand{command: "docker-compose"})
	}
	for _, candidate := range candidates {
		args := append(append([]string(nil), candidate.prefix...), "version")
		if _, err := s.run(ctx, source, candidate.command, args...); err != nil {
			continue
		}
		s.composeMu.Lock()
		s.composeCache[key] = candidate
		s.composeMu.Unlock()
		return candidate, nil
	}
	return composeCommand{}, s.userError("errors.service.composeUnavailable")
}

func (s *Service) composeCommandArgs(command composeCommand, labels map[string]string, project string) ([]string, error) {
	args := append([]string(nil), command.prefix...)
	if dir := labels["com.docker.compose.project.working_dir"]; dir != "" {
		args = append(args, "--project-directory", dir)
	}
	fileCount := 0
	for _, file := range strings.Split(labels["com.docker.compose.project.config_files"], ",") {
		file = strings.TrimSpace(file)
		if file == "" {
			continue
		}
		args = append(args, "-f", file)
		fileCount++
	}
	if fileCount == 0 {
		return nil, s.userError("errors.service.composeMetadataMissing")
	}
	return append(args, "-p", project), nil
}

func composeArgs(base []string, tail ...string) []string {
	args := make([]string, 0, len(base)+len(tail))
	args = append(args, base...)
	return append(args, tail...)
}
