package main

import (
	"testing"

	internalssh "tinkerkit/internal/ssh"

	"golang.org/x/crypto/ssh"
)

type testSSHServer struct {
	*internalssh.TestServer
	address string
}

func startTestSSHServerWithOptions(t *testing.T, user, password string, routes map[string]string, sftpDir string, execute ...func(ssh.Channel, string)) *testSSHServer {
	t.Helper()
	s := internalssh.StartTestServerWithOptions(t, user, password, routes, sftpDir, execute...)
	return &testSSHServer{TestServer: s, address: s.Address}
}

func testSSHClientConfig(user, password string) *ssh.ClientConfig {
	return internalssh.TestClientConfig(user, password)
}

func awaitTestSSHServerIdle(t *testing.T, server *testSSHServer, label string) {
	t.Helper()
	internalssh.AwaitTestServerIdle(t, server.TestServer, label)
}
