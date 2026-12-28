package sshfile

import (
	"testing"
)

func TestSelectDownloadTargetDelegatesToCallback(t *testing.T) {
	called := false
	svc := &Service{
		chooseDownloadTarget: func(remotePaths []string, chooseDirectory bool) (string, error) {
			called = true
			if len(remotePaths) != 1 || remotePaths[0] != "/tmp/demo.txt" {
				t.Fatalf("unexpected remotePaths: %v", remotePaths)
			}
			if chooseDirectory {
				t.Fatalf("expected chooseDirectory=false")
			}
			return "/local/demo.txt", nil
		},
	}
	got, err := svc.selectDownloadTarget([]string{"/tmp/demo.txt"}, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !called {
		t.Fatalf("expected chooseDownloadTarget callback to be called")
	}
	if got != "/local/demo.txt" {
		t.Fatalf("got %q, want %q", got, "/local/demo.txt")
	}
}
