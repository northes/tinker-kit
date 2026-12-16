package ssh

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

func TestKnownHostStoreTrustsAndReplacesHostKey(t *testing.T) {
	keyPair := func() ssh.PublicKey {
		_, private, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatalf("生成测试主机密钥失败: %v", err)
		}
		key, err := ssh.NewPublicKey(private.Public())
		if err != nil {
			t.Fatalf("构造测试主机公钥失败: %v", err)
		}
		return key
	}
	firstKey, secondKey := keyPair(), keyPair()
	store := &KnownHostStore{
		Path: filepath.Join(t.TempDir(), "known_hosts"),
		Prompt: func(_ string, _ string, _ ssh.PublicKey, _ []knownhosts.KnownKey) bool {
			return true
		},
	}
	callback, err := store.callback("zh-CN")
	if err != nil {
		t.Fatalf("创建应用 known_hosts 回调失败: %v", err)
	}
	host := hostAddress("example.test:22")
	err = callback(string(host), host, firstKey)
	var firstError *HostKeyError
	if !errors.As(err, &firstError) || len(firstError.want) != 0 {
		t.Fatalf("首次连接应返回未知主机挑战，实际错误: %v", err)
	}
	if accepted, err := store.confirm(context.Background(), firstError); err != nil || !accepted {
		t.Fatalf("接受未知主机失败: accepted=%t err=%v", accepted, err)
	}
	callback, err = store.callback("zh-CN")
	if err != nil {
		t.Fatalf("重新加载应用 known_hosts 失败: %v", err)
	}
	if err := callback(string(host), host, firstKey); err != nil {
		t.Fatalf("已信任的主机密钥不应失败: %v", err)
	}

	err = callback(string(host), host, secondKey)
	var changedError *HostKeyError
	if !errors.As(err, &changedError) || len(changedError.want) != 1 {
		t.Fatalf("密钥变更应返回变更挑战，实际错误: %v", err)
	}
	if accepted, err := store.confirm(context.Background(), changedError); err != nil || !accepted {
		t.Fatalf("更新主机密钥失败: accepted=%t err=%v", accepted, err)
	}
	content, err := os.ReadFile(store.Path)
	if err != nil {
		t.Fatalf("读取应用 known_hosts 失败: %v", err)
	}
	firstLine := knownhosts.Line([]string{string(host)}, firstKey)
	secondLine := knownhosts.Line([]string{string(host)}, secondKey)
	if strings.Contains(string(content), firstLine) || !strings.Contains(string(content), secondLine) {
		t.Fatalf("更新后 known_hosts 未替换旧指纹: %s", content)
	}
	callback, err = store.callback("zh-CN")
	if err != nil {
		t.Fatalf("再次加载应用 known_hosts 失败: %v", err)
	}
	if err := callback(string(host), host, secondKey); err != nil {
		t.Fatalf("更新后的主机密钥不应失败: %v", err)
	}
}

func TestHostKeyPromptDoesNotBlockOtherHandshakes(t *testing.T) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("生成测试主机密钥失败: %v", err)
	}
	key, err := ssh.NewPublicKey(private.Public())
	if err != nil {
		t.Fatalf("构造测试主机公钥失败: %v", err)
	}
	started := make(chan struct{})
	release := make(chan struct{})
	var releaseOnce sync.Once
	releasePrompt := func() { releaseOnce.Do(func() { close(release) }) }
	defer releasePrompt()
	store := &KnownHostStore{
		Path: filepath.Join(t.TempDir(), "known_hosts"),
		Prompt: func(string, string, ssh.PublicKey, []knownhosts.KnownKey) bool {
			close(started)
			<-release
			return false
		},
	}
	callback, err := store.callback("zh-CN")
	if err != nil {
		t.Fatalf("创建应用 known_hosts 回调失败: %v", err)
	}
	host := hostAddress("example.test:22")
	err = callback(string(host), host, key)
	var hostKeyErr *HostKeyError
	if !errors.As(err, &hostKeyErr) {
		t.Fatalf("首次连接应返回未知主机挑战，实际错误: %v", err)
	}
	done := make(chan struct{})
	go func() {
		_, _ = store.confirm(context.Background(), hostKeyErr)
		close(done)
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("主机确认没有开始")
	}
	otherDone := make(chan error, 1)
	go func() {
		_, callbackErr := store.callback("zh-CN")
		otherDone <- callbackErr
	}()
	select {
	case err := <-otherDone:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(200 * time.Millisecond):
		t.Fatal("等待主机密钥确认时不能挡住其他 SSH 握手")
	}
	releasePrompt()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("主机确认没有结束")
	}
}

func TestKnownHostStoreManagesExistingEntries(t *testing.T) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("生成测试主机密钥失败: %v", err)
	}
	key, err := ssh.NewPublicKey(private.Public())
	if err != nil {
		t.Fatalf("构造测试主机公钥失败: %v", err)
	}
	_, secondPrivate, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("生成第二个测试主机密钥失败: %v", err)
	}
	secondKey, err := ssh.NewPublicKey(secondPrivate.Public())
	if err != nil {
		t.Fatalf("构造第二个测试主机公钥失败: %v", err)
	}
	store := &KnownHostStore{Path: filepath.Join(t.TempDir(), "known_hosts")}
	data := []byte(
		knownhosts.Line([]string{"example.test:2222"}, key) + " first\n" +
			knownhosts.Line([]string{"other.test:22"}, secondKey) + "\n",
	)
	if err := os.WriteFile(store.Path, data, 0o600); err != nil {
		t.Fatalf("写入测试 known_hosts 失败: %v", err)
	}
	entries, err := store.List()
	if err != nil {
		t.Fatalf("读取应用 known_hosts 记录失败: %v", err)
	}
	if len(entries) != 2 || entries[0].Hosts != "[example.test]:2222" ||
		entries[0].KeyType != ssh.KeyAlgoED25519 || entries[0].Comment != "first" {
		t.Fatalf("解析应用 known_hosts 记录异常: %#v", entries)
	}
	updated := entries[0]
	updated.Hosts = "[updated.test]:2222"
	updated.Comment = "updated"
	normalized, err := store.Update(updated)
	if err != nil {
		t.Fatalf("更新应用 known_hosts 记录失败: %v", err)
	}
	if normalized.Hosts != "[updated.test]:2222" || normalized.Comment != "updated" ||
		normalized.Fingerprint != entries[0].Fingerprint {
		t.Fatalf("规范化后的 SSH 主机记录异常: %#v", normalized)
	}
	entries, err = store.List()
	if err != nil {
		t.Fatalf("更新后读取应用 known_hosts 记录失败: %v", err)
	}
	if len(entries) != 2 || entries[0].ID != normalized.ID {
		t.Fatalf("更新后的应用 known_hosts 记录异常: %#v", entries)
	}
	if err := store.Delete(normalized.ID); err != nil {
		t.Fatalf("删除应用 known_hosts 记录失败: %v", err)
	}
	entries, err = store.List()
	if err != nil {
		t.Fatalf("删除后读取应用 known_hosts 记录失败: %v", err)
	}
	if len(entries) != 1 || entries[0].Hosts != "other.test" {
		t.Fatalf("删除后的应用 known_hosts 记录异常: %#v", entries)
	}
	if _, err := store.Update(KnownHost{Hosts: "new.test", PublicKey: entries[0].PublicKey}); err == nil {
		t.Fatal("没有记录 ID 时不应创建新的 known_hosts 记录")
	}
}
