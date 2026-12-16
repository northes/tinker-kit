package ssh

import (
	"context"
	"errors"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

func TestHandshakeGateLimitsConcurrentConnections(t *testing.T) {
	const limit = 3
	gate := NewHandshakeGate(limit)
	var active atomic.Int32
	var peak atomic.Int32
	var workers sync.WaitGroup

	for range 24 {
		workers.Add(1)
		go func() {
			defer workers.Done()
			release, err := gate.Acquire(context.Background())
			if err != nil {
				t.Errorf("acquire handshake slot: %v", err)
				return
			}
			current := active.Add(1)
			for observed := peak.Load(); current > observed && !peak.CompareAndSwap(observed, current); observed = peak.Load() {
			}
			time.Sleep(time.Millisecond)
			active.Add(-1)
			release()
		}()
	}
	workers.Wait()
	if got := peak.Load(); got > limit {
		t.Fatalf("peak concurrent handshakes = %d, want at most %d", got, limit)
	}
}

func TestAuthenticationFailureClassification(t *testing.T) {
	if !IsAuthenticationFailure(errors.New("ssh: handshake failed: ssh: unable to authenticate")) {
		t.Fatal("SSH credential rejection should be classified as an authentication failure")
	}
	if IsAuthenticationFailure(errors.New("ssh: handshake failed: EOF")) {
		t.Fatal("a handshake disconnect should not be reported as an authentication failure")
	}
}

type testSSHPublicKey string

func (key testSSHPublicKey) Type() string {
	return string(key)
}

func (key testSSHPublicKey) Marshal() []byte {
	return []byte(key)
}

func (key testSSHPublicKey) Verify([]byte, *ssh.Signature) error {
	return nil
}

func TestHostKeyAlgorithmsFollowKnownRSAKeyType(t *testing.T) {
	algorithms := sshHostKeyAlgorithmsForKnownKeys([]knownhosts.KnownKey{
		{Key: testSSHPublicKey(ssh.KeyAlgoRSA)},
	})
	if want := []string{ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSA}; !reflect.DeepEqual(algorithms, want) {
		t.Fatalf("RSA 主机密钥算法 = %#v, want %#v", algorithms, want)
	}
}
