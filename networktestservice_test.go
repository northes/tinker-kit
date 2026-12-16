package main

import (
	"encoding/json"
	"testing"
)

func TestNetworkTestServiceFacade(t *testing.T) {
	service := NewNetworkTestService()
	if service.ServiceName() != "NetworkTestService" {
		t.Fatalf("ServiceName() = %q", service.ServiceName())
	}
	if _, err := service.resolveNetworkTestSource("local"); err != nil {
		t.Fatalf("resolveNetworkTestSource(local) returned error: %v", err)
	}
	if _, err := service.resolveNetworkTestSource("missing"); localizedErrorKey(err) != "networkTestTool.backend.sourceMissing" {
		t.Fatalf("resolveNetworkTestSource(missing) = %v", err)
	}
	result := service.RunNetworkTest(NetworkTestRequest{
		Protocol: "unknown",
		Target:   "example.com",
	})
	var payload struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal([]byte(result.Error), &payload); err != nil {
		t.Fatalf("unmarshal result.Error failed: %v (%q)", err, result.Error)
	}
	if result.Status != "error" || payload.Key != "networkTestTool.backend.unsupportedProtocol" {
		t.Fatalf("RunNetworkTest(unknown) = %+v", result)
	}
}
