package ssh

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

type KnownHostStore struct {
	Path   string
	mu     sync.Mutex
	Prompt func(string, string, ssh.PublicKey, []knownhosts.KnownKey) bool
}

type HostKeyError struct {
	cause    error
	store    *KnownHostStore
	address  string
	language string
	key      ssh.PublicKey
	want     []knownhosts.KnownKey
}

type hostAddress string

func (a hostAddress) Network() string { return "tcp" }

func (a hostAddress) String() string { return string(a) }

const hostKeyPromptEventName = "ssh:host-key"

type hostKeyPrompt struct {
	ID                string   `json:"id"`
	Address           string   `json:"address"`
	Fingerprint       string   `json:"fingerprint"`
	KnownFingerprints []string `json:"knownFingerprints,omitempty"`
	Changed           bool     `json:"changed"`
}

// KnownHost 是应用内 known_hosts 中的一条可管理记录。
type KnownHost struct {
	ID          string `json:"id"`
	Hosts       string `json:"hosts"`
	KeyType     string `json:"keyType"`
	PublicKey   string `json:"publicKey"`
	Fingerprint string `json:"fingerprint"`
	Comment     string `json:"comment,omitempty"`
	Marker      string `json:"marker,omitempty"`
}

type knownHostRecord struct {
	line  int
	entry KnownHost
}

var pendingHostKeyPrompts = struct {
	mu      sync.Mutex
	prompts map[string]chan bool
}{
	prompts: make(map[string]chan bool),
}

var applicationKnownHosts = struct {
	mu    sync.Mutex
	store *KnownHostStore
}{}

func appKnownHostsPath() string {
	return filepath.Join(appDataDir(), "known_hosts")
}

func ApplicationKnownHostStore() *KnownHostStore {
	applicationKnownHosts.mu.Lock()
	defer applicationKnownHosts.mu.Unlock()
	if applicationKnownHosts.store == nil {
		applicationKnownHosts.store = &KnownHostStore{Path: appKnownHostsPath()}
	}
	return applicationKnownHosts.store
}

// SetApplicationKnownHostStoreForTest 仅用于测试替换全局 known_hosts 存储并返回恢复函数。
func SetApplicationKnownHostStoreForTest(store *KnownHostStore) func() {
	applicationKnownHosts.mu.Lock()
	previous := applicationKnownHosts.store
	applicationKnownHosts.store = store
	applicationKnownHosts.mu.Unlock()
	return func() {
		applicationKnownHosts.mu.Lock()
		applicationKnownHosts.store = previous
		applicationKnownHosts.mu.Unlock()
	}
}

func NewAppHostKeyCallback(language string) (ssh.HostKeyCallback, error) {
	// 手动 SSH 连接使用应用目录中的 known_hosts，不读取用户系统 SSH 目录。
	return ApplicationKnownHostStore().callback(language)
}

func (e *HostKeyError) Error() string {
	key := "errors.sshKnownHost.hostKeyNotTrusted"
	if len(e.want) > 0 {
		key = "errors.sshKnownHost.hostKeyChanged"
	}
	return userErrorParams(key, map[string]any{
		"address":     e.address,
		"fingerprint": ssh.FingerprintSHA256(e.key),
	}).Error()
}

func (e *HostKeyError) Unwrap() error { return e.cause }

func registerHostKeyPrompt() (string, <-chan bool) {
	var idBytes [16]byte
	if _, err := rand.Read(idBytes[:]); err != nil {
		return "", nil
	}
	id := hex.EncodeToString(idBytes[:])
	result := make(chan bool, 1)
	pendingHostKeyPrompts.mu.Lock()
	pendingHostKeyPrompts.prompts[id] = result
	pendingHostKeyPrompts.mu.Unlock()
	return id, result
}

func removeHostKeyPrompt(id string) {
	pendingHostKeyPrompts.mu.Lock()
	delete(pendingHostKeyPrompts.prompts, id)
	pendingHostKeyPrompts.mu.Unlock()
}

func ResolveHostKeyPrompt(id string, accepted bool) error {
	pendingHostKeyPrompts.mu.Lock()
	result, ok := pendingHostKeyPrompts.prompts[id]
	if ok {
		delete(pendingHostKeyPrompts.prompts, id)
	}
	pendingHostKeyPrompts.mu.Unlock()
	if !ok {
		return userError("errors.sshKnownHost.promptExpired")
	}
	result <- accepted
	return nil
}

func hostKeyFingerprints(keys []knownhosts.KnownKey) []string {
	result := make([]string, 0, len(keys))
	seen := make(map[string]struct{}, len(keys))
	for _, known := range keys {
		if known.Key == nil {
			continue
		}
		fingerprint := ssh.FingerprintSHA256(known.Key)
		if _, ok := seen[fingerprint]; ok {
			continue
		}
		seen[fingerprint] = struct{}{}
		result = append(result, fingerprint)
	}
	return result
}

func (s *KnownHostStore) List() ([]KnownHost, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	records, _, err := s.recordsLocked()
	if err != nil {
		return nil, err
	}
	result := make([]KnownHost, 0, len(records))
	for _, record := range records {
		result = append(result, record.entry)
	}
	return result, nil
}

func (s *KnownHostStore) Update(entry KnownHost) (KnownHost, error) {
	if strings.TrimSpace(entry.ID) == "" {
		return KnownHost{}, userError("errors.sshKnownHost.recordIDRequired")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	records, lines, err := s.recordsLocked()
	if err != nil {
		return KnownHost{}, err
	}
	var record *knownHostRecord
	for index := range records {
		if records[index].entry.ID == entry.ID {
			record = &records[index]
			break
		}
	}
	if record == nil {
		return KnownHost{}, userError("errors.sshKnownHost.recordChanged")
	}
	line, err := formatKnownHostLine(entry, record.entry.Marker)
	if err != nil {
		return KnownHost{}, err
	}
	lines[record.line-1] = line
	if err := writeKnownHostsAtomically(s.Path, []byte(strings.Join(lines, "\n"))); err != nil {
		return KnownHost{}, err
	}
	updated, _, err := parseKnownHostLine(line, record.line)
	if err != nil {
		return KnownHost{}, err
	}
	updated.ID = knownHostID(record.line, line)
	return updated, nil
}

func (s *KnownHostStore) Delete(id string) error {
	if strings.TrimSpace(id) == "" {
		return userError("errors.sshKnownHost.recordIDRequired")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	records, lines, err := s.recordsLocked()
	if err != nil {
		return err
	}
	line := 0
	for _, record := range records {
		if record.entry.ID == id {
			line = record.line
			break
		}
	}
	if line == 0 {
		return userError("errors.sshKnownHost.recordChanged")
	}
	lines = append(lines[:line-1], lines[line:]...)
	return writeKnownHostsAtomically(s.Path, []byte(strings.Join(lines, "\n")))
}

func (s *KnownHostStore) recordsLocked() ([]knownHostRecord, []string, error) {
	if err := s.ensureFileLocked(); err != nil {
		return nil, nil, err
	}
	data, err := os.ReadFile(s.Path)
	if err != nil {
		return nil, nil, err
	}
	if _, err := knownhosts.New(s.Path); err != nil {
		return nil, nil, err
	}
	lines := strings.Split(string(data), "\n")
	records := make([]knownHostRecord, 0, len(lines))
	for index, line := range lines {
		entry, ok, err := parseKnownHostLine(line, index+1)
		if err != nil {
			return nil, nil, err
		}
		if !ok {
			continue
		}
		entry.ID = knownHostID(index+1, strings.TrimSpace(line))
		records = append(records, knownHostRecord{line: index + 1, entry: entry})
	}
	return records, lines, nil
}

func parseKnownHostLine(line string, lineNumber int) (KnownHost, bool, error) {
	raw := strings.TrimSpace(line)
	if raw == "" || strings.HasPrefix(raw, "#") {
		return KnownHost{}, false, nil
	}
	fields := strings.Fields(raw)
	if len(fields) < 3 {
		return KnownHost{}, false, userErrorParams("errors.sshKnownHost.lineMissingFields", map[string]any{"line": lineNumber})
	}
	offset := 0
	marker := ""
	if strings.HasPrefix(fields[0], "@") {
		marker = fields[0]
		offset++
	}
	if len(fields) < offset+3 {
		return KnownHost{}, false, userErrorParams("errors.sshKnownHost.lineMissingFields", map[string]any{"line": lineNumber})
	}
	hosts := fields[offset]
	if !validConfigValue(hosts, 4096) {
		return KnownHost{}, false, userErrorParams("errors.sshKnownHost.lineHostsInvalid", map[string]any{"line": lineNumber})
	}
	authorizedKey := strings.Join(fields[offset+1:], " ")
	key, comment, options, rest, err := ssh.ParseAuthorizedKey([]byte(authorizedKey))
	if err != nil {
		return KnownHost{}, false, userErrorParamsCause("errors.sshKnownHost.linePublicKeyInvalid", map[string]any{"line": lineNumber}, err)
	}
	if len(options) > 0 || strings.TrimSpace(string(rest)) != "" {
		return KnownHost{}, false, userErrorParams("errors.sshKnownHost.linePublicKeyFormatInvalid", map[string]any{"line": lineNumber})
	}
	return KnownHost{
		Hosts:       hosts,
		KeyType:     key.Type(),
		PublicKey:   strings.TrimSpace(string(ssh.MarshalAuthorizedKey(key))),
		Fingerprint: ssh.FingerprintSHA256(key),
		Comment:     strings.TrimSpace(comment),
		Marker:      marker,
	}, true, nil
}

func formatKnownHostLine(entry KnownHost, marker string) (string, error) {
	hosts := strings.TrimSpace(entry.Hosts)
	if !validConfigValue(hosts, 4096) {
		return "", userError("errors.sshKnownHost.hostsInvalid")
	}
	publicKey := strings.TrimSpace(entry.PublicKey)
	if publicKey == "" {
		return "", userError("errors.sshKnownHost.publicKeyRequired")
	}
	key, _, options, rest, err := ssh.ParseAuthorizedKey([]byte(publicKey))
	if err != nil {
		return "", userErrorCause("errors.sshKnownHost.publicKeyInvalid", err)
	}
	if len(options) > 0 || strings.TrimSpace(string(rest)) != "" {
		return "", userError("errors.sshKnownHost.publicKeyFormatInvalid")
	}
	comment := strings.TrimSpace(entry.Comment)
	if comment != "" && !validTextValue(comment, 4096) {
		return "", userError("errors.sshKnownHost.commentInvalid")
	}
	if marker != "" && marker != "@cert-authority" && marker != "@revoked" {
		return "", userError("errors.sshKnownHost.markerInvalid")
	}
	parts := make([]string, 0, 4)
	if marker != "" {
		parts = append(parts, marker)
	}
	parts = append(parts, hosts, strings.TrimSpace(string(ssh.MarshalAuthorizedKey(key))))
	if comment != "" {
		parts = append(parts, comment)
	}
	line := strings.Join(parts, " ")
	if err := validateKnownHostLine(line); err != nil {
		return "", err
	}
	return line, nil
}

func validateKnownHostLine(line string) error {
	file, err := os.CreateTemp("", ".tinkerkit-known-host-*")
	if err != nil {
		return err
	}
	path := file.Name()
	defer func() {
		_ = file.Close()
		_ = os.Remove(path)
	}()
	if err := file.Chmod(0o600); err != nil {
		return err
	}
	if _, err := file.WriteString(line + "\n"); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	_, err = knownhosts.New(path)
	return err
}

func knownHostID(line int, raw string) string {
	digest := sha256.Sum256([]byte(fmt.Sprintf("%d:%s", line, raw)))
	return hex.EncodeToString(digest[:])
}

func (s *KnownHostStore) callback(language string) (ssh.HostKeyCallback, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureFileLocked(); err != nil {
		return nil, err
	}
	checkKnownHost, err := knownhosts.New(s.Path)
	if err != nil {
		return nil, err
	}
	return func(hostname string, remote net.Addr, key ssh.PublicKey) error {
		if err := checkKnownHost(hostname, remote, key); err != nil {
			var keyErr *knownhosts.KeyError
			if errors.As(err, &keyErr) {
				return &HostKeyError{
					cause:    err,
					store:    s,
					address:  hostname,
					language: language,
					key:      key,
					want:     append([]knownhosts.KnownKey(nil), keyErr.Want...),
				}
			}
			return err
		}
		return nil
	}, nil
}

func (s *KnownHostStore) ensureFileLocked() error {
	if err := os.MkdirAll(filepath.Dir(s.Path), 0o755); err != nil {
		return err
	}
	file, err := os.OpenFile(s.Path, os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return err
	}
	if err := file.Chmod(0o600); err != nil {
		_ = file.Close()
		return err
	}
	return file.Close()
}

func (s *KnownHostStore) confirm(ctx context.Context, hostKeyErr *HostKeyError) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	currentErr, keyErr, err := s.currentHostKeyError(hostKeyErr)
	if err != nil {
		return false, err
	}
	if currentErr == nil {
		return true, nil
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	// 确认框会等用户操作。这段时间不能占着 known_hosts 锁，
	// 否则其他 SSH 握手会堵在读指纹上，取消后迟到返回错误并打崩页面。
	var accepted bool
	if s.Prompt != nil {
		accepted = s.Prompt(hostKeyErr.language, hostKeyErr.address, hostKeyErr.key, keyErr.Want)
	} else {
		var promptErr error
		accepted, promptErr = awaitHostKeyPrompt(
			ctx,
			hostKeyErr.language,
			hostKeyErr.address,
			hostKeyErr.key,
			keyErr.Want,
		)
		if promptErr != nil {
			return false, promptErr
		}
	}
	if !accepted {
		return false, currentErr
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	// 等待期间指纹可能已被另一次确认更新，写回前重新核对。
	currentErr, keyErr, err = s.currentHostKeyError(hostKeyErr)
	if err != nil {
		return false, err
	}
	if currentErr == nil {
		return true, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if err := s.replaceLocked(hostKeyErr.address, hostKeyErr.key, keyErr.Want); err != nil {
		return false, err
	}
	return true, nil
}

func (s *KnownHostStore) currentHostKeyError(hostKeyErr *HostKeyError) (error, *knownhosts.KeyError, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureFileLocked(); err != nil {
		return nil, nil, err
	}
	checkKnownHost, err := knownhosts.New(s.Path)
	if err != nil {
		return nil, nil, err
	}
	currentErr := checkKnownHost(
		hostKeyErr.address,
		hostAddress(hostKeyErr.address),
		hostKeyErr.key,
	)
	if currentErr == nil {
		return nil, nil, nil
	}
	var keyErr *knownhosts.KeyError
	if !errors.As(currentErr, &keyErr) {
		return nil, nil, currentErr
	}
	return currentErr, keyErr, nil
}

func (s *KnownHostStore) replaceLocked(
	address string,
	key ssh.PublicKey,
	want []knownhosts.KnownKey,
) error {
	data, err := os.ReadFile(s.Path)
	if err != nil {
		return err
	}
	removeLines := make(map[int]struct{})
	for _, known := range want {
		if known.Filename == s.Path && known.Key != nil && known.Key.Type() == key.Type() {
			removeLines[known.Line] = struct{}{}
		}
	}
	data = removeKnownHostLines(data, removeLines)
	if len(data) > 0 && data[len(data)-1] != '\n' {
		data = append(data, '\n')
	}
	data = append(data, []byte(knownhosts.Line([]string{address}, key)+"\n")...)
	return writeKnownHostsAtomically(s.Path, data)
}

func removeKnownHostLines(data []byte, remove map[int]struct{}) []byte {
	if len(remove) == 0 {
		return data
	}
	result := make([]byte, 0, len(data))
	lineNumber := 0
	for start := 0; start < len(data); {
		end := bytes.IndexByte(data[start:], '\n')
		if end >= 0 {
			end += start + 1
		} else {
			end = len(data)
		}
		lineNumber++
		if _, ok := remove[lineNumber]; !ok {
			result = append(result, data[start:end]...)
		}
		start = end
	}
	return result
}

func writeKnownHostsAtomically(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tempFile, err := os.CreateTemp(dir, ".known_hosts-*.tmp")
	if err != nil {
		return err
	}
	tempPath := tempFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = tempFile.Close()
			_ = os.Remove(tempPath)
		}
	}()
	if err := tempFile.Chmod(0o600); err != nil {
		return err
	}
	if _, err := tempFile.Write(data); err != nil {
		return err
	}
	if err := tempFile.Sync(); err != nil {
		return err
	}
	if err := tempFile.Close(); err != nil {
		return err
	}
	if err := os.Rename(tempPath, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func awaitHostKeyPrompt(
	ctx context.Context,
	language string,
	address string,
	key ssh.PublicKey,
	want []knownhosts.KnownKey,
) (bool, error) {
	id, result := registerHostKeyPrompt()
	if id == "" || result == nil {
		return false, userError("errors.sshKnownHost.promptCreateFailed")
	}
	prompt := hostKeyPrompt{
		ID:                id,
		Address:           address,
		Fingerprint:       ssh.FingerprintSHA256(key),
		KnownFingerprints: hostKeyFingerprints(want),
		Changed:           len(want) > 0,
	}
	if emitHostKeyPrompt(hostKeyPromptEventName, prompt) {
		removeHostKeyPrompt(id)
		return false, nil
	}
	select {
	case accepted := <-result:
		return accepted, nil
	case <-ctx.Done():
		removeHostKeyPrompt(id)
		return false, ctx.Err()
	}
}
