package ssh

import (
	"context"
	"errors"
	"testing"
)

func TestDialChainConnectsThroughJump(t *testing.T) {
	target := StartTestServer(t, "target-user", "target-pass", nil)
	jump := StartTestServer(t, "jump-user", "jump-pass", map[string]string{"target.test:22": target.Address})
	hops := []ChainHop{
		{Name: "sshA", Address: jump.Address, Config: TestClientConfig("jump-user", "jump-pass")},
		// target.test 只有跳板机能解析，客户端直接拨号不会成功。
		{Name: "sshB", Address: "target.test:22", Config: TestClientConfig("target-user", "target-pass")},
	}
	client, err := DialChain(context.Background(), hops)
	if err != nil {
		t.Fatalf("经跳板机连接目标失败: %v", err)
	}
	session, err := client.NewSession()
	if err != nil {
		t.Fatalf("目标会话建立失败: %v", err)
	}
	output, err := session.Output("echo ok")
	if err != nil || string(output) != "ok" {
		t.Fatalf("经跳板机执行命令结果异常: %q, %v", output, err)
	}
	_ = session.Close()
	if jump.Active.Load() != 1 {
		t.Fatalf("跳板机应保持一条转发连接: %d", jump.Active.Load())
	}
	CloseClient(client)
	AwaitTestServerIdle(t, jump, "跳板机")
}

func TestDialChainSupportsMultipleJumps(t *testing.T) {
	target := StartTestServer(t, "target-user", "target-pass", nil)
	inner := StartTestServer(t, "inner-user", "inner-pass", map[string]string{"target.test:22": target.Address})
	outer := StartTestServer(t, "outer-user", "outer-pass", map[string]string{"inner.test:22": inner.Address})
	hops := []ChainHop{
		{Name: "outer", Address: outer.Address, Config: TestClientConfig("outer-user", "outer-pass")},
		{Name: "inner", Address: "inner.test:22", Config: TestClientConfig("inner-user", "inner-pass")},
		{Name: "target", Address: "target.test:22", Config: TestClientConfig("target-user", "target-pass")},
	}
	client, err := DialChain(context.Background(), hops)
	if err != nil {
		t.Fatalf("两级跳板机连接失败: %v", err)
	}
	if _, err := client.NewSession(); err != nil {
		t.Fatalf("目标会话建立失败: %v", err)
	}
	CloseClient(client)
	AwaitTestServerIdle(t, outer, "外层跳板机")
	AwaitTestServerIdle(t, inner, "内层跳板机")
}

func TestDialChainNamesFailingJump(t *testing.T) {
	target := StartTestServer(t, "target-user", "target-pass", nil)
	jump := StartTestServer(t, "jump-user", "jump-pass", map[string]string{"target.test:22": target.Address})
	hops := []ChainHop{
		{Name: "sshA", Address: jump.Address, Config: TestClientConfig("jump-user", "wrong-pass")},
		{Name: "sshB", Address: "target.test:22", Config: TestClientConfig("target-user", "target-pass")},
	}
	client, err := DialChain(context.Background(), hops)
	if err == nil {
		CloseClient(client)
		t.Fatal("跳板机认证失败时应返回错误")
	}
	if key := LocalizedErrorKey(err); key != "errors.ssh.jumpConnectFailed" {
		t.Fatalf("跳板机失败应指明确切机器，实际错误: %v (key=%s)", err, key)
	}
	var localized *LocalizedError
	if !errors.As(err, &localized) || localized.Params["name"] != "sshA" {
		t.Fatalf("跳板机失败错误缺少机器名称: %v", err)
	}
}

func TestDialChainReportsUnreachableTarget(t *testing.T) {
	jump := StartTestServer(t, "jump-user", "jump-pass", nil)
	hops := []ChainHop{
		{Name: "sshA", Address: jump.Address, Config: TestClientConfig("jump-user", "jump-pass")},
		{Name: "sshB", Address: "target.test:22", Config: TestClientConfig("target-user", "target-pass")},
	}
	client, err := DialChain(context.Background(), hops)
	if err == nil {
		CloseClient(client)
		t.Fatal("跳板机无法到达目标时应返回错误")
	}
	if key := LocalizedErrorKey(err); key != "" {
		t.Fatalf("目标连接失败应保留原始错误，不能误报为跳板机失败: %v (key=%s)", err, key)
	}
	AwaitTestServerIdle(t, jump, "跳板机")
}

func TestJumpConnectionsResolvesOutermostFirst(t *testing.T) {
	profiles := []Profile{
		{ID: "a", Name: "A", Host: "a.example.com", Port: 22, Username: "u", Password: "p"},
		{ID: "b", Name: "B", Host: "b.example.com", Port: 22, Username: "u", Password: "p", JumpProfileID: "a"},
		{ID: "c", Name: "C", Host: "c.example.com", Port: 2222, Username: "u", Password: "p", JumpProfileID: "b"},
	}
	jumps, err := JumpConnections(profiles, ProfileToConnection(profiles[2]))
	if err != nil {
		t.Fatalf("解析跳板机链失败: %v", err)
	}
	if len(jumps) != 2 || jumps[0].ID != "a" || jumps[1].ID != "b" {
		t.Fatalf("跳板机链顺序应为最外层在前: %#v", jumps)
	}
	if direct, err := JumpConnections(profiles, ProfileToConnection(profiles[0])); err != nil || len(direct) != 0 {
		t.Fatalf("没有跳板机的配置不应产生跳: %#v, %v", direct, err)
	}
}

func TestJumpConnectionsRejectsDanglingAndCycles(t *testing.T) {
	dangling := []Profile{{
		ID: "b", Name: "B", Host: "b.example.com", Port: 22, Username: "u", Password: "p", JumpProfileID: "missing",
	}}
	_, err := JumpConnections(dangling, ProfileToConnection(dangling[0]))
	if key := LocalizedErrorKey(err); key != "errors.sshProfile.jumpNotFound" {
		t.Fatalf("悬空跳板机引用应返回明确错误，实际: %v (key=%s)", err, key)
	}

	cyclic := []Profile{
		{ID: "a", Name: "A", Host: "a.example.com", Port: 22, Username: "u", Password: "p", JumpProfileID: "b"},
		{ID: "b", Name: "B", Host: "b.example.com", Port: 22, Username: "u", Password: "p", JumpProfileID: "a"},
	}
	_, err = JumpConnections(cyclic, ProfileToConnection(cyclic[0]))
	if key := LocalizedErrorKey(err); key != "errors.sshProfile.jumpCycle" {
		t.Fatalf("循环跳板机引用应返回明确错误，实际: %v (key=%s)", err, key)
	}
}

func TestValidateProfilesAllowsDanglingJumpButRejectsCycle(t *testing.T) {
	// 删除跳板机会留下悬空引用，界面需要能显示并修复，因此保存时允许。
	if err := ValidateProfiles([]Profile{{
		ID: "b", Host: "b.example.com", Username: "u", Password: "p", JumpProfileID: "deleted",
	}}); err != nil {
		t.Fatalf("悬空跳板机引用应允许保存: %v", err)
	}
	err := ValidateProfiles([]Profile{
		{ID: "a", Host: "a.example.com", Username: "u", Password: "p", JumpProfileID: "b"},
		{ID: "b", Host: "b.example.com", Username: "u", Password: "p", JumpProfileID: "a"},
	})
	if key := LocalizedErrorKey(err); key != "errors.sshProfile.jumpCycle" {
		t.Fatalf("循环跳板机引用应拒绝保存，实际: %v (key=%s)", err, key)
	}
	if _, err := NormalizeProfile(Profile{
		ID: "a", Host: "a.example.com", Username: "u", Password: "p", JumpProfileID: "a",
	}); err == nil {
		t.Fatal("配置不应把自身设为跳板机")
	}
}
