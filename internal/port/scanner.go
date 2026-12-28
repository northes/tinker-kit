package port

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const maxRemotePortOutputBytes = 8 * 1024 * 1024

// limitedBuffer 限制远端命令输出容量，避免异常输出占满内存。
type limitedBuffer struct {
	buf   bytes.Buffer
	limit int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.limit <= 0 {
		return len(p), nil
	}
	remain := b.limit - b.buf.Len()
	if remain > 0 {
		if len(p) <= remain {
			_, _ = b.buf.Write(p)
		} else {
			_, _ = b.buf.Write(p[:remain])
		}
	}
	return len(p), nil
}

func (b *limitedBuffer) Bytes() []byte {
	return b.buf.Bytes()
}

// lsof 的字段模式保留进程与文件描述符边界，避免按空格拆解进程名或地址。
func parseLsofPorts(output []byte) []Entry {
	rows := make([]Entry, 0)
	var process Entry
	var socket Entry
	flush := func() {
		if socket.Port > 0 && socket.Protocol != "" && process.PID > 0 {
			socket.PID, socket.Name, socket.User, socket.ParentPID = process.PID, process.Name, process.User, process.ParentPID
			rows = append(rows, socket)
		}
		socket = Entry{}
	}
	for _, line := range bytes.Split(output, []byte{'\n'}) {
		if len(line) < 2 {
			continue
		}
		value := string(line[1:])
		switch line[0] {
		case 'p':
			flush()
			process = Entry{}
			process.PID, _ = strconv.Atoi(value)
		case 'c':
			process.Name = value
		case 'L':
			process.User = value
		case 'R':
			process.ParentPID, _ = strconv.Atoi(value)
		case 'f':
			flush()
		case 'P':
			socket.Protocol = value
		case 'n':
			socket.Address = value
			endpoint := strings.SplitN(value, "->", 2)[0]
			colon := strings.LastIndexByte(endpoint, ':')
			if colon >= 0 {
				socket.Port, _ = strconv.Atoi(endpoint[colon+1:])
			}
		}
	}
	flush()
	return rows
}

var ssPIDPattern = regexp.MustCompile(`pid=(\d+)`)
var ssNamePattern = regexp.MustCompile(`\("([^"]+)"`)

func parseSSPorts(output []byte) []Entry {
	rows := make([]Entry, 0)
	for _, line := range strings.Split(string(output), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 5 {
			continue
		}
		protocol := strings.ToUpper(fields[0])
		if protocol != "TCP" && protocol != "UDP" {
			continue
		}
		address := fields[4]
		colon := strings.LastIndexByte(address, ':')
		if colon < 0 {
			continue
		}
		port, err := strconv.Atoi(address[colon+1:])
		if err != nil || port == 0 {
			continue
		}
		entry := Entry{Port: port, Address: address, Protocol: protocol}
		if match := ssPIDPattern.FindStringSubmatch(line); len(match) > 1 {
			entry.PID, _ = strconv.Atoi(match[1])
		}
		if match := ssNamePattern.FindStringSubmatch(line); len(match) > 1 {
			entry.Name = match[1]
		}
		rows = append(rows, entry)
	}
	return rows
}

type processDetail struct {
	parent int
	user   string
	path   string
}

// parseProcessCommands 解析 ps -eo pid=,args= 的输出；命令行保留全部参数，
// 作为搜索与展示进程真实身份的入口。
func parseProcessCommands(output []byte) map[int]string {
	commands := make(map[int]string)
	for _, line := range strings.Split(string(output), "\n") {
		pidText, command, ok := strings.Cut(strings.TrimSpace(line), " ")
		if !ok {
			continue
		}
		pid, err := strconv.Atoi(pidText)
		command = strings.TrimSpace(command)
		if err != nil || command == "" {
			continue
		}
		commands[pid] = command
	}
	return commands
}

func enrichPorts(rows []Entry, output, commandOutput []byte) {
	commands := parseProcessCommands(commandOutput)
	processes := make(map[int]processDetail)
	for _, line := range strings.Split(string(output), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		pid, err1 := strconv.Atoi(fields[0])
		parent, err2 := strconv.Atoi(fields[1])
		if err1 != nil || err2 != nil {
			continue
		}
		processes[pid] = processDetail{parent: parent, user: fields[2], path: strings.Join(fields[3:], " ")}
	}
	for i := range rows {
		info := processes[rows[i].PID]
		if info.path != "" {
			rows[i].Path, rows[i].ParentPID = info.path, info.parent
		}
		if rows[i].User == "" {
			rows[i].User = info.user
		}
		rows[i].ParentPath = processes[info.parent].path
		rows[i].CommandLine = commands[rows[i].PID]
	}
}

// ListPorts 的 ctx 来自 Wails 绑定调用；前端取消时中断本地扫描或远端 SSH 会话。
func (s *Service) ListPorts(ctx context.Context, sourceID string) (entries []Entry, err error) {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	defer func() {
		if errors.Is(ctx.Err(), context.Canceled) {
			entries, err = nil, nil
		}
	}()
	if (sourceID == "" || sourceID == "local") && runtime.GOOS == "windows" {
		return listWindowsPorts(ctx)
	}
	var portOutput, ps, commands []byte
	mode := "lsof"
	if sourceID == "" || sourceID == "local" {
		command := "lsof"
		args := []string{"-nP", "-iTCP", "-iUDP", "-FpcLfnPR"}
		if _, err := exec.LookPath(command); err != nil {
			command, mode, args = "ss", "ss", []string{"-H", "-tunap"}
		}
		var err error
		portOutput, err = exec.CommandContext(ctx, command, args...).Output()
		// lsof 在没有匹配端口时返回 1；其余错误应展示给用户。
		var exitErr *exec.ExitError
		isLsofNoMatch := mode == "lsof" && len(portOutput) == 0 && errors.As(err, &exitErr) && exitErr.ExitCode() == 1
		if err != nil && !isLsofNoMatch {
			return nil, userErrorCause("errors.port.scanFailed", err)
		}
		ps, _ = exec.CommandContext(ctx, "ps", "-eo", "pid=,ppid=,user=,comm=").Output()
		// pm2 等守护进程派生的应用只有 argv 里能看出脚本和标题，comm 一律是可执行名。
		commands, _ = exec.CommandContext(ctx, "ps", "-eo", "pid=,args=").Output()
	} else {
		profileID, err := s.sourceProfileID(sourceID)
		if err != nil {
			return nil, err
		}
		client, err := s.dial(ctx, profileID)
		if err != nil {
			return nil, err
		}
		defer client.Close()
		session, err := client.NewSession()
		if err != nil {
			return nil, err
		}
		defer session.Close()
		// 固定命令，不拼接用户输入；标记用于区分扫描器和进程表。
		stdout := &limitedBuffer{limit: maxRemotePortOutputBytes}
		session.Stdout = stdout
		const command = "if command -v lsof >/dev/null 2>&1; then printf '__PORT_LSOF__\\n'; lsof -nP -iTCP -iUDP -FpcLfnPR || true; elif command -v ss >/dev/null 2>&1; then printf '__PORT_SS__\\n'; ss -H -tunap; else exit 127; fi; printf '__PORT_PS__\\n'; ps -eo pid=,ppid=,user=,comm=; printf '__PORT_ARGS__\\n'; ps -eo pid=,args="
		if err := session.Start(command); err != nil {
			return nil, userErrorCause("errors.port.scanFailed", err)
		}
		wait := make(chan error, 1)
		go func() { wait <- session.Wait() }()
		select {
		case err := <-wait:
			if err != nil {
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
				return nil, userErrorCause("errors.port.scanFailed", err)
			}
		case <-ctx.Done():
			_ = session.Close()
			<-wait
			return nil, ctx.Err()
		}
		output := stdout.Bytes()
		if bytes.HasPrefix(output, []byte("__PORT_SS__\n")) {
			mode = "ss"
			output = bytes.TrimPrefix(output, []byte("__PORT_SS__\n"))
		} else if bytes.HasPrefix(output, []byte("__PORT_LSOF__\n")) {
			output = bytes.TrimPrefix(output, []byte("__PORT_LSOF__\n"))
		} else {
			return nil, userError("errors.port.scanFailed")
		}
		parts := bytes.SplitN(output, []byte("__PORT_PS__\n"), 2)
		if len(parts) != 2 {
			return nil, userError("errors.port.scanFailed")
		}
		portOutput = parts[0]
		// 进程表与 argv 分两段采集：comm 可能是带空格的完整路径，不能与参数同段解析。
		tables := bytes.SplitN(parts[1], []byte("__PORT_ARGS__\n"), 2)
		if len(tables) != 2 {
			return nil, userError("errors.port.scanFailed")
		}
		ps, commands = tables[0], tables[1]
	}
	var rows []Entry
	if mode == "ss" {
		rows = parseSSPorts(portOutput)
	} else {
		rows = parseLsofPorts(portOutput)
	}
	enrichPorts(rows, ps, commands)
	return rows, nil
}

// Windows 没有 lsof/ss；通过系统网络端点与进程信息查询相同的字段。
func listWindowsPorts(ctx context.Context) ([]Entry, error) {
	const script = `$ErrorActionPreference = 'Stop'
$tcp = @(Get-NetTCPConnection | Where-Object { $_.LocalPort -gt 0 } | ForEach-Object { [pscustomobject]@{ Port=$_.LocalPort; Address=$_.LocalAddress + ':' + $_.LocalPort; Protocol='TCP'; PID=$_.OwningProcess } })
$udp = @(Get-NetUDPEndpoint | Where-Object { $_.LocalPort -gt 0 } | ForEach-Object { [pscustomobject]@{ Port=$_.LocalPort; Address=$_.LocalAddress + ':' + $_.LocalPort; Protocol='UDP'; PID=$_.OwningProcess } })
$rows = @($tcp) + @($udp)
$needed = @{}
foreach ($row in $rows) { $needed[[int]$row.PID] = $true }
$processes = @{}
foreach ($process in (Get-CimInstance Win32_Process)) {
  if (-not $needed.ContainsKey([int]$process.ProcessId) -and -not $needed.ContainsKey([int]$process.ParentProcessId)) { continue }
  $owner = ''
  if ($needed.ContainsKey([int]$process.ProcessId)) {
    try { $owner = (Invoke-CimMethod -InputObject $process -MethodName GetOwner).User } catch {}
  }
  $processes[[int]$process.ProcessId] = [pscustomobject]@{ Name=$process.Name; Path=$process.ExecutablePath; CommandLine=$process.CommandLine; ParentPID=$process.ParentProcessId; User=$owner }
}
foreach ($row in $rows) {
  $process = $processes[[int]$row.PID]
  $row | Add-Member -NotePropertyName Name -NotePropertyValue $process.Name
  $row | Add-Member -NotePropertyName User -NotePropertyValue $process.User
  $row | Add-Member -NotePropertyName Path -NotePropertyValue $process.Path
  $row | Add-Member -NotePropertyName CommandLine -NotePropertyValue $process.CommandLine
  $row | Add-Member -NotePropertyName ParentPID -NotePropertyValue $process.ParentPID
  $parentPath = ''
  if ($process) { $parentPath = $processes[[int]$process.ParentPID].Path }
  $row | Add-Member -NotePropertyName ParentPath -NotePropertyValue $parentPath
}
ConvertTo-Json -InputObject @($rows) -Compress -Depth 4`
	output, err := exec.CommandContext(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	if err != nil {
		return nil, userErrorCause("errors.port.scanFailed", err)
	}
	var rows []Entry
	if err := json.Unmarshal(output, &rows); err != nil {
		return nil, userErrorCause("errors.port.scanFailed", err)
	}
	return rows, nil
}
