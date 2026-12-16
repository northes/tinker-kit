package jsonpipeline

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"testing"
)

type testNode struct {
	kind Kind
	b    bool
	num  float64
	str  string
	arr  []Value
	obj  []Member
}

func (n *testNode) Kind() Kind     { return n.kind }
func (n *testNode) Bool() bool     { return n.b }
func (n *testNode) Num() float64   { return n.num }
func (n *testNode) Str() string    { return n.str }
func (n *testNode) Arr() []Value   { return n.arr }
func (n *testNode) Obj() []Member  { return n.obj }
func (n *testNode) IsObject() bool { return n != nil && n.kind == KindObject }
func (n *testNode) IsArray() bool  { return n != nil && n.kind == KindArray }
func (n *testNode) IsScalar() bool {
	if n == nil {
		return false
	}
	switch n.kind {
	case KindNull, KindBool, KindNumber, KindString:
		return true
	default:
		return false
	}
}
func (n *testNode) Member(key string) (Value, bool) {
	if !n.IsObject() {
		return nil, false
	}
	for _, member := range n.obj {
		if member.Key == key {
			return member.Value, true
		}
	}
	return nil, false
}
func (n *testNode) SetMember(key string, value Value) Value {
	next := make([]Member, 0, len(n.obj)+1)
	replaced := false
	for _, member := range n.obj {
		if member.Key == key {
			next = append(next, Member{Key: key, Value: value})
			replaced = true
			continue
		}
		next = append(next, member)
	}
	if !replaced {
		next = append(next, Member{Key: key, Value: value})
	}
	return &testNode{kind: KindObject, obj: next}
}

type testCodec struct{}

func (testCodec) NewArray(items []Value) Value {
	if items == nil {
		items = []Value{}
	}
	return &testNode{kind: KindArray, arr: items}
}

func (testCodec) NewObject(members []Member) Value {
	if members == nil {
		members = []Member{}
	}
	return &testNode{kind: KindObject, obj: members}
}

func (testCodec) NewString(value string) Value {
	return &testNode{kind: KindString, str: value}
}

func (c testCodec) ParseLoose(source string) (Value, error) {
	dec := json.NewDecoder(strings.NewReader(source))
	val, err := c.decodeValue(dec)
	if err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errors.New("trailing data")
	}
	return val, nil
}

func (c testCodec) decodeValue(dec *json.Decoder) (Value, error) {
	tok, err := dec.Token()
	if err != nil {
		return nil, err
	}
	switch v := tok.(type) {
	case nil:
		return &testNode{kind: KindNull}, nil
	case bool:
		return &testNode{kind: KindBool, b: v}, nil
	case float64:
		return &testNode{kind: KindNumber, num: v}, nil
	case string:
		return &testNode{kind: KindString, str: v}, nil
	case json.Delim:
		switch v {
		case '[':
			items := []Value{}
			for dec.More() {
				item, err := c.decodeValue(dec)
				if err != nil {
					return nil, err
				}
				items = append(items, item)
			}
			end, err := dec.Token()
			if err != nil || end != json.Delim(']') {
				return nil, errors.New("unterminated array")
			}
			return c.NewArray(items), nil
		case '{':
			members := []Member{}
			for dec.More() {
				keyTok, err := dec.Token()
				if err != nil {
					return nil, err
				}
				key, ok := keyTok.(string)
				if !ok {
					return nil, errors.New("expected string key")
				}
				val, err := c.decodeValue(dec)
				if err != nil {
					return nil, err
				}
				members = append(members, Member{Key: key, Value: val})
			}
			end, err := dec.Token()
			if err != nil || end != json.Delim('}') {
				return nil, errors.New("unterminated object")
			}
			return c.NewObject(members), nil
		}
	}
	return nil, errors.New("unexpected token")
}

func (c testCodec) Stringify(value Value, indent string) string {
	var builder strings.Builder
	c.WriteJSON(&builder, value, indent, 0)
	return builder.String()
}

func (c testCodec) WriteJSON(sink WriteSink, value Value, indent string, depth int) {
	if value == nil {
		_, _ = sink.WriteString("null")
		return
	}
	switch value.Kind() {
	case KindNull:
		_, _ = sink.WriteString("null")
	case KindBool:
		if value.Bool() {
			_, _ = sink.WriteString("true")
		} else {
			_, _ = sink.WriteString("false")
		}
	case KindNumber:
		_, _ = sink.WriteString(strconv.FormatFloat(value.Num(), 'g', -1, 64))
	case KindString:
		encoded, _ := json.Marshal(value.Str())
		_, _ = sink.WriteString(string(encoded))
	case KindArray:
		arr := value.Arr()
		if len(arr) == 0 {
			_, _ = sink.WriteString("[]")
			return
		}
		_ = sink.WriteByte('[')
		for i, item := range arr {
			if i > 0 {
				_ = sink.WriteByte(',')
			}
			c.WriteJSON(sink, item, indent, depth+1)
		}
		_ = sink.WriteByte(']')
	case KindObject:
		obj := value.Obj()
		if len(obj) == 0 {
			_, _ = sink.WriteString("{}")
			return
		}
		_ = sink.WriteByte('{')
		for i, member := range obj {
			if i > 0 {
				_ = sink.WriteByte(',')
			}
			keyBytes, _ := json.Marshal(member.Key)
			_, _ = sink.WriteString(string(keyBytes))
			_ = sink.WriteByte(':')
			c.WriteJSON(sink, member.Value, indent, depth+1)
		}
		_ = sink.WriteByte('}')
	}
}

func newTestEngine() (*Engine, testCodec) {
	codec := testCodec{}
	return NewEngine(codec), codec
}

func pipelineItems(t *testing.T, items []PipelineItem) []PipelineItem {
	t.Helper()
	return NormalizePipelineItems(items)
}

func TestRunPipelineOperations(t *testing.T) {
	engine, codec := newTestEngine()
	doc, err := codec.ParseLoose(`{"users":[{"name":"b","age":30},{"name":"a","age":20}],"meta":{"z":1}}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	items := pipelineItems(t, []PipelineItem{
		{ID: "e", Enabled: true, Type: "extract", Path: "$.users"},
		{ID: "s", Enabled: true, Type: "arraySort", ArrayPath: "$", ItemPath: "$.name", Direction: "asc"},
	})
	run := engine.RunPipeline(context.Background(), doc, items, nil)
	if run.Error != nil {
		t.Fatalf("unexpected error: %#v", run.Error)
	}
	if got := codec.Stringify(run.Output, ""); got != `[{"name":"a","age":20},{"name":"b","age":30}]` {
		t.Fatalf("unexpected sorted output: %s", got)
	}
}

func TestRunPipelineFilter(t *testing.T) {
	engine, codec := newTestEngine()
	doc, _ := codec.ParseLoose(`{"items":[{"active":true,"n":1},{"active":false,"n":2},{"active":true,"n":3}]}`)
	items := pipelineItems(t, []PipelineItem{
		{ID: "f", Enabled: true, Type: "filter", ArrayPath: "$.items", ItemPath: "$.active", FilterValue: "true"},
	})
	run := engine.RunPipeline(context.Background(), doc, items, nil)
	if run.Error != nil {
		t.Fatalf("unexpected error: %#v", run.Error)
	}
	if got := codec.Stringify(run.Output, ""); got != `{"items":[{"active":true,"n":1},{"active":true,"n":3}]}` {
		t.Fatalf("unexpected filtered output: %s", got)
	}
}

func TestRunPipelineFilterOperators(t *testing.T) {
	engine, codec := newTestEngine()
	doc, err := codec.ParseLoose(`{"items":[{"id":"a","n":1,"s":"ab","v":null,"e":{}},{"id":"b","n":2,"s":"abc","v":"x","e":[]},{"id":"c","n":3,"s":"a","v":0,"e":""},{"id":"d","n":null,"s":"","v":false,"e":null},{"id":"e","n":4,"s":"abcd","v":"","e":"z"}]}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	cases := []struct {
		operator string
		itemPath string
		value    string
		want     string
	}{
		{operator: "gt", itemPath: "$.n", value: "2", want: `["c","e"]`},
		{operator: "gte", itemPath: "$.n", value: "2", want: `["b","c","e"]`},
		{operator: "eq", itemPath: "$.n", value: "2", want: `["b"]`},
		{operator: "lt", itemPath: "$.n", value: "2", want: `["a"]`},
		{operator: "lte", itemPath: "$.n", value: "2", want: `["a","b"]`},
		{operator: "notNull", itemPath: "$.v", value: "", want: `["b","c","d","e"]`},
		{operator: "notEmpty", itemPath: "$.e", value: "", want: `["e"]`},
		{operator: "isNull", itemPath: "$.v", value: "", want: `["a"]`},
		{operator: "isEmpty", itemPath: "$.v", value: "", want: `["a","e"]`},
		{operator: "stringLengthGt", itemPath: "$.s", value: "2", want: `["b","e"]`},
		{operator: "stringLengthGte", itemPath: "$.s", value: "2", want: `["a","b","e"]`},
		{operator: "stringLengthEq", itemPath: "$.s", value: "2", want: `["a"]`},
		{operator: "stringLengthLt", itemPath: "$.s", value: "2", want: `["c","d"]`},
		{operator: "stringLengthLte", itemPath: "$.s", value: "2", want: `["a","c","d"]`},
	}
	for _, testCase := range cases {
		run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
			{ID: "f", Enabled: true, Type: "filter", ArrayPath: "$.items", ItemPath: testCase.itemPath, Operator: testCase.operator, FilterValue: testCase.value},
			{ID: "e", Enabled: true, Type: "extract", Path: "$.items[*].id"},
		}), nil)
		if run.Error != nil {
			t.Fatalf("operator %s returned error: %#v", testCase.operator, run.Error)
		}
		if got := codec.Stringify(run.Output, ""); got != testCase.want {
			t.Fatalf("operator %s = %s, want %s", testCase.operator, got, testCase.want)
		}
	}
	for _, value := range []string{`"2"`, "-1", "1.5"} {
		run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
			{ID: "f", Enabled: true, Type: "filter", ArrayPath: "$.items", ItemPath: "$.s", Operator: "stringLengthEq", FilterValue: value},
		}), nil)
		if run.Error == nil || run.Error.Code != "filterLengthInvalid" {
			t.Fatalf("string length value %s: expected filterLengthInvalid, got %#v", value, run.Error)
		}
	}
}

func TestRunPipelineArrayTrim(t *testing.T) {
	engine, codec := newTestEngine()
	doc, err := codec.ParseLoose(`{"items":[{"a":1,"b":2,"c":"x"},{"a":3,"d":4},"keep",["a"],{"1":"one","a":2}]}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	cases := []struct {
		mode  string
		value string
		want  string
	}{
		{mode: "key", value: "a,c", want: `{"items":[{"a":1,"c":"x"},{"a":3},"keep",["a"],{"a":2}]}`},
		{mode: "value", value: "1,x,4", want: `{"items":[{"a":1,"c":"x"},{"d":4},"keep",["a"],{}]}`},
		{mode: "key", value: "1", want: `{"items":[{},{}, "keep",["a"],{"1":"one"}]}`},
	}
	for _, testCase := range cases {
		run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
			{ID: "t", Enabled: true, Type: "arrayTrim", ArrayPath: "$.items", MatchMode: testCase.mode, FilterValue: testCase.value},
		}), nil)
		if run.Error != nil {
			t.Fatalf("mode %s value %q returned error: %#v", testCase.mode, testCase.value, run.Error)
		}
		got := codec.Stringify(run.Output, "")
		// 统一比较时去掉空白差异，避免手写期望中的空格影响结果。
		got = strings.ReplaceAll(got, " ", "")
		want := strings.ReplaceAll(testCase.want, " ", "")
		if got != want {
			t.Fatalf("mode %s value %q = %s, want %s", testCase.mode, testCase.value, got, want)
		}
	}
	run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
		{ID: "t", Enabled: true, Type: "arrayTrim", ArrayPath: "$.items", MatchMode: "key", FilterValue: ""},
	}), nil)
	if run.Error == nil || run.Error.Code != "filterValueRequired" {
		t.Fatalf("empty trim list: expected filterValueRequired, got %#v", run.Error)
	}
}

func TestRunPipelineExtractThenArrayTrim(t *testing.T) {
	engine, codec := newTestEngine()
	doc, err := codec.ParseLoose(`{"Result":{"data":[{"floor_name":"L4","uuid":"a"},{"floor_name":"L2","uuid":"b"}]}}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
		{ID: "e", Enabled: true, Type: "extract", Path: "$.Result.data"},
		{ID: "t", Enabled: true, Type: "arrayTrim", ArrayPath: "$", MatchMode: "key", FilterValue: "floor_name"},
	}), nil)
	if run.Error != nil {
		t.Fatalf("unexpected error: %#v", run.Error)
	}
	if got := codec.Stringify(run.Output, ""); got != `[{"floor_name":"L4"},{"floor_name":"L2"}]` {
		t.Fatalf("unexpected trim output: %s", got)
	}
}

func TestRunPipelineFilterIncludesExcludes(t *testing.T) {
	engine, codec := newTestEngine()
	doc, err := codec.ParseLoose(`{"items":[{"id":"a","color":"red"},{"id":"b","color":"green"},{"id":"c","color":"blue"},{"id":"d"},{"id":"e","color":1},{"id":"f","color":"1"},{"id":"g","color":null},{"id":"h","color":{"x":1}}]}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	cases := []struct {
		operator string
		value    string
		want     string
	}{
		{operator: "includes", value: "red, blue", want: `["a","c"]`},
		{operator: "includes", value: "1", want: `["e"]`},
		{operator: "includes", value: `"1"`, want: `["f"]`},
		{operator: "excludes", value: "red,green", want: `["c","d","e","f","g","h"]`},
		{operator: "excludes", value: "null", want: `["a","b","c","d","e","f","h"]`},
		{operator: "excludes", value: "red,green,blue,1,\"1\",null", want: `["d","h"]`},
	}
	for _, testCase := range cases {
		run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
			{ID: "f", Enabled: true, Type: "filter", ArrayPath: "$.items", ItemPath: "$.color", Operator: testCase.operator, FilterValue: testCase.value},
			{ID: "e", Enabled: true, Type: "extract", Path: "$.items[*].id"},
		}), nil)
		if run.Error != nil {
			t.Fatalf("operator %s value %q returned error: %#v", testCase.operator, testCase.value, run.Error)
		}
		if got := codec.Stringify(run.Output, ""); got != testCase.want {
			t.Fatalf("operator %s value %q = %s, want %s", testCase.operator, testCase.value, got, testCase.want)
		}
	}
	for _, value := range []string{"", " , "} {
		run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
			{ID: "f", Enabled: true, Type: "filter", ArrayPath: "$.items", ItemPath: "$.color", Operator: "includes", FilterValue: value},
		}), nil)
		if run.Error == nil || run.Error.Code != "filterValueRequired" {
			t.Fatalf("empty list %q: expected filterValueRequired, got %#v", value, run.Error)
		}
	}
}

func TestRunPipelineArrayDedupe(t *testing.T) {
	engine, codec := newTestEngine()
	doc, err := codec.ParseLoose(`{"items":[{"id":1,"name":"first"},{"id":2,"name":"second"},{"id":1,"name":"third"},{"name":"no-id"},{"id":{"a":1,"b":2},"name":"object"},{"id":{"b":2,"a":1},"name":"same-object"}]}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
		{ID: "d", Enabled: true, Type: "arrayDedupe", ArrayPath: "$.items", ItemPath: "$.id"},
	}), nil)
	if run.Error != nil {
		t.Fatalf("unexpected error: %#v", run.Error)
	}
	want := `{"items":[{"id":1,"name":"first"},{"id":2,"name":"second"},{"name":"no-id"},{"id":{"a":1,"b":2},"name":"object"}]}`
	if got := codec.Stringify(run.Output, ""); got != want {
		t.Fatalf("unexpected deduped output: %s", got)
	}

	scalars, err := codec.ParseLoose(`[1,2,1,"1",true,true,null,null]`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	run = engine.RunPipeline(context.Background(), scalars, pipelineItems(t, []PipelineItem{
		{ID: "s", Enabled: true, Type: "arrayDedupe", ArrayPath: "$", ItemPath: "$"},
	}), nil)
	if run.Error != nil {
		t.Fatalf("unexpected error: %#v", run.Error)
	}
	if got := codec.Stringify(run.Output, ""); got != `[1,2,"1",true,null]` {
		t.Fatalf("unexpected scalar dedupe output: %s", got)
	}
}

func TestRunPipelineTemplate(t *testing.T) {
	engine, codec := newTestEngine()
	doc, _ := codec.ParseLoose(`{"name":"n","token":"t"}`)
	items := pipelineItems(t, []PipelineItem{
		{ID: "t", Enabled: true, Type: "template", Template: "{$.name}?token={$.token}"},
	})
	run := engine.RunPipeline(context.Background(), doc, items, nil)
	if run.Error != nil {
		t.Fatalf("unexpected error: %#v", run.Error)
	}
	if !run.Text || run.Output.Str() != "n?token=t" {
		t.Fatalf("unexpected template output: %#v", run.Output)
	}
}

func TestRunPipelineErrors(t *testing.T) {
	engine, codec := newTestEngine()
	doc, _ := codec.ParseLoose(`{"a":1}`)
	run := engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
		{ID: "x", Enabled: true, Type: "extract", Path: "$.missing"},
	}), nil)
	if run.Error == nil || run.Error.Code != "pathNotFound" {
		t.Fatalf("unexpected error: %#v", run.Error)
	}
	run = engine.RunPipeline(context.Background(), doc, pipelineItems(t, []PipelineItem{
		{ID: "t", Enabled: true, Type: "template", Template: "{$.a}"},
		{ID: "e", Enabled: true, Type: "extract", Path: "$.a"},
	}), nil)
	if run.Error == nil || run.Error.Code != "templateNotLast" {
		t.Fatalf("unexpected template error: %#v", run.Error)
	}
	if _, err := codec.ParseLoose(``); err == nil {
		t.Fatal("empty source should not parse")
	}
}

func TestIncrementalReuseMatchesFullRun(t *testing.T) {
	engine, codec := newTestEngine()
	doc, _ := codec.ParseLoose(`{"items":[{"k":3},{"k":1},{"k":2}]}`)
	first := pipelineItems(t, []PipelineItem{
		{ID: "a", Enabled: true, Type: "extract", Path: "$.items"},
		{ID: "b", Enabled: true, Type: "arraySort", ArrayPath: "$", ItemPath: "$.k", Direction: "asc"},
	})
	run1 := engine.RunPipeline(context.Background(), doc, first, nil)
	second := append([]PipelineItem(nil), first...)
	second[1].Direction = "desc"
	incremental := engine.RunPipeline(context.Background(), doc, second, run1)
	full := engine.RunPipeline(context.Background(), doc, second, nil)
	if codec.Stringify(incremental.Output, "") != codec.Stringify(full.Output, "") {
		t.Fatalf("incremental output %s != full %s", codec.Stringify(incremental.Output, ""), codec.Stringify(full.Output, ""))
	}
	if incremental.Stages[0].Output != run1.Stages[0].Output {
		t.Fatal("expected prefix stage to be reused")
	}
}
