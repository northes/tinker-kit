package ssh

import (
	"context"
	"net"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

// ChainHop 是连接链中的一跳：首跳直接拨号，后续跳经上一跳的 TCP 转发到达。
type ChainHop struct {
	Name    string
	Address string
	Config  *ssh.ClientConfig
}

// chainedSSHConn 承载下游连接；承认归属后关闭它会一并释放上游跳板机连接。
// 主机指纹重试会先建立后丢弃连接，因此只有确认握手成功的一跳才接管上游。
type chainedSSHConn struct {
	net.Conn
	upstream *ssh.Client
	owned    bool
}

func (c *chainedSSHConn) Close() error {
	err := c.Conn.Close()
	if c.owned {
		c.owned = false
		CloseClient(c.upstream)
	}
	return err
}

// DialChain 依次认证连接链上的每台主机，返回最后一段客户端。
// 关闭最后一段客户端会级联释放全部跳板机连接；任一跳失败都会关闭已建立的上游。
func DialChain(ctx context.Context, hops []ChainHop) (client *ssh.Client, err error) {
	if len(hops) == 0 {
		return nil, userError("errors.sshProfile.jumpNotFound")
	}
	var upstream *ssh.Client
	defer func() {
		if err != nil {
			CloseClient(upstream)
		}
	}()
	dial := localDialer
	for index, hop := range hops {
		last := index == len(hops)-1
		var finalConn *chainedSSHConn
		if upstream != nil {
			jump := upstream
			dial = func(ctx context.Context, address string) (net.Conn, error) {
				conn, dialErr := jump.DialContext(ctx, "tcp", address)
				if dialErr != nil {
					return nil, dialErr
				}
				wrapped := &chainedSSHConn{Conn: conn, upstream: jump}
				if last {
					// 只有最后一段才接管上游：主机指纹重试会丢弃失败连接，
					// 中间跳的失败不能提前断开跳板机。
					finalConn = wrapped
				}
				return wrapped, nil
			}
		}
		hopClient, hopErr := DialClientVia(ctx, dial, hop.Address, hop.Config)
		if hopErr != nil {
			if last {
				return nil, hopErr
			}
			return nil, userErrorParamsCause("errors.ssh.jumpConnectFailed", map[string]any{"name": hopName(hop)}, hopErr)
		}
		upstream = hopClient
		if finalConn != nil {
			finalConn.owned = true
		}
	}
	return upstream, nil
}

func hopName(hop ChainHop) string {
	if hop.Name != "" {
		return hop.Name
	}
	return hop.Address
}

// JumpConnections 沿 JumpProfileID 展开 target 的跳板机链，顺序为
// [最外层跳板机 ... 最近一跳]。悬空引用与循环引用都会返回用户可见错误。
func JumpConnections(profiles []Profile, target Connection) ([]Connection, error) {
	byID := make(map[string]Profile, len(profiles))
	for _, profile := range profiles {
		if profile.ID != "" {
			byID[profile.ID] = profile
		}
	}
	visited := make(map[string]struct{}, 2)
	if target.ID != "" {
		visited[target.ID] = struct{}{}
	}
	jumps := make([]Connection, 0, 2)
	current := target
	for current.JumpProfileID != "" {
		if _, seen := visited[current.JumpProfileID]; seen {
			return nil, userErrorParams("errors.sshProfile.jumpCycle", map[string]any{"name": connectionName(current)})
		}
		profile, ok := byID[current.JumpProfileID]
		if !ok {
			return nil, userErrorParams("errors.sshProfile.jumpNotFound", map[string]any{"name": connectionName(current)})
		}
		visited[profile.ID] = struct{}{}
		conn := ProfileToConnection(profile)
		jumps = append(jumps, conn)
		current = conn
	}
	// 展开顺序是 最近一跳 → 最外层，拨号顺序需要反过来。
	for left, right := 0, len(jumps)-1; left < right; left, right = left+1, right-1 {
		jumps[left], jumps[right] = jumps[right], jumps[left]
	}
	return jumps, nil
}

func connectionName(conn Connection) string {
	if conn.Name != "" {
		return conn.Name
	}
	if conn.ID != "" {
		return conn.ID
	}
	return conn.Host
}

// ConnectionHop 用一条连接配置生成一跳的握手参数。
func ConnectionHop(conn Connection, callback ssh.HostKeyCallback, timeout time.Duration) (ChainHop, error) {
	auth, err := AuthMethodsForConnection(conn)
	if err != nil {
		return ChainHop{}, err
	}
	port := conn.Port
	if port == 0 {
		port = 22
	}
	host := strings.TrimPrefix(strings.TrimSuffix(conn.Host, "]"), "[")
	return ChainHop{
		Name:    conn.Name,
		Address: net.JoinHostPort(host, strconv.Itoa(port)),
		Config:  &ssh.ClientConfig{User: conn.Username, Auth: auth, HostKeyCallback: callback, Timeout: timeout},
	}, nil
}

// JumpHops 把跳板机链展开成可以直接拨号的前置跳。
func JumpHops(jumps []Connection, callback ssh.HostKeyCallback, timeout time.Duration) ([]ChainHop, error) {
	hops := make([]ChainHop, 0, len(jumps)+1)
	for _, jump := range jumps {
		hop, err := ConnectionHop(jump, callback, timeout)
		if err != nil {
			return nil, err
		}
		hops = append(hops, hop)
	}
	return hops, nil
}

// ConnectionChainHops 按 profiles 展开 target 的跳板机链，并附上 target 自身这一跳。
func ConnectionChainHops(profiles []Profile, target Connection, callback ssh.HostKeyCallback) ([]ChainHop, error) {
	jumps, err := JumpConnections(profiles, target)
	if err != nil {
		return nil, err
	}
	hops, err := JumpHops(jumps, callback, 15*time.Second)
	if err != nil {
		return nil, err
	}
	targetHop, err := ConnectionHop(target, callback, 15*time.Second)
	if err != nil {
		return nil, err
	}
	return append(hops, targetHop), nil
}
