package main

import (
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestFormatJSONNumberMatchesJavaScript(t *testing.T) {
	cases := []struct {
		in   float64
		want string
	}{
		{1, "1"},
		{1.5, "1.5"},
		{1e21, "1e+21"},
		{1e-7, "1e-7"},
		{0.000001, "0.000001"},
		{1e20, "100000000000000000000"},
		{0.1, "0.1"},
		{1.0 / 3.0, "0.3333333333333333"},
		{0, "0"},
		{123456789, "123456789"},
		{-2.5, "-2.5"},
	}
	for _, testCase := range cases {
		if got := formatJSONNumber(testCase.in); got != testCase.want {
			t.Fatalf("formatJSONNumber(%v) = %q, want %q", testCase.in, got, testCase.want)
		}
	}
}

func TestParseAndStringifyLooseJSON(t *testing.T) {
	parsed, err := ParseJSONLoose(`{"a":1, /* c */ "b":[1,2,], // x
	"c":{"d":"e"}}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if got := StringifyJSON(parsed, ""); got != `{"a":1,"b":[1,2],"c":{"d":"e"}}` {
		t.Fatalf("unexpected compact output: %s", got)
	}
	pretty := StringifyJSON(parsed, "  ")
	if !strings.Contains(pretty, "\n  \"a\": 1,") {
		t.Fatalf("unexpected pretty output: %s", pretty)
	}
}

func TestParseJSONLooseRejectsInvalid(t *testing.T) {
	if _, err := ParseJSONLoose(`{"a":}`); err == nil {
		t.Fatal("expected parse error")
	}
	if _, err := ParseJSONLoose(`[1,2`); err == nil {
		t.Fatal("expected parse error for unterminated array")
	}
}

func TestUnicodeEscapeDecoding(t *testing.T) {
	parsed, err := ParseJSONLoose(`"\u4f60\u597d\ud83d\ude00"`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if parsed.Str != "你好😀" {
		t.Fatalf("unexpected decoded string: %q", parsed.Str)
	}
}

func TestUpdatePipelineStateVersioning(t *testing.T) {
	service := NewJSONPipelineService()
	t.Cleanup(service.shutdown)
	events := make(chan PipelineResultPayload, 8)
	service.setEventEmitter(func(_ string, data any) {
		if payload, ok := data.(PipelineResultPayload); ok {
			events <- payload
		}
	})
	info := service.OpenPipelineSession()
	source := `{"a":1}`
	first := service.UpdatePipelineState(UpdatePipelineStateRequest{
		SessionID:  info.SessionID,
		MutationID: 1,
		Source:     &source,
		Pipeline: []PipelineItem{
			{ID: "e", Enabled: true, Type: "extract", Path: "$.a"},
		},
	})
	if !first.Accepted || first.DocID != 1 || first.PipelineID != 1 {
		t.Fatalf("unexpected first update: %#v", first)
	}
	payload := waitForResult(t, events)
	if payload.Status != "ok" || payload.PreviewText != "1" {
		t.Fatalf("unexpected payload: %#v", payload)
	}
	// 相同内容不递增版本
	second := service.UpdatePipelineState(UpdatePipelineStateRequest{
		SessionID: info.SessionID, MutationID: 2, BaseDocID: 1, BasePipelineID: 1,
		Source: &source,
		Pipeline: []PipelineItem{
			{ID: "e", Enabled: true, Type: "extract", Path: "$.a"},
		},
	})
	if !second.Accepted || second.DocID != 1 || second.PipelineID != 1 || second.SourceChanged || second.PipelineChanged {
		t.Fatalf("expected unchanged versions: %#v", second)
	}
	// base 冲突
	conflict := service.UpdatePipelineState(UpdatePipelineStateRequest{
		SessionID: info.SessionID, MutationID: 3, BaseDocID: 0, BasePipelineID: 0, Source: &source,
	})
	if !conflict.Conflict {
		t.Fatalf("expected conflict: %#v", conflict)
	}
}

func TestQueryPipelineCompletion(t *testing.T) {
	service := NewJSONPipelineService()
	t.Cleanup(service.shutdown)
	events := make(chan PipelineResultPayload, 8)
	service.setEventEmitter(func(_ string, data any) {
		if payload, ok := data.(PipelineResultPayload); ok {
			events <- payload
		}
	})
	info := service.OpenPipelineSession()
	source := `{"user":{"name":"n","age":1}}`
	update := service.UpdatePipelineState(UpdatePipelineStateRequest{
		SessionID: info.SessionID, MutationID: 1, Source: &source,
		Pipeline: []PipelineItem{{ID: "e", Enabled: true, Type: "extract", Path: "$"}},
	})
	if !update.Accepted {
		t.Fatalf("update rejected: %#v", update)
	}
	waitForResult(t, events)
	response := service.QueryPipelineCompletion(QueryPipelineCompletionRequest{
		SessionID: info.SessionID, DocID: update.DocID, PipelineID: update.PipelineID,
		ItemID: "e", Field: "path", Prefix: "$.user.",
	})
	labels := map[string]bool{}
	for _, option := range response.Items {
		labels[option.Label] = true
	}
	if !labels["name"] || !labels["age"] {
		t.Fatalf("unexpected completion options: %#v", response.Items)
	}
	stale := service.QueryPipelineCompletion(QueryPipelineCompletionRequest{
		SessionID: info.SessionID, DocID: 0, PipelineID: 0, ItemID: "e", Field: "path",
	})
	if !stale.Stale {
		t.Fatal("expected stale response for old pair")
	}
}

func waitForResult(t *testing.T, events <-chan PipelineResultPayload) PipelineResultPayload {
	t.Helper()
	select {
	case payload := <-events:
		return payload
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for pipeline result")
		return PipelineResultPayload{}
	}
}

func TestEmptySourceFirstUpdateEmitsResult(t *testing.T) {
	service := NewJSONPipelineService()
	t.Cleanup(service.shutdown)
	events := make(chan PipelineResultPayload, 4)
	service.setEventEmitter(func(_ string, data any) {
		if payload, ok := data.(PipelineResultPayload); ok {
			events <- payload
		}
	})
	info := service.OpenPipelineSession()
	empty := ""
	update := service.UpdatePipelineState(UpdatePipelineStateRequest{
		SessionID: info.SessionID, MutationID: 1, Source: &empty, Pipeline: []PipelineItem{},
	})
	if !update.Accepted || update.DocID != 0 || update.PipelineID != 0 {
		t.Fatalf("unexpected update: %#v", update)
	}
	payload := waitForResult(t, events)
	if payload.Status != "ok" || payload.PreviewText != "" || !payload.PreviewComplete {
		t.Fatalf("unexpected empty payload: %#v", payload)
	}
}

func TestQueryPipelineCompletionOnErroredFilterStage(t *testing.T) {
	service := NewJSONPipelineService()
	t.Cleanup(service.shutdown)
	events := make(chan PipelineResultPayload, 4)
	service.setEventEmitter(func(_ string, data any) {
		if payload, ok := data.(PipelineResultPayload); ok {
			events <- payload
		}
	})
	info := service.OpenPipelineSession()
	source := `{"items":[{"active":true,"name":"a"}]}`
	update := service.UpdatePipelineState(UpdatePipelineStateRequest{
		SessionID: info.SessionID, MutationID: 1, Source: &source,
		Pipeline: []PipelineItem{{ID: "f", Enabled: true, Type: "filter", ArrayPath: "$.items", ItemPath: "$", FilterValue: ""}},
	})
	if !update.Accepted {
		t.Fatalf("update rejected: %#v", update)
	}
	payload := waitForResult(t, events)
	if payload.Status != "error" || payload.Error == nil || payload.Error.Code != "filterValueRequired" {
		t.Fatalf("expected filterValueRequired error: %#v", payload)
	}
	array := service.QueryPipelineCompletion(QueryPipelineCompletionRequest{
		SessionID: info.SessionID, DocID: update.DocID, PipelineID: update.PipelineID,
		ItemID: "f", Field: "arrayPath", Prefix: "$.",
	})
	labels := map[string]bool{}
	for _, option := range array.Items {
		labels[option.Label] = true
	}
	if !labels["items"] {
		t.Fatalf("arrayPath completion missing items: %#v", array.Items)
	}
	item := service.QueryPipelineCompletion(QueryPipelineCompletionRequest{
		SessionID: info.SessionID, DocID: update.DocID, PipelineID: update.PipelineID,
		ItemID: "f", Field: "itemPath", Prefix: "$.",
	})
	labels = map[string]bool{}
	for _, option := range item.Items {
		labels[option.Label] = true
	}
	if !labels["active"] || !labels["name"] {
		t.Fatalf("itemPath completion missing keys: %#v", item.Items)
	}
}

func TestQueryPipelineCompletionForArrayTrim(t *testing.T) {
	source := `{"items":[{"a":1,"b":"x"},{"b":"y","c":2}]}`
	cases := []struct {
		mode   string
		prefix string
		want   []string
	}{
		{mode: "key", prefix: "", want: []string{"a", "b", "c"}},
		{mode: "key", prefix: "b", want: []string{"b"}},
		{mode: "value", prefix: "", want: []string{`1`, `"x"`, `"y"`, `2`}},
	}
	for _, testCase := range cases {
		service := NewJSONPipelineService()
		t.Cleanup(service.shutdown)
		events := make(chan PipelineResultPayload, 8)
		service.setEventEmitter(func(_ string, data any) {
			if payload, ok := data.(PipelineResultPayload); ok {
				events <- payload
			}
		})
		info := service.OpenPipelineSession()
		update := service.UpdatePipelineState(UpdatePipelineStateRequest{
			SessionID: info.SessionID, MutationID: 1, Source: &source,
			Pipeline: []PipelineItem{
				{ID: "e", Enabled: true, Type: "extract", Path: "$.items"},
				{ID: "t", Enabled: true, Type: "arrayTrim", ArrayPath: "$", MatchMode: testCase.mode, FilterValue: "a"},
			},
		})
		if !update.Accepted {
			t.Fatalf("update rejected: %#v", update)
		}
		waitForResult(t, events)
		response := service.QueryPipelineCompletion(QueryPipelineCompletionRequest{
			SessionID: info.SessionID, DocID: update.DocID, PipelineID: update.PipelineID,
			ItemID: "t", Field: "filterValue", Prefix: testCase.prefix,
		})
		labels := map[string]bool{}
		for _, option := range response.Items {
			labels[option.Label] = true
		}
		for _, want := range testCase.want {
			if !labels[want] {
				t.Fatalf("mode %s prefix %q missing %q: %#v", testCase.mode, testCase.prefix, want, response.Items)
			}
		}
	}
}

func TestQueryPipelineCompletionOffersWildcard(t *testing.T) {
	// 数组根节点元素数超过补全上限，通配不能被截断。
	parts := make([]string, 200)
	for index := range parts {
		parts[index] = strconv.Itoa(index)
	}
	arrayItems := completionLabelsFor(t, "["+strings.Join(parts, ",")+"]", "$[")
	if !hasCompletionLabel(arrayItems, "[*]") {
		t.Fatalf("array bracket completion missing [*]: %d items", len(arrayItems))
	}
	if !hasCompletionLabel(arrayItems, "[0]") {
		t.Fatal("array bracket completion missing [0]")
	}

	// 对象根节点同样支持按通配展开值。
	objectItems := completionLabelsFor(t, `{"a":1,"b":2}`, "$[")
	if !hasCompletionLabel(objectItems, "[*]") {
		t.Fatalf("object bracket completion missing [*]: %#v", objectItems)
	}
	if !hasCompletionLabel(objectItems, "['a']") {
		t.Fatalf("object bracket completion missing ['a']: %#v", objectItems)
	}
}

func completionLabelsFor(t *testing.T, source, prefix string) []CompletionOption {
	t.Helper()
	service := NewJSONPipelineService()
	t.Cleanup(service.shutdown)
	events := make(chan PipelineResultPayload, 8)
	service.setEventEmitter(func(_ string, data any) {
		if payload, ok := data.(PipelineResultPayload); ok {
			events <- payload
		}
	})
	info := service.OpenPipelineSession()
	update := service.UpdatePipelineState(UpdatePipelineStateRequest{
		SessionID: info.SessionID, MutationID: 1, Source: &source,
		Pipeline: []PipelineItem{{ID: "e", Enabled: true, Type: "extract", Path: "$"}},
	})
	if !update.Accepted {
		t.Fatalf("update rejected: %#v", update)
	}
	waitForResult(t, events)
	response := service.QueryPipelineCompletion(QueryPipelineCompletionRequest{
		SessionID: info.SessionID, DocID: update.DocID, PipelineID: update.PipelineID,
		ItemID: "e", Field: "path", Prefix: prefix,
	})
	return response.Items
}

func hasCompletionLabel(items []CompletionOption, label string) bool {
	for _, item := range items {
		if item.Label == label {
			return true
		}
	}
	return false
}
