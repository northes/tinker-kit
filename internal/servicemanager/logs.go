package servicemanager

import (
	"bufio"
	"context"
	"io"
	"os/exec"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type logMonitorState struct {
	LogMonitor
	ctx    context.Context
	cancel context.CancelFunc
	lines  []ServiceLogLine
	bytes  int
	batch  []ServiceLogLine
}

// LogMonitorBuffer 用于兼容根包单测直接构造的监控缓存输入。
type LogMonitorBuffer struct {
	Monitor   LogMonitor
	Lines     []ServiceLogLine
	Truncated bool
}

func monitorID(target string, r ServiceResourceRef) string {
	return target + "|" + r.Runtime + "|" + r.Scope + "|" + r.ID
}

func (s *Service) StartLogMonitors(req StartLogMonitorsRequest) ([]LogMonitor, error) {
	_, source, cli, err := s.targetSnapshot(req.TargetID)
	if err != nil {
		return []LogMonitor{}, err
	}
	out := []LogMonitor{}
	for _, resource := range req.Resources {
		if !validLogResource(resource) {
			out = append(out, LogMonitor{TargetID: req.TargetID, Resource: resource, State: "failed", Error: s.userError("errors.service.logResourceInvalid").Error()})
			continue
		}
		id := monitorID(req.TargetID, resource)
		s.mu.Lock()
		existing := s.monitors[id]
		if existing != nil {
			if existing.State == "stopping" {
				s.mu.Unlock()
				out = append(out, LogMonitor{ID: id, TargetID: req.TargetID, Resource: resource, State: "failed", Error: s.userError("errors.service.logMonitorStopping").Error()})
				continue
			}
			if existing.State != "monitoring" {
				if s.activeMonitorCountLocked() >= serviceLogMaxActive {
					s.mu.Unlock()
					out = append(out, LogMonitor{ID: id, TargetID: req.TargetID, Resource: resource, State: "failed", Error: s.userErrorParams("errors.service.logMonitorLimitReached", map[string]any{"max": serviceLogMaxActive}).Error()})
					continue
				}
				ctx, cancel := context.WithCancel(s.ctx)
				existing.State = "monitoring"
				existing.Error = ""
				existing.ctx = ctx
				existing.cancel = cancel
				s.mu.Unlock()
				out = append(out, existing.LogMonitor)
				go s.runLogMonitor(ctx, existing, source, cli)
				continue
			}
			s.mu.Unlock()
			out = append(out, existing.LogMonitor)
			continue
		}
		if s.activeMonitorCountLocked() >= serviceLogMaxActive {
			s.mu.Unlock()
			out = append(out, LogMonitor{ID: id, TargetID: req.TargetID, Resource: resource, State: "failed", Error: s.userErrorParams("errors.service.logMonitorLimitReached", map[string]any{"max": serviceLogMaxActive}).Error()})
			continue
		}
		ctx, cancel := context.WithCancel(s.ctx)
		state := &logMonitorState{LogMonitor: LogMonitor{ID: id, TargetID: req.TargetID, Resource: resource, State: "monitoring"}, ctx: ctx, cancel: cancel, lines: []ServiceLogLine{}, batch: []ServiceLogLine{}}
		s.monitors[id] = state
		s.mu.Unlock()
		out = append(out, state.LogMonitor)
		go s.runLogMonitor(ctx, state, source, cli)
	}
	return out, nil
}

func (s *Service) activeMonitorCountLocked() int {
	count := 0
	for _, monitor := range s.monitors {
		if monitor.State == "monitoring" || monitor.State == "stopping" {
			count++
		}
	}
	return count
}

func validLogResource(r ServiceResourceRef) bool {
	if r.Runtime == "docker" {
		return validContainerID(r.ID)
	}
	if r.Runtime == "pm2" {
		_, e := strconv.Atoi(r.ID)
		return e == nil
	}
	return r.Runtime == "systemd" && validUnitName(r.ID)
}

func (s *Service) runLogMonitor(ctx context.Context, m *logMonitorState, source TargetSource, dockerCLI string) {
	command, args := logCommand(m.Resource, dockerCLI)
	err := s.stream(ctx, source, command, args, func(stream, text string) { s.appendLogLine(ctx, m, stream, text) })
	s.mu.Lock()
	if s.monitors[m.ID] != m || m.ctx != ctx {
		s.mu.Unlock()
		return
	}
	if ctx.Err() != nil {
		m.State = "stopped"
	} else if err != nil {
		m.State = "disconnected"
		m.Error = err.Error()
	} else {
		m.State = "stopped"
	}
	snapshot := m.LogMonitor
	s.mu.Unlock()
	s.emitState(snapshot)
}

func logCommand(r ServiceResourceRef, dockerCLI string) (string, []string) {
	switch r.Runtime {
	case "docker":
		return dockerCLI, []string{"container", "logs", "--follow", "--timestamps", "--tail", strconv.Itoa(serviceLogTail), r.ID}
	case "pm2":
		return "pm2", []string{"logs", r.ID, "--raw", "--lines", strconv.Itoa(serviceLogTail)}
	default:
		args := []string{"-u", r.ID, "-f", "-n", strconv.Itoa(serviceLogTail), "--no-pager", "-o", "cat"}
		if r.Scope == "user" {
			args = append([]string{"--user"}, args...)
		}
		return "journalctl", args
	}
}

func (s *Service) stream(ctx context.Context, source TargetSource, command string, args []string, onLine func(string, string)) error {
	if source.Kind == "local" {
		cmd := exec.CommandContext(ctx, command, args...)
		stdout, _ := cmd.StdoutPipe()
		stderr, _ := cmd.StderrPipe()
		if err := cmd.Start(); err != nil {
			return err
		}
		var wg sync.WaitGroup
		read := func(r io.Reader, stream string) {
			defer wg.Done()
			scan := bufio.NewScanner(r)
			scan.Buffer(make([]byte, 64*1024), 1<<20)
			for scan.Scan() {
				onLine(stream, scan.Text())
			}
		}
		wg.Add(2)
		go read(stdout, "stdout")
		go read(stderr, "stderr")
		err := cmd.Wait()
		wg.Wait()
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return err
	}
	reader, writer := io.Pipe()
	done := make(chan error, 1)
	go func() {
		commandLine, label, err := s.remoteCommandLine(ctx, source, command, args)
		if err != nil {
			done <- err
			_ = writer.Close()
			return
		}
		if s.deps.RunAuthenticatedSSHStream == nil {
			done <- s.userError("errors.service.targetNotFound")
			_ = writer.Close()
			return
		}
		done <- s.deps.RunAuthenticatedSSHStream(ctx, source.Raw, label, "zh-CN", commandLine, writer)
		_ = writer.Close()
	}()
	scan := bufio.NewScanner(reader)
	scan.Buffer(make([]byte, 64*1024), 1<<20)
	for scan.Scan() {
		onLine("stdout", scan.Text())
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return <-done
}

// 日志流会带 ANSI 控制序列（颜色、光标等），前端按 SGR 渲染颜色；过滤只应针对可见文本。
var ansiSequencePattern = regexp.MustCompile("\x1b\\[[0-?]*[ -/]*[@-~]|\x1b\\][^\x07\x1b]*(?:\x07|\x1b\\\\)|\x1b[@-Z\\\\-_]")

func StripAnsiSequences(text string) string {
	if !strings.ContainsRune(text, '\x1b') {
		return text
	}
	return ansiSequencePattern.ReplaceAllString(text, "")
}

func (s *Service) appendLogLine(ctx context.Context, m *logMonitorState, stream, text string) {
	line := ServiceLogLine{Sequence: s.sequence.Add(1), MonitorID: m.ID, Runtime: m.Resource.Runtime, ResourceID: m.Resource.ID, Name: m.Resource.Name, ReceivedAt: time.Now().Format(time.RFC3339Nano), Stream: stream, Text: text}
	if m.Resource.Runtime == "docker" {
		if stamp, rest, ok := strings.Cut(text, " "); ok && strings.Contains(stamp, "T") {
			line.Timestamp = stamp
			line.Text = rest
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.monitors[m.ID] != m || m.ctx != ctx || ctx.Err() != nil {
		return
	}
	m.lines = append(m.lines, line)
	m.bytes += len(line.Text) + 128
	for m.bytes > serviceLogBufferBytes && len(m.lines) > 0 {
		m.bytes -= len(m.lines[0].Text) + 128
		m.lines = m.lines[1:]
		m.Truncated = true
	}
	for s.totalLogBytesLocked() > serviceLogTotalBytes {
		var oldest *logMonitorState
		for _, candidate := range s.monitors {
			if len(candidate.lines) > 0 && (oldest == nil || candidate.lines[0].Sequence < oldest.lines[0].Sequence) {
				oldest = candidate
			}
		}
		if oldest == nil {
			break
		}
		oldest.bytes -= len(oldest.lines[0].Text) + 128
		oldest.lines = oldest.lines[1:]
		oldest.Truncated = true
	}
	m.batch = append(m.batch, line)
}

func (s *Service) totalLogBytesLocked() int {
	total := 0
	for _, monitor := range s.monitors {
		total += monitor.bytes
	}
	return total
}

func (s *Service) emitState(m LogMonitor) {
	if s.emit != nil {
		s.emit("service-manager:log-state", m)
	}
}

func (s *Service) flushLogBatches() {
	s.mu.Lock()
	batches := []ServiceLogLine{}
	for _, m := range s.monitors {
		if len(m.batch) > 0 {
			batches = append(batches, m.batch...)
			m.batch = nil
		}
	}
	s.mu.Unlock()
	if len(batches) > 0 && s.emit != nil {
		s.emit("service-manager:logs", serviceLogEvent{Lines: batches})
	}
}

func (s *Service) StopLogMonitor(id string) error {
	s.mu.Lock()
	m := s.monitors[id]
	if m == nil {
		s.mu.Unlock()
		return s.userError("errors.service.logMonitorNotFound")
	}
	if m.State != "monitoring" {
		s.mu.Unlock()
		return nil
	}
	m.State = "stopping"
	snapshot := m.LogMonitor
	m.cancel()
	s.mu.Unlock()
	s.emitState(snapshot)
	return nil
}

func (s *Service) RemoveLogMonitor(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.monitors[id]
	if m == nil {
		return s.userError("errors.service.logMonitorNotFound")
	}
	m.cancel()
	delete(s.monitors, id)
	return nil
}

func (s *Service) ClearLogBuffer(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.monitors[id]
	if m == nil {
		return s.userError("errors.service.logMonitorNotFound")
	}
	m.lines = []ServiceLogLine{}
	m.batch = nil
	m.bytes = 0
	m.Truncated = false
	return nil
}

func (s *Service) GetLogMonitors(targetID string) []LogMonitor {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := []LogMonitor{}
	for _, m := range s.monitors {
		if targetID == "" || m.TargetID == targetID {
			result = append(result, m.LogMonitor)
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].ID < result[j].ID })
	return result
}

func (s *Service) QueryLogBuffer(req QueryLogBufferRequest) (ServiceLogSnapshot, error) {
	filter, highlightPattern, highlightPatterns, err := CompileLogFilter(req.Filter, s.deps)
	if err != nil {
		return ServiceLogSnapshot{}, err
	}
	s.mu.Lock()
	buffers := make(map[string]LogMonitorBuffer, len(s.monitors))
	for id, m := range s.monitors {
		buffers[id] = LogMonitorBuffer{
			Monitor:   m.LogMonitor,
			Lines:     m.lines,
			Truncated: m.Truncated,
		}
	}
	s.mu.Unlock()
	return queryLogBufferWithFilter(buffers, req, filter, highlightPattern, highlightPatterns), nil
}

// QueryLogBufferFromMonitors 使用外部传入的监控缓存执行查询与过滤。
func QueryLogBufferFromMonitors(monitors map[string]LogMonitorBuffer, req QueryLogBufferRequest, deps Dependencies) (ServiceLogSnapshot, error) {
	filter, highlightPattern, highlightPatterns, err := CompileLogFilter(req.Filter, deps)
	if err != nil {
		return ServiceLogSnapshot{}, err
	}
	return queryLogBufferWithFilter(monitors, req, filter, highlightPattern, highlightPatterns), nil
}

func queryLogBufferWithFilter(
	monitors map[string]LogMonitorBuffer,
	req QueryLogBufferRequest,
	filter func(ServiceLogLine) bool,
	highlightPattern string,
	highlightPatterns map[string]string,
) ServiceLogSnapshot {
	wanted := map[string]bool{}
	for _, id := range req.MonitorIDs {
		wanted[id] = true
	}
	snapshot := ServiceLogSnapshot{Lines: []ServiceLogLine{}, HighlightPattern: highlightPattern, HighlightPatterns: highlightPatterns}
	for id, m := range monitors {
		if len(wanted) > 0 && !wanted[id] {
			continue
		}
		snapshot.Truncated = snapshot.Truncated || m.Truncated || m.Monitor.Truncated
		for _, line := range m.Lines {
			if line.Sequence > snapshot.MaxSequence {
				snapshot.MaxSequence = line.Sequence
			}
			if filter(line) {
				snapshot.Lines = append(snapshot.Lines, line)
			}
		}
	}
	sort.Slice(snapshot.Lines, func(i, j int) bool { return snapshot.Lines[i].Sequence < snapshot.Lines[j].Sequence })
	if req.Limit > 0 && len(snapshot.Lines) > req.Limit {
		snapshot.Lines = snapshot.Lines[len(snapshot.Lines)-req.Limit:]
	}
	return snapshot
}

func (s *Service) newLogFilter(f ServiceLogFilter) (func(ServiceLogLine) bool, error) {
	match, _, _, err := CompileLogFilter(f, s.deps)
	return match, err
}

// CompileLogFilter 编译日志过滤谓词及高亮正则。
func CompileLogFilter(f ServiceLogFilter, deps Dependencies) (func(ServiceLogLine) bool, string, map[string]string, error) {
	query := f.Query
	var re *regexp.Regexp
	var err error
	if f.Regex && query != "" {
		if !f.CaseSensitive {
			query = "(?i)" + query
		}
		if f.WholeWord {
			query = `\b(?:` + query + `)\b`
		}
		re, err = regexp.Compile(query)
		if err != nil {
			if deps.UserError != nil {
				return nil, "", nil, deps.UserError("errors.service.logRegexInvalid")
			}
			return nil, "", nil, err
		}
	}
	var predicate func(ServiceLogLine) bool
	var terms []LogHighlightTerm
	patternsByName := map[string]string{}
	highlightPattern := f.Query
	if f.WholeWord && highlightPattern != "" {
		highlightPattern = `\b(?:` + highlightPattern + `)\b`
	}
	if re == nil && query != "" {
		if deps.CompileLogExpression != nil {
			predicate, terms, err = deps.CompileLogExpression(f)
			if err != nil {
				return nil, "", nil, err
			}
		} else {
			predicate = simpleTextPredicate(f)
			terms = []LogHighlightTerm{{Value: f.Query}}
		}
	}
	if re == nil && query != "" && deps.LogHighlightPattern != nil {
		global := []string{}
		scoped := map[string][]string{}
		for _, term := range terms {
			if term.Value == "" {
				continue
			}
			if len(term.Scopes) == 0 {
				global = append(global, term.Value)
				continue
			}
			name := term.Scopes[0]
			same := true
			for _, scope := range term.Scopes[1:] {
				if scope != name {
					same = false
					break
				}
			}
			if same {
				scoped[name] = append(scoped[name], term.Value)
			}
		}
		highlightPattern = deps.LogHighlightPattern(global, f.WholeWord)
		for name, values := range scoped {
			all := append(append([]string(nil), global...), values...)
			patternsByName[name] = deps.LogHighlightPattern(all, f.WholeWord)
		}
	}
	streams := map[string]bool{}
	for _, v := range f.Streams {
		streams[v] = true
	}
	return func(line ServiceLogLine) bool {
		if len(streams) > 0 && !streams[line.Stream] {
			return false
		}
		if query == "" {
			return true
		}
		plain := StripAnsiSequences(line.Text)
		if re != nil {
			return re.MatchString(plain)
		}
		return predicate(line)
	}, highlightPattern, patternsByName, nil
}

func simpleTextPredicate(f ServiceLogFilter) func(ServiceLogLine) bool {
	if f.WholeWord {
		flag := ""
		if !f.CaseSensitive {
			flag = "(?i)"
		}
		wordRe := regexp.MustCompile(flag + `\b` + regexp.QuoteMeta(f.Query) + `\b`)
		return func(line ServiceLogLine) bool {
			return wordRe.MatchString(StripAnsiSequences(line.Text))
		}
	}
	if f.CaseSensitive {
		return func(line ServiceLogLine) bool {
			return strings.Contains(StripAnsiSequences(line.Text), f.Query)
		}
	}
	needle := strings.ToLower(f.Query)
	return func(line ServiceLogLine) bool {
		return strings.Contains(strings.ToLower(StripAnsiSequences(line.Text)), needle)
	}
}
