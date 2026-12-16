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

func (s *Service) listPM2(ctx context.Context, source TargetSource) ([]PM2Process, error) {
	out, err := s.run(ctx, source, "pm2", "jlist")
	if err != nil {
		return nil, err
	}
	var values []struct {
		Name   string `json:"name"`
		PMID   int    `json:"pm_id"`
		PID    int    `json:"pid"`
		PM2Env struct {
			Status      string `json:"status"`
			RestartTime int    `json:"restart_time"`
			PMUptime    int64  `json:"pm_uptime"`
			ExecPath    string `json:"pm_exec_path"`
			CWD         string `json:"pm_cwd"`
			Interpreter string `json:"exec_interpreter"`
		} `json:"pm2_env"`
		Monit struct {
			CPU    float64 `json:"cpu"`
			Memory int64   `json:"memory"`
		} `json:"monit"`
	}
	if err := json.Unmarshal(out, &values); err != nil {
		return nil, s.userError("errors.service.pm2ParseFailed")
	}
	result := make([]PM2Process, 0, len(values))
	for _, v := range values {
		result = append(result, PM2Process{
			ID:          strconv.Itoa(v.PMID),
			Name:        v.Name,
			Status:      v.PM2Env.Status,
			PID:         v.PID,
			Restarts:    v.PM2Env.RestartTime,
			Uptime:      v.PM2Env.PMUptime,
			CPU:         v.Monit.CPU,
			Memory:      v.Monit.Memory,
			Script:      v.PM2Env.ExecPath,
			CWD:         v.PM2Env.CWD,
			Interpreter: v.PM2Env.Interpreter,
		})
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Name < result[j].Name })
	return result, nil
}

func (s *Service) listSystemd(ctx context.Context, source TargetSource, scope string) ([]SystemdUnit, error) {
	args := []string{"show", "--no-pager", "--property=Id,Description,LoadState,ActiveState,SubState,FragmentPath,ExecStart", "*.service"}
	if scope == "user" {
		args = append([]string{"--user"}, args...)
	}
	out, err := s.run(ctx, source, "systemctl", args...)
	if err != nil {
		return nil, err
	}
	return parseSystemdUnits(string(out), scope), nil
}

func parseSystemdUnits(output, scope string) []SystemdUnit {
	units := []SystemdUnit{}
	var unit SystemdUnit
	flush := func() {
		if unit.ID != "" && strings.HasSuffix(unit.ID, ".service") {
			unit.Name = unit.ID
			unit.Scope = scope
			units = append(units, unit)
		}
		unit = SystemdUnit{}
	}
	for _, line := range strings.Split(output, "\n") {
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			if strings.TrimSpace(line) == "" {
				flush()
			}
			continue
		}
		switch key {
		case "Id":
			if unit.ID != "" && unit.ID != value {
				flush()
			}
			unit.ID = value
		case "Description":
			unit.Description = value
		case "LoadState":
			unit.LoadState = value
		case "ActiveState":
			unit.ActiveState = value
		case "SubState":
			unit.SubState = value
		case "FragmentPath":
			unit.FragmentPath = value
		case "ExecStart":
			unit.ExecStart = value
		}
	}
	flush()
	return units
}

func (s *Service) GetPM2ProcessDetail(ctx context.Context, targetID, id string) (result PM2ProcessDetail, err error) {
	defer func() {
		if errors.Is(ctx.Err(), context.Canceled) {
			result, err = PM2ProcessDetail{}, nil
		}
	}()
	if errors.Is(ctx.Err(), context.Canceled) {
		return PM2ProcessDetail{}, nil
	}
	target, source, _, err := s.targetSnapshot(targetID)
	_ = target
	if err != nil {
		return PM2ProcessDetail{}, err
	}
	if _, err = strconv.Atoi(id); err != nil {
		return PM2ProcessDetail{}, s.userError("errors.service.pm2IDInvalid")
	}
	queryCtx, cancel := context.WithTimeout(ctx, serviceCommandTimeout)
	defer cancel()
	items, err := s.listPM2(queryCtx, source)
	if err != nil {
		if errors.Is(queryCtx.Err(), context.Canceled) {
			return PM2ProcessDetail{}, nil
		}
		return PM2ProcessDetail{}, err
	}
	for _, item := range items {
		if item.ID == id {
			return PM2ProcessDetail{Process: item}, nil
		}
	}
	return PM2ProcessDetail{}, s.userError("errors.service.pm2ProcessNotFound")
}

func (s *Service) GetSystemdUnitDetail(ctx context.Context, targetID, id, scope string) (result SystemdUnitDetail, err error) {
	defer func() {
		if errors.Is(ctx.Err(), context.Canceled) {
			result, err = SystemdUnitDetail{}, nil
		}
	}()
	if errors.Is(ctx.Err(), context.Canceled) {
		return SystemdUnitDetail{}, nil
	}
	_, source, _, err := s.targetSnapshot(targetID)
	if err != nil {
		return SystemdUnitDetail{}, err
	}
	if !validUnitName(id) {
		return SystemdUnitDetail{}, s.userError("errors.service.systemdUnitInvalid")
	}
	if scope != "user" {
		scope = "system"
	}
	queryCtx, cancel := context.WithTimeout(ctx, serviceCommandTimeout)
	defer cancel()
	units, err := s.listSystemd(queryCtx, source, scope)
	if err != nil {
		if errors.Is(queryCtx.Err(), context.Canceled) {
			return SystemdUnitDetail{}, nil
		}
		return SystemdUnitDetail{}, err
	}
	var unit SystemdUnit
	for _, v := range units {
		if v.ID == id {
			unit = v
			break
		}
	}
	if unit.ID == "" {
		return SystemdUnitDetail{}, s.userError("errors.service.systemdUnitNotFound")
	}
	args := []string{"show", id, "--property=MainPID,ExecStart,FragmentPath", "--no-pager"}
	if scope == "user" {
		args = append([]string{"--user"}, args...)
	}
	out, err := s.run(queryCtx, source, "systemctl", args...)
	if err != nil {
		if errors.Is(queryCtx.Err(), context.Canceled) {
			return SystemdUnitDetail{}, nil
		}
		return SystemdUnitDetail{}, err
	}
	d := SystemdUnitDetail{Unit: unit}
	for _, line := range strings.Split(string(out), "\n") {
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		switch k {
		case "MainPID":
			d.MainPID, _ = strconv.Atoi(v)
		case "ExecStart":
			d.ExecStart = v
		case "FragmentPath":
			d.FragmentPath = v
		}
	}
	return d, nil
}

var unitNamePattern = regexp.MustCompile(`^[A-Za-z0-9_.@:-]+\.service$`)

func validUnitName(id string) bool {
	return unitNamePattern.MatchString(id)
}

// PerformServiceAction 的 ctx 来自 Wails 绑定调用；前端取消时终止正在执行的远端命令。
func (s *Service) PerformServiceAction(ctx context.Context, req ServiceActionRequest) ServiceActionResult {
	if strings.HasPrefix(req.Action, "update-") && req.Action != "update-pull" && req.Action != "update-start" {
		return serviceActionFailure(req.Resource, s.userError("errors.service.dockerActionUnsupported"))
	}
	_, source, cli, err := s.targetSnapshot(req.TargetID)
	if err != nil {
		return serviceActionFailure(req.Resource, err)
	}
	timeout := serviceCommandTimeout
	if strings.HasPrefix(req.Action, "update-") {
		timeout = serviceUpdateTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	// Compose 管理的资源（分组或分组内容器）统一走 compose 命令，不再逐容器调用
	// docker container，避免重启等操作与 compose 的编排状态脱节。
	if isComposeResource(req.Resource) {
		return s.performComposeAction(ctx, source, cli, req)
	}
	if err := s.performOne(ctx, source, cli, req.Resource, req.Action); err != nil {
		return serviceActionFailure(req.Resource, err)
	}
	return ServiceActionResult{Succeeded: []ServiceActionItemResult{{ID: req.Resource.ID, Name: req.Resource.Name}}, Failed: []ServiceActionItemResult{}}
}

func serviceActionFailure(resource ServiceResourceRef, err error) ServiceActionResult {
	return ServiceActionResult{Succeeded: []ServiceActionItemResult{}, Failed: []ServiceActionItemResult{{ID: resource.ID, Name: resource.Name, Error: err.Error()}}}
}

func (s *Service) performOne(ctx context.Context, source TargetSource, cli string, r ServiceResourceRef, action string) error {
	switch r.Runtime {
	case "docker":
		if !validContainerID(r.ID) {
			return s.userError("errors.service.containerIDInvalid")
		}
		if action != "start" && action != "stop" && action != "restart" && action != "delete" {
			return s.userError("errors.service.dockerActionUnsupported")
		}
		if action == "delete" {
			out, err := s.run(ctx, source, cli, "container", "inspect", "--format", "{{.State.Running}}", r.ID)
			if err != nil {
				return err
			}
			if strings.TrimSpace(string(out)) == "true" {
				return s.userError("errors.service.containerRunningDelete")
			}
			_, err = s.run(ctx, source, cli, "container", "rm", r.ID)
			return err
		}
		_, err := s.run(ctx, source, cli, "container", action, r.ID)
		return err
	case "pm2":
		if _, err := strconv.Atoi(r.ID); err != nil {
			return s.userError("errors.service.pm2IDInvalid")
		}
		if action != "start" && action != "stop" && action != "restart" && action != "delete" {
			return s.userError("errors.service.pm2ActionUnsupported")
		}
		_, err := s.run(ctx, source, "pm2", action, r.ID)
		return err
	case "systemd":
		if !validUnitName(r.ID) {
			return s.userError("errors.service.systemdUnitInvalid")
		}
		args := []string{}
		if r.Scope == "user" {
			args = append(args, "--user")
		}
		switch action {
		case "start", "stop", "restart", "disable":
			args = append(args, action, r.ID)
		case "disable-now":
			args = append(args, "disable", "--now", r.ID)
		default:
			return s.userError("errors.service.systemdActionUnsupported")
		}
		_, err := s.run(ctx, source, "systemctl", args...)
		return err
	}
	return s.userError("errors.service.runtimeUnsupported")
}
