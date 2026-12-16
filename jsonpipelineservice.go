package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"tinkerkit/internal/jsonpipeline"
)

const (
	jsonPipelineProtocolVersion = 1
	jsonPipelinePreviewBytes    = 256 * 1024
	jsonPipelineMaxResults      = 8
	jsonPipelineMaxSessions     = 24
	jsonPipelineSessionTTL      = 30 * time.Minute
	jsonPipelineMaxTextBytes    = 64 * 1024 * 1024
	jsonPipelineTablePageLimit  = 200
	jsonPipelineCompletionLimit = 100
)

// 以下类型别名保持 Wails 导出签名与 frontend/bindings 完全一致。
type PipelineItem = jsonpipeline.PipelineItem
type PipelineError = jsonpipeline.PipelineError
type CompletionOption = jsonpipeline.CompletionOption

// jsonWriteSink 供 jsonvalue.go 复用子包的流式写入接口。
type jsonWriteSink = jsonpipeline.WriteSink

// PipelinePair 是文档版本与流水线版本的组合，结果必须精确匹配它。
type PipelinePair struct {
	DocID      uint64 `json:"docID"`
	PipelineID uint64 `json:"pipelineID"`
}

type PipelineSessionInfo struct {
	SessionID       string `json:"sessionID"`
	ProtocolVersion int    `json:"protocolVersion"`
	DocID           uint64 `json:"docID"`
	PipelineID      uint64 `json:"pipelineID"`
}

type UpdatePipelineStateRequest struct {
	SessionID      string         `json:"sessionID"`
	MutationID     uint64         `json:"mutationID"`
	BaseDocID      uint64         `json:"baseDocID"`
	BasePipelineID uint64         `json:"basePipelineID"`
	Source         *string        `json:"source"`
	Pipeline       []PipelineItem `json:"pipeline"`
}

type UpdatePipelineStateResult struct {
	SessionID       string `json:"sessionID"`
	MutationID      uint64 `json:"mutationID"`
	Accepted        bool   `json:"accepted"`
	Conflict        bool   `json:"conflict"`
	MissingSession  bool   `json:"missingSession"`
	DocID           uint64 `json:"docID"`
	PipelineID      uint64 `json:"pipelineID"`
	SourceChanged   bool   `json:"sourceChanged"`
	PipelineChanged bool   `json:"pipelineChanged"`
	Error           string `json:"error,omitempty"`
}

type PipelineResultPayload struct {
	SessionID       string         `json:"sessionID"`
	MutationID      uint64         `json:"mutationID"`
	ResultID        string         `json:"resultID"`
	DocID           uint64         `json:"docID"`
	PipelineID      uint64         `json:"pipelineID"`
	Status          string         `json:"status"`
	Error           *PipelineError `json:"error,omitempty"`
	Format          string         `json:"format"`
	PreviewText     string         `json:"previewText"`
	PreviewComplete bool           `json:"previewComplete"`
	TotalBytes      int            `json:"totalBytes"`
	TotalLines      int            `json:"totalLines"`
}

type ReadPipelineResultPageRequest struct {
	ResultID string `json:"resultID"`
	Offset   int    `json:"offset"`
	Limit    int    `json:"limit"`
}

type PipelineResultPage struct {
	Text       string `json:"text"`
	NextOffset int    `json:"nextOffset"`
	Complete   bool   `json:"complete"`
	Expired    bool   `json:"expired"`
}

type QueryPipelineCompletionRequest struct {
	SessionID  string `json:"sessionID"`
	DocID      uint64 `json:"docID"`
	PipelineID uint64 `json:"pipelineID"`
	ItemID     string `json:"itemID"`
	Field      string `json:"field"`
	Prefix     string `json:"prefix"`
	Limit      int    `json:"limit"`
}

type PipelineCompletionResponse struct {
	Stale bool               `json:"stale"`
	Items []CompletionOption `json:"items"`
}

type ReadPipelineTableRequest struct {
	ResultID string `json:"resultID"`
	Offset   int    `json:"offset"`
	Limit    int    `json:"limit"`
}

type PipelineTablePage struct {
	RowsJSON   string   `json:"rowsJSON"`
	Columns    []string `json:"columns"`
	Total      int      `json:"total"`
	NextOffset int      `json:"nextOffset"`
	Complete   bool     `json:"complete"`
	Expired    bool     `json:"expired"`
	Invalid    bool     `json:"invalid"`
}

// jsonValueNode 与 jsonValueCodec 将 package main 的 *JSONValue 适配为 jsonpipeline.Value/Codec。
type jsonValueNode struct {
	v *JSONValue
}

func wrapJSONValue(v *JSONValue) jsonpipeline.Value {
	if v == nil {
		return nil
	}
	return &jsonValueNode{v: v}
}

func unwrapJSONValue(v jsonpipeline.Value) *JSONValue {
	if v == nil {
		return nil
	}
	if node, ok := v.(*jsonValueNode); ok {
		return node.v
	}
	return nil
}

func (n *jsonValueNode) Kind() jsonpipeline.Kind {
	if n == nil || n.v == nil {
		return jsonpipeline.KindNull
	}
	switch n.v.Kind {
	case JSONBool:
		return jsonpipeline.KindBool
	case JSONNumber:
		return jsonpipeline.KindNumber
	case JSONString:
		return jsonpipeline.KindString
	case JSONArray:
		return jsonpipeline.KindArray
	case JSONObject:
		return jsonpipeline.KindObject
	default:
		return jsonpipeline.KindNull
	}
}

func (n *jsonValueNode) Bool() bool   { return n.v.Bool }
func (n *jsonValueNode) Num() float64 { return n.v.Num }
func (n *jsonValueNode) Str() string  { return n.v.Str }
func (n *jsonValueNode) IsObject() bool {
	return n != nil && n.v.IsObject()
}
func (n *jsonValueNode) IsArray() bool {
	return n != nil && n.v.IsArray()
}
func (n *jsonValueNode) IsScalar() bool {
	return n != nil && n.v.IsScalar()
}

func (n *jsonValueNode) Arr() []jsonpipeline.Value {
	arr := make([]jsonpipeline.Value, len(n.v.Arr))
	for i, item := range n.v.Arr {
		arr[i] = wrapJSONValue(item)
	}
	return arr
}

func (n *jsonValueNode) Obj() []jsonpipeline.Member {
	obj := make([]jsonpipeline.Member, len(n.v.Obj))
	for i, member := range n.v.Obj {
		obj[i] = jsonpipeline.Member{
			Key:   member.Key,
			Value: wrapJSONValue(member.Value),
		}
	}
	return obj
}

func (n *jsonValueNode) Member(key string) (jsonpipeline.Value, bool) {
	child, ok := n.v.member(key)
	if !ok {
		return nil, false
	}
	return wrapJSONValue(child), true
}

func (n *jsonValueNode) SetMember(key string, value jsonpipeline.Value) jsonpipeline.Value {
	return wrapJSONValue(n.v.setMember(key, unwrapJSONValue(value)))
}

type jsonValueCodec struct{}

func (jsonValueCodec) ParseLoose(source string) (jsonpipeline.Value, error) {
	v, err := ParseJSONLoose(source)
	if err != nil {
		return nil, err
	}
	return wrapJSONValue(v), nil
}

func (jsonValueCodec) Stringify(value jsonpipeline.Value, indent string) string {
	return StringifyJSON(unwrapJSONValue(value), indent)
}

func (jsonValueCodec) WriteJSON(sink jsonpipeline.WriteSink, value jsonpipeline.Value, indent string, depth int) {
	writeJSONValue(sink, unwrapJSONValue(value), indent, depth)
}

func (jsonValueCodec) NewArray(items []jsonpipeline.Value) jsonpipeline.Value {
	raw := make([]*JSONValue, len(items))
	for i, item := range items {
		raw[i] = unwrapJSONValue(item)
	}
	return wrapJSONValue(newJSONArray(raw))
}

func (jsonValueCodec) NewObject(members []jsonpipeline.Member) jsonpipeline.Value {
	raw := make([]JSONMember, len(members))
	for i, member := range members {
		raw[i] = JSONMember{
			Key:   member.Key,
			Value: unwrapJSONValue(member.Value),
		}
	}
	return wrapJSONValue(newJSONObject(raw))
}

func (jsonValueCodec) NewString(value string) jsonpipeline.Value {
	return wrapJSONValue(newJSONString(value))
}

var defaultPipelineCodec = jsonValueCodec{}

type pipelineResult struct {
	id        string
	sessionID string
	pair      PipelinePair
	run       *jsonpipeline.Run
	textMu    sync.Mutex
	text      string
	textReady bool
	textSize  int
	textErr   string
}

type pipelineSession struct {
	mu           sync.Mutex
	id           string
	docID        uint64
	pipelineID   uint64
	source       string
	doc          jsonpipeline.Value
	docError     *PipelineError
	items        []PipelineItem
	run          *jsonpipeline.Run
	cancel       context.CancelFunc
	results      map[string]*pipelineResult
	resultOrder  []string
	resultSeq    uint64
	lastMutation uint64
	lastSeen     time.Time
}

type JSONPipelineService struct {
	mu       sync.Mutex
	sessions map[string]*pipelineSession
	engine   *jsonpipeline.Engine
	ctx      context.Context
	cancel   context.CancelFunc
	emit     func(string, any)
	sequence atomic.Uint64
}

func NewJSONPipelineService() *JSONPipelineService {
	ctx, cancel := context.WithCancel(context.Background())
	return &JSONPipelineService{
		sessions: map[string]*pipelineSession{},
		engine:   jsonpipeline.NewEngine(defaultPipelineCodec),
		ctx:      ctx,
		cancel:   cancel,
	}
}

func (s *JSONPipelineService) ServiceName() string                    { return "JSONPipelineService" }
func (s *JSONPipelineService) setEventEmitter(emit func(string, any)) { s.emit = emit }
func (s *JSONPipelineService) shutdown() {
	if s == nil {
		return
	}
	if s.cancel != nil {
		s.cancel()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, session := range s.sessions {
		session.mu.Lock()
		if session.cancel != nil {
			session.cancel()
			session.cancel = nil
		}
		session.mu.Unlock()
	}
	s.sessions = map[string]*pipelineSession{}
}

// OpenPipelineSession 为一次流水线编辑会话分配随机不可复用的 ID。
func (s *JSONPipelineService) OpenPipelineSession() PipelineSessionInfo {
	id := fmt.Sprintf("jsonpipe-%d-%d", time.Now().UnixNano(), s.sequence.Add(1))
	session := &pipelineSession{
		id:       id,
		results:  map[string]*pipelineResult{},
		lastSeen: time.Now(),
	}
	s.mu.Lock()
	s.sessions[id] = session
	s.evictSessionsLocked()
	s.mu.Unlock()
	return PipelineSessionInfo{SessionID: id, ProtocolVersion: jsonPipelineProtocolVersion}
}

func (s *JSONPipelineService) ClosePipelineSession(sessionID string) {
	s.mu.Lock()
	session := s.sessions[sessionID]
	delete(s.sessions, sessionID)
	s.mu.Unlock()
	if session == nil {
		return
	}
	session.mu.Lock()
	if session.cancel != nil {
		session.cancel()
		session.cancel = nil
	}
	session.mu.Unlock()
}

func (s *JSONPipelineService) session(sessionID string) *pipelineSession {
	s.mu.Lock()
	defer s.mu.Unlock()
	session := s.sessions[sessionID]
	if session != nil {
		session.lastSeen = time.Now()
	}
	return session
}

func (s *JSONPipelineService) evictSessionsLocked() {
	if len(s.sessions) <= jsonPipelineMaxSessions {
		return
	}
	oldestID := ""
	var oldest time.Time
	for id, session := range s.sessions {
		if oldestID == "" || session.lastSeen.Before(oldest) {
			oldestID = id
			oldest = session.lastSeen
		}
	}
	if oldestID != "" {
		delete(s.sessions, oldestID)
	}
}

// UpdatePipelineState 是唯一的状态入口：source 变化才递增 docID，流水线变化才
// 递增 pipelineID，两者在同一个锁内原子提交。
func (s *JSONPipelineService) UpdatePipelineState(req UpdatePipelineStateRequest) UpdatePipelineStateResult {
	result := UpdatePipelineStateResult{
		SessionID:  req.SessionID,
		MutationID: req.MutationID,
	}
	session := s.session(req.SessionID)
	if session == nil {
		result.MissingSession = true
		result.Error = "sessionNotFound"
		return result
	}
	session.mu.Lock()
	if req.BaseDocID != session.docID || req.BasePipelineID != session.pipelineID {
		result.Conflict = true
		result.DocID = session.docID
		result.PipelineID = session.pipelineID
		session.mu.Unlock()
		return result
	}
	normalized := jsonpipeline.NormalizePipelineItems(req.Pipeline)
	sourceChanged := req.Source != nil && *req.Source != session.source
	pipelineChanged := req.Pipeline != nil && !jsonpipeline.SamePipelineList(session.items, normalized)
	if !sourceChanged && !pipelineChanged && session.run != nil {
		result.Accepted = true
		result.DocID = session.docID
		result.PipelineID = session.pipelineID
		session.mu.Unlock()
		return result
	}
	if sourceChanged {
		session.source = *req.Source
		session.docID++
		session.doc, session.docError = parsePipelineDocument(session.source)
	}
	if pipelineChanged {
		session.items = normalized
		session.pipelineID++
	}
	if session.cancel != nil {
		session.cancel()
		session.cancel = nil
	}
	ctx, cancel := context.WithCancel(s.ctx)
	session.cancel = cancel
	session.lastMutation = req.MutationID
	pair := PipelinePair{DocID: session.docID, PipelineID: session.pipelineID}
	doc := session.doc
	docError := session.docError
	items := append([]PipelineItem(nil), session.items...)
	previous := session.run
	empty := strings.TrimSpace(session.source) == ""
	session.mu.Unlock()

	go s.compute(req.SessionID, req.MutationID, pair, ctx, doc, docError, items, previous, empty)

	result.Accepted = true
	result.SourceChanged = sourceChanged
	result.PipelineChanged = pipelineChanged
	result.DocID = pair.DocID
	result.PipelineID = pair.PipelineID
	return result
}

func (s *JSONPipelineService) compute(sessionID string, mutationID uint64, pair PipelinePair, ctx context.Context, doc jsonpipeline.Value, docError *PipelineError, items []PipelineItem, previous *jsonpipeline.Run, empty bool) {
	var run *jsonpipeline.Run
	switch {
	case empty:
		run = &jsonpipeline.Run{Items: items}
	case docError != nil:
		run = &jsonpipeline.Run{Items: items, Error: docError}
	default:
		run = s.engine.RunPipeline(ctx, doc, items, previous)
	}
	if run != nil && run.Error != nil && run.Error.Code == "cancelled" {
		return
	}
	session := s.session(sessionID)
	if session == nil {
		return
	}
	session.mu.Lock()
	if session.docID != pair.DocID || session.pipelineID != pair.PipelineID {
		session.mu.Unlock()
		return
	}
	session.run = run
	if session.cancel != nil {
		session.cancel = nil
	}
	payload, result := sessionResultPayloadLocked(session, run, pair, mutationID)
	session.mu.Unlock()
	if s.emit != nil {
		s.emit("json-pipeline:result", payload)
	}
	_ = result
}

// sessionResultPayloadLocked 生成事件负载并注册结果句柄，调用方需持有 session 锁。
func sessionResultPayloadLocked(session *pipelineSession, run *jsonpipeline.Run, pair PipelinePair, mutationID uint64) (PipelineResultPayload, *pipelineResult) {
	payload := PipelineResultPayload{
		SessionID:  session.id,
		MutationID: mutationID,
		DocID:      pair.DocID,
		PipelineID: pair.PipelineID,
		Status:     "ok",
		Format:     "json",
	}
	if run != nil && run.Error != nil {
		payload.Status = "error"
		payload.Error = run.Error
	}
	resultID := fmt.Sprintf("%s:%d:%d:%d", session.id, pair.DocID, pair.PipelineID, session.resultSeq)
	session.resultSeq++
	result := &pipelineResult{id: resultID, sessionID: session.id, pair: pair, run: run}
	if run != nil && run.Error == nil {
		if run.Output == nil {
			// 空输入没有可序列化的结果，预览为空而不是 "null"。
			payload.PreviewComplete = true
		} else if run.Text {
			payload.Format = "text"
			full := run.Output.Str()
			preview, truncated := jsonpipeline.TruncateUTF8Bytes(full, jsonPipelinePreviewBytes)
			payload.PreviewText = preview
			payload.PreviewComplete = !truncated
			payload.TotalBytes = len(full)
			payload.TotalLines = jsonpipeline.CountLines(full)
		} else {
			preview, truncated := jsonpipeline.BoundedJSONPreview(defaultPipelineCodec, run.Output, "  ", jsonPipelinePreviewBytes)
			bytes, lines := jsonpipeline.MeasureJSON(defaultPipelineCodec, run.Output, "  ")
			payload.PreviewText = preview
			payload.PreviewComplete = !truncated
			payload.TotalBytes = bytes
			payload.TotalLines = lines
		}
	}
	payload.ResultID = resultID
	session.results[resultID] = result
	session.resultOrder = append(session.resultOrder, resultID)
	for len(session.resultOrder) > jsonPipelineMaxResults {
		oldest := session.resultOrder[0]
		session.resultOrder = session.resultOrder[1:]
		delete(session.results, oldest)
	}
	return payload, result
}

func (s *JSONPipelineService) findResult(resultID string) *pipelineResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, session := range s.sessions {
		session.mu.Lock()
		result := session.results[resultID]
		session.mu.Unlock()
		if result != nil {
			return result
		}
	}
	return nil
}

// GetPipelineResultText 显式读取完整结果文本，用于复制、导出与历史记录。
func (s *JSONPipelineService) GetPipelineResultText(resultID string) (string, error) {
	result := s.findResult(resultID)
	if result == nil {
		return "", userError("errors.json.resultExpired")
	}
	return result.fullText()
}

func (result *pipelineResult) fullText() (string, error) {
	result.textMu.Lock()
	defer result.textMu.Unlock()
	if result.textReady {
		if result.textErr != "" {
			return "", userError(result.textErr)
		}
		return result.text, nil
	}
	run := result.run
	if run == nil || run.Error != nil {
		result.textReady = true
		result.textErr = "errors.json.resultUnavailable"
		return "", userError("errors.json.resultUnavailable")
	}
	var text string
	if run.Output == nil {
		text = ""
	} else if run.Text {
		text = run.Output.Str()
	} else {
		text = defaultPipelineCodec.Stringify(run.Output, "  ")
	}
	if len(text) > jsonPipelineMaxTextBytes {
		result.textReady = true
		result.textErr = "errors.json.resultTooLarge"
		return "", userError("errors.json.resultTooLarge")
	}
	result.text = text
	result.textSize = len(text)
	result.textReady = true
	return text, nil
}

// ReadPipelineResultPage 按 UTF-8 安全边界分页返回结果文本。
func (s *JSONPipelineService) ReadPipelineResultPage(req ReadPipelineResultPageRequest) PipelineResultPage {
	result := s.findResult(req.ResultID)
	if result == nil {
		return PipelineResultPage{Expired: true, Complete: true}
	}
	text, err := result.fullText()
	if err != nil {
		return PipelineResultPage{Expired: true, Complete: true}
	}
	limit := req.Limit
	if limit <= 0 || limit > 1<<20 {
		limit = 64 * 1024
	}
	offset := req.Offset
	if offset < 0 {
		offset = 0
	}
	if offset >= len(text) {
		return PipelineResultPage{Text: "", NextOffset: len(text), Complete: true}
	}
	end := offset + limit
	if end > len(text) {
		end = len(text)
	}
	for end < len(text) && end > offset && (text[end]&0xC0) == 0x80 {
		end--
	}
	return PipelineResultPage{
		Text:       text[offset:end],
		NextOffset: end,
		Complete:   end >= len(text),
	}
}

// ReadPipelineTablePage 返回结构化表格分页，避免前端解析完整输出字符串。
func (s *JSONPipelineService) ReadPipelineTablePage(req ReadPipelineTableRequest) PipelineTablePage {
	result := s.findResult(req.ResultID)
	if result == nil {
		return PipelineTablePage{Expired: true, Complete: true}
	}
	run := result.run
	if run == nil || run.Error != nil || run.Text || run.Output == nil || !run.Output.IsArray() {
		return PipelineTablePage{Invalid: true, Complete: true}
	}
	output := unwrapJSONValue(run.Output)
	if output == nil || !output.IsArray() {
		return PipelineTablePage{Invalid: true, Complete: true}
	}
	rows := output.Arr
	total := len(rows)
	offset := req.Offset
	if offset < 0 {
		offset = 0
	}
	if offset > total {
		offset = total
	}
	limit := req.Limit
	if limit <= 0 || limit > jsonPipelineTablePageLimit {
		limit = jsonPipelineTablePageLimit
	}
	end := offset + limit
	if end > total {
		end = total
	}
	columns := []string{}
	seen := map[string]bool{}
	for _, row := range rows {
		if row.IsObject() {
			for _, member := range row.Obj {
				if !seen[member.Key] {
					seen[member.Key] = true
					columns = append(columns, member.Key)
				}
			}
		}
	}
	page := newJSONArray(rows[offset:end])
	return PipelineTablePage{
		RowsJSON:   StringifyJSON(page, ""),
		Columns:    columns,
		Total:      total,
		NextOffset: end,
		Complete:   end >= total,
	}
}

// QueryPipelineCompletion 基于缓存的 stage 输入回答补全查询，不回传完整 AST。
func (s *JSONPipelineService) QueryPipelineCompletion(req QueryPipelineCompletionRequest) PipelineCompletionResponse {
	response := PipelineCompletionResponse{Items: []CompletionOption{}}
	session := s.session(req.SessionID)
	if session == nil {
		response.Stale = true
		return response
	}
	session.mu.Lock()
	defer session.mu.Unlock()
	if session.docID != req.DocID || session.pipelineID != req.PipelineID {
		response.Stale = true
		return response
	}
	run := session.run
	if run == nil {
		return response
	}
	limit := req.Limit
	if limit <= 0 || limit > jsonPipelineCompletionLimit {
		limit = jsonPipelineCompletionLimit
	}
	var stage *jsonpipeline.Stage
	for index := range run.Stages {
		if run.Stages[index].Item.ID == req.ItemID {
			stage = &run.Stages[index]
			break
		}
	}
	// 步骤自身报错（例如筛选值未填）不应阻止其输入路径的补全，只要输入快照存在。
	if stage == nil || stage.Input == nil {
		return response
	}
	switch req.Field {
	case "filterValue":
		if options, handled := stage.CompletionTrimValues(defaultPipelineCodec, req.Prefix, limit); handled {
			response.Items = options
			break
		}
		options := jsonpipeline.ValueCompletionOptions(defaultPipelineCodec, stage.CompletionFilterValues(defaultPipelineCodec), req.Prefix, limit)
		response.Items = options
	default:
		root := stage.CompletionRoot()
		if req.Field == "itemPath" {
			root = stage.CompletionItemRoot(defaultPipelineCodec)
		}
		options := jsonpipeline.PropertyCompletionOptions(defaultPipelineCodec, root, req.Prefix)
		if len(options) > limit {
			options = options[:limit]
		}
		response.Items = options
	}
	return response
}

func parsePipelineDocument(source string) (jsonpipeline.Value, *PipelineError) {
	if strings.TrimSpace(source) == "" {
		return nil, nil
	}
	value, err := defaultPipelineCodec.ParseLoose(source)
	if err != nil {
		return nil, &PipelineError{Code: "invalidJson"}
	}
	return value, nil
}

// 以下辅助符号供同包 jsonoperations.go 复用子包路径解析与补全逻辑。
type pathToken = jsonpipeline.PathToken
type completionPathSplit = jsonpipeline.CompletionPathSplit

const (
	pathTokenKey   = jsonpipeline.PathTokenKey
	pathTokenIndex = jsonpipeline.PathTokenIndex
	pathTokenAll   = jsonpipeline.PathTokenAll
)

type pathParseError struct{ code string }

func (e *pathParseError) Error() string { return e.code }

func parsePipelinePath(path string) ([]pathToken, error) {
	tokens, err := jsonpipeline.ParsePath(path)
	if err != nil {
		var parseErr *jsonpipeline.PathParseError
		if errors.As(err, &parseErr) {
			return nil, &pathParseError{code: parseErr.Code}
		}
		return nil, err
	}
	return tokens, nil
}

func readTokens(value *JSONValue, tokens []pathToken, offset int) (*JSONValue, error) {
	res, err := jsonpipeline.ReadTokens(defaultPipelineCodec, wrapJSONValue(value), tokens, offset)
	if err != nil {
		return nil, err
	}
	return unwrapJSONValue(res), nil
}

func splitCompletionPath(input string) completionPathSplit {
	return jsonpipeline.SplitCompletionPath(input)
}

func resolveCompletionNode(root *JSONValue, split completionPathSplit) *JSONValue {
	return unwrapJSONValue(jsonpipeline.ResolveCompletionNode(defaultPipelineCodec, wrapJSONValue(root), split))
}

func completionOptionsForNode(node *JSONValue, split completionPathSplit) []CompletionOption {
	return jsonpipeline.CompletionOptionsForNode(wrapJSONValue(node), split)
}
