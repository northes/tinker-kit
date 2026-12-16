package jsonpipeline

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"
)

// PipelineItem 是流水线步骤的导出模型，字段与前端 PipelineItem 一致。
type PipelineItem struct {
	ID          string `json:"id"`
	Enabled     bool   `json:"enabled"`
	Type        string `json:"type"`
	Path        string `json:"path"`
	SortMode    string `json:"sortMode"`
	Direction   string `json:"direction"`
	ArrayPath   string `json:"arrayPath"`
	ItemPath    string `json:"itemPath"`
	Operator    string `json:"operator"`
	MatchMode   string `json:"matchMode"`
	FilterValue string `json:"filterValue"`
	Template    string `json:"template"`
}

const (
	TypeExtract     = "extract"
	TypeSort        = "sort"
	TypeArraySort   = "arraySort"
	TypeFilter      = "filter"
	TypeArrayDedupe = "arrayDedupe"
	TypeArrayTrim   = "arrayTrim"
	TypeTemplate    = "template"
)

const (
	filterOperatorGT              = "gt"
	filterOperatorGTE             = "gte"
	filterOperatorEQ              = "eq"
	filterOperatorLT              = "lt"
	filterOperatorLTE             = "lte"
	filterOperatorIncludes        = "includes"
	filterOperatorExcludes        = "excludes"
	filterOperatorNotNull         = "notNull"
	filterOperatorNotEmpty        = "notEmpty"
	filterOperatorIsNull          = "isNull"
	filterOperatorIsEmpty         = "isEmpty"
	filterOperatorStringLengthGT  = "stringLengthGt"
	filterOperatorStringLengthGTE = "stringLengthGte"
	filterOperatorStringLengthEQ  = "stringLengthEq"
	filterOperatorStringLengthLT  = "stringLengthLt"
	filterOperatorStringLengthLTE = "stringLengthLte"
)

// PipelineError 与前端 jsonTool.pipeline.errors.* 的 code 对齐。
type PipelineError struct {
	Code  string `json:"code"`
	Item  *int   `json:"item,omitempty"`
	Path  string `json:"path,omitempty"`
	Index *int   `json:"index,omitempty"`
}

func pipelineError(code string, item int) *PipelineError {
	index := item
	return &PipelineError{Code: code, Item: &index}
}

func pipelinePathError(code string, item int, path string) *PipelineError {
	index := item
	return &PipelineError{Code: code, Item: &index, Path: path}
}

// ValidPipelineType 判断步骤类型是否合法。
func ValidPipelineType(value string) bool {
	switch value {
	case TypeExtract, TypeSort, TypeArraySort, TypeFilter, TypeArrayDedupe, TypeArrayTrim, TypeTemplate:
		return true
	default:
		return false
	}
}

// NormalizePipelineItem 规范化单个流水线步骤的默认值。
func NormalizePipelineItem(item PipelineItem) PipelineItem {
	if item.Type == "" {
		item.Type = TypeExtract
	}
	if item.SortMode != "value" {
		item.SortMode = "key"
	}
	if item.Direction != "desc" {
		item.Direction = "asc"
	}
	if item.Path == "" {
		item.Path = "$"
	}
	if item.ArrayPath == "" {
		item.ArrayPath = "$"
	}
	if item.ItemPath == "" {
		item.ItemPath = "$"
	}
	item.Operator = normalizeFilterOperator(item.Operator)
	if item.MatchMode != "value" {
		item.MatchMode = "key"
	}
	return item
}

// NormalizePipelineItems 批量规范化流水线步骤。
func NormalizePipelineItems(items []PipelineItem) []PipelineItem {
	if items == nil {
		return nil
	}
	normalized := make([]PipelineItem, len(items))
	for index, item := range items {
		normalized[index] = NormalizePipelineItem(item)
	}
	return normalized
}

// SamePipelineExecution 判断两个步骤在执行语义上是否等价。
func SamePipelineExecution(a, b PipelineItem) bool {
	return a.ID == b.ID &&
		a.Enabled == b.Enabled &&
		a.Type == b.Type &&
		a.Path == b.Path &&
		a.SortMode == b.SortMode &&
		a.Direction == b.Direction &&
		a.ArrayPath == b.ArrayPath &&
		a.ItemPath == b.ItemPath &&
		a.Operator == b.Operator &&
		a.MatchMode == b.MatchMode &&
		a.FilterValue == b.FilterValue &&
		a.Template == b.Template
}

// SamePipelineList 判断两个步骤切片在执行语义上是否等价。
func SamePipelineList(a, b []PipelineItem) bool {
	if len(a) != len(b) {
		return false
	}
	for index := range a {
		if !SamePipelineExecution(a[index], b[index]) {
			return false
		}
	}
	return true
}

// 路径解析 -------------------------------------------------------------------

// PathTokenType 表示路径片段类型。
type PathTokenType uint8

const (
	PathTokenKey PathTokenType = iota
	PathTokenIndex
	PathTokenAll
)

// PathToken 表示解析后的单个路径片段。
type PathToken struct {
	Type  PathTokenType
	Value string
}

// PathParseError 表示路径语法或求值错误。
type PathParseError struct{ Code string }

func (e *PathParseError) Error() string { return e.Code }

// ParsePath 解析 JSON 路径字符串为 PathToken 切片。
func ParsePath(path string) ([]PathToken, error) {
	tokens := []PathToken{}
	source := strings.TrimSpace(path)
	source = strings.TrimPrefix(source, "$")
	index := 0
	for index < len(source) {
		switch source[index] {
		case '.', '/':
			index++
			continue
		case '[':
			end := strings.IndexByte(source[index:], ']')
			if end < 0 {
				return nil, &PathParseError{Code: "missingBracket"}
			}
			end += index
			inner := strings.TrimSpace(source[index+1 : end])
			switch {
			case inner == "*":
				tokens = append(tokens, PathToken{Type: PathTokenAll, Value: "*"})
			case isIntegerLiteral(inner):
				tokens = append(tokens, PathToken{Type: PathTokenIndex, Value: inner})
			case (strings.HasPrefix(inner, "'") && strings.HasSuffix(inner, "'")) ||
				(strings.HasPrefix(inner, `"`) && strings.HasSuffix(inner, `"`)):
				tokens = append(tokens, PathToken{Type: PathTokenKey, Value: inner[1 : len(inner)-1]})
			default:
				return nil, &PathParseError{Code: "invalidSegment"}
			}
			index = end + 1
		default:
			ch := source[index]
			if isPathKeyChar(ch) {
				end := index
				for end < len(source) && (isPathKeyChar(source[end]) || source[end] == '-') {
					end++
				}
				tokens = append(tokens, PathToken{Type: PathTokenKey, Value: source[index:end]})
				index = end
				continue
			}
			return nil, &PathParseError{Code: "invalidChar"}
		}
	}
	return tokens, nil
}

func isIntegerLiteral(value string) bool {
	if value == "" {
		return false
	}
	start := 0
	if value[0] == '-' {
		if len(value) == 1 {
			return false
		}
		start = 1
	}
	for index := start; index < len(value); index++ {
		if value[index] < '0' || value[index] > '9' {
			return false
		}
	}
	return true
}

func isPathKeyChar(ch byte) bool {
	return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '$'
}

// ReadTokens 按路径 tokens 从节点读取目标值。
func ReadTokens(codec Codec, value Value, tokens []PathToken, offset int) (Value, error) {
	if offset >= len(tokens) {
		return value, nil
	}
	token := tokens[offset]
	switch token.Type {
	case PathTokenAll:
		var children []Value
		switch {
		case value.IsArray():
			children = value.Arr()
		case value.IsObject():
			obj := value.Obj()
			children = make([]Value, 0, len(obj))
			for index := range obj {
				children = append(children, obj[index].Value)
			}
		default:
			return nil, &PathParseError{Code: "notContainer"}
		}
		result := make([]Value, 0, len(children))
		for _, child := range children {
			next, err := ReadTokens(codec, child, tokens, offset+1)
			if err != nil {
				return nil, err
			}
			result = append(result, next)
		}
		return codec.NewArray(result), nil
	case PathTokenIndex:
		if !value.IsArray() {
			return nil, &PathParseError{Code: "notArray"}
		}
		index := 0
		if _, err := fmt.Sscanf(token.Value, "%d", &index); err != nil {
			return nil, &PathParseError{Code: "invalidSegment"}
		}
		arr := value.Arr()
		if index < 0 || index >= len(arr) {
			return nil, &PathParseError{Code: "indexOutOfRange"}
		}
		return ReadTokens(codec, arr[index], tokens, offset+1)
	default:
		child, ok := value.Member(token.Value)
		if !ok {
			return nil, &PathParseError{Code: "pathNotFound"}
		}
		return ReadTokens(codec, child, tokens, offset+1)
	}
}

// ReadOptionalTokens 尝试按路径 tokens 读取节点，失败时返回 false。
func ReadOptionalTokens(codec Codec, value Value, tokens []PathToken) (Value, bool) {
	result, err := ReadTokens(codec, value, tokens, 0)
	if err != nil {
		return nil, false
	}
	return result, true
}

func (e *Engine) readPath(value Value, path string, allowWildcard bool, index int, kind string) (Value, *PipelineError) {
	if strings.TrimSpace(path) == "" {
		switch kind {
		case "arrayPath":
			return nil, pipelineError("arrayPathRequired", index)
		case "itemPath":
			return nil, pipelineError("itemPathRequired", index)
		default:
			return nil, pipelineError("pathRequired", index)
		}
	}
	tokens, err := ParsePath(path)
	if err != nil {
		return nil, pipelineError("invalidPath", index)
	}
	if !allowWildcard {
		for _, token := range tokens {
			if token.Type == PathTokenAll {
				return nil, pipelinePathError("pathMultiple", index, path)
			}
		}
	}
	result, readErr := ReadTokens(e.codec, value, tokens, 0)
	if readErr == nil {
		return result, nil
	}
	var parseErr *PathParseError
	if errors.As(readErr, &parseErr) {
		switch parseErr.Code {
		case "notContainer", "notArray":
			code := "pathNotFound"
			if kind == "arrayPath" {
				code = "arrayPathInvalid"
			} else if kind == "itemPath" {
				code = "itemPathInvalid"
			}
			return nil, pipelinePathError(code, index, path)
		case "indexOutOfRange":
			return nil, pipelinePathError("pathIndexOutOfRange", index, path)
		default:
			code := "pathNotFound"
			if kind == "arrayPath" {
				code = "arrayPathNotFound"
			} else if kind == "template" {
				code = "templatePathNotFound"
			}
			return nil, pipelinePathError(code, index, path)
		}
	}
	return nil, pipelineError("pathNotFound", index)
}

// 排序 -----------------------------------------------------------------------

func scalarRank(value Value) int {
	switch value.Kind() {
	case KindNull:
		return 0
	case KindBool:
		return 1
	case KindNumber:
		return 2
	default:
		return 3
	}
}

func compareScalars(a, b Value) int {
	rankA, rankB := scalarRank(a), scalarRank(b)
	if rankA != rankB {
		return rankA - rankB
	}
	switch a.Kind() {
	case KindBool:
		if a.Bool() == b.Bool() {
			return 0
		}
		if !a.Bool() {
			return -1
		}
		return 1
	case KindNumber:
		switch {
		case a.Num() < b.Num():
			return -1
		case a.Num() > b.Num():
			return 1
		default:
			return 0
		}
	case KindString:
		return strings.Compare(a.Str(), b.Str())
	default:
		return 0
	}
}

func stableSortValues(items []Value, key func(Value) Value, direction string) []Value {
	type entry struct {
		value Value
		index int
	}
	entries := make([]entry, len(items))
	for index, item := range items {
		entries[index] = entry{value: item, index: index}
	}
	sort.SliceStable(entries, func(i, j int) bool {
		result := compareScalars(key(entries[i].value), key(entries[j].value))
		if result == 0 {
			return entries[i].index < entries[j].index
		}
		if direction == "desc" {
			return result > 0
		}
		return result < 0
	})
	result := make([]Value, len(items))
	for index := range entries {
		result[index] = entries[index].value
	}
	return result
}

func compareKeys(a, b string) int { return strings.Compare(a, b) }

func (e *Engine) sortKeys(value Value, direction string) Value {
	if value.IsArray() {
		arr := value.Arr()
		items := make([]Value, len(arr))
		for index := range arr {
			items[index] = e.sortKeys(arr[index], direction)
		}
		return e.codec.NewArray(items)
	}
	if !value.IsObject() {
		return value
	}
	obj := value.Obj()
	keys := make([]string, len(obj))
	for index := range obj {
		keys[index] = obj[index].Key
	}
	sort.SliceStable(keys, func(i, j int) bool {
		if direction == "desc" {
			return compareKeys(keys[i], keys[j]) > 0
		}
		return compareKeys(keys[i], keys[j]) < 0
	})
	byKey := make(map[string]Value, len(obj))
	for index := range obj {
		byKey[obj[index].Key] = obj[index].Value
	}
	members := make([]Member, 0, len(keys))
	for _, key := range keys {
		members = append(members, Member{Key: key, Value: e.sortKeys(byKey[key], direction)})
	}
	return e.codec.NewObject(members)
}

func (e *Engine) sortValues(value Value, direction string) Value {
	if value.IsArray() {
		next := value.Arr()
		allScalar := true
		for _, item := range next {
			if !item.IsScalar() {
				allScalar = false
				break
			}
		}
		if allScalar {
			next = stableSortValues(next, func(item Value) Value { return item }, direction)
		}
		items := make([]Value, len(next))
		for index := range next {
			items[index] = e.sortValues(next[index], direction)
		}
		return e.codec.NewArray(items)
	}
	if !value.IsObject() {
		return value
	}
	obj := value.Obj()
	members := make([]Member, 0, len(obj))
	for index := range obj {
		members = append(members, Member{
			Key:   obj[index].Key,
			Value: e.sortValues(obj[index].Value, direction),
		})
	}
	return e.codec.NewObject(members)
}

func (e *Engine) updatePath(value Value, tokens []PathToken, offset int, update func(Value) Value) (Value, error) {
	if offset >= len(tokens) {
		return update(value), nil
	}
	token := tokens[offset]
	switch token.Type {
	case PathTokenAll:
		return nil, &PathParseError{Code: "multiple"}
	case PathTokenIndex:
		if !value.IsArray() {
			return nil, &PathParseError{Code: "notArray"}
		}
		index := 0
		if _, err := fmt.Sscanf(token.Value, "%d", &index); err != nil {
			return nil, &PathParseError{Code: "invalidSegment"}
		}
		arr := value.Arr()
		if index < 0 || index >= len(arr) {
			return nil, &PathParseError{Code: "indexOutOfRange"}
		}
		items := make([]Value, len(arr))
		copy(items, arr)
		next, err := e.updatePath(items[index], tokens, offset+1, update)
		if err != nil {
			return nil, err
		}
		items[index] = next
		return e.codec.NewArray(items), nil
	default:
		child, ok := value.Member(token.Value)
		if !ok {
			return nil, &PathParseError{Code: "pathNotFound"}
		}
		next, err := e.updatePath(child, tokens, offset+1, update)
		if err != nil {
			return nil, err
		}
		return value.SetMember(token.Value, next), nil
	}
}

func pathTokens(path string, index int, kind string) ([]PathToken, *PipelineError) {
	if strings.TrimSpace(path) == "" {
		if kind == "arrayPath" {
			return nil, pipelineError("arrayPathRequired", index)
		}
		return nil, pipelineError("itemPathRequired", index)
	}
	tokens, err := ParsePath(path)
	if err != nil {
		return nil, pipelineError("invalidPath", index)
	}
	for _, token := range tokens {
		if token.Type == PathTokenAll {
			return nil, pipelinePathError("pathMultiple", index, path)
		}
	}
	return tokens, nil
}

// 执行 -----------------------------------------------------------------------

func (e *Engine) executeArraySort(value Value, item PipelineItem, index int) (Value, *PipelineError) {
	arrayTokens, failure := pathTokens(item.ArrayPath, index, "arrayPath")
	if failure != nil {
		return nil, failure
	}
	itemTokens, failure := pathTokens(item.ItemPath, index, "itemPath")
	if failure != nil {
		return nil, failure
	}
	target, err := ReadTokens(e.codec, value, arrayTokens, 0)
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	if !target.IsArray() {
		return nil, pipelinePathError("arrayPathInvalid", index, item.ArrayPath)
	}
	type slot struct {
		value Value
		index int
		key   Value
	}
	arr := target.Arr()
	matched := make([]slot, 0, len(arr))
	for position, entry := range arr {
		if entry.Kind() == KindNull {
			continue
		}
		key, keyErr := ReadTokens(e.codec, entry, itemTokens, 0)
		if keyErr != nil || !key.IsScalar() {
			continue
		}
		matched = append(matched, slot{value: entry, index: position, key: key})
	}
	sorted := make([]slot, len(matched))
	copy(sorted, matched)
	sort.SliceStable(sorted, func(i, j int) bool {
		result := compareScalars(sorted[i].key, sorted[j].key)
		if result == 0 {
			return sorted[i].index < sorted[j].index
		}
		if item.Direction == "desc" {
			return result > 0
		}
		return result < 0
	})
	result := make([]Value, len(arr))
	copy(result, arr)
	for position := range matched {
		result[matched[position].index] = sorted[position].value
	}
	next, err := e.updatePath(value, arrayTokens, 0, func(Value) Value { return e.codec.NewArray(result) })
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	return next, nil
}

// pipelineValueKey 生成去重用的稳定标识：对象成员按名称排序，数组保持顺序，
// 因此内容相同但键顺序不同的对象会被视为重复。
func (e *Engine) pipelineValueKey(value Value) string {
	if value == nil {
		return "null"
	}
	switch value.Kind() {
	case KindObject:
		obj := value.Obj()
		members := append([]Member(nil), obj...)
		sort.SliceStable(members, func(i, j int) bool { return members[i].Key < members[j].Key })
		var builder strings.Builder
		builder.WriteByte('{')
		for index, member := range members {
			if index > 0 {
				builder.WriteByte(',')
			}
			builder.WriteString(strconv.Quote(member.Key))
			builder.WriteByte(':')
			builder.WriteString(e.pipelineValueKey(member.Value))
		}
		builder.WriteByte('}')
		return builder.String()
	case KindArray:
		arr := value.Arr()
		var builder strings.Builder
		builder.WriteByte('[')
		for index, entry := range arr {
			if index > 0 {
				builder.WriteByte(',')
			}
			builder.WriteString(e.pipelineValueKey(entry))
		}
		builder.WriteByte(']')
		return builder.String()
	default:
		return e.codec.Stringify(value, "")
	}
}

// executeArrayDedupe 按去重项路径的值保留首次出现的数组项；无法读取去重键的项
// 原样保留，避免静默丢弃数据。
func (e *Engine) executeArrayDedupe(value Value, item PipelineItem, index int) (Value, *PipelineError) {
	arrayTokens, failure := pathTokens(item.ArrayPath, index, "arrayPath")
	if failure != nil {
		return nil, failure
	}
	itemTokens, failure := pathTokens(item.ItemPath, index, "itemPath")
	if failure != nil {
		return nil, failure
	}
	target, err := ReadTokens(e.codec, value, arrayTokens, 0)
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	if !target.IsArray() {
		return nil, pipelinePathError("arrayPathInvalid", index, item.ArrayPath)
	}
	arr := target.Arr()
	seen := make(map[string]struct{}, len(arr))
	deduped := make([]Value, 0, len(arr))
	for _, entry := range arr {
		key, keyErr := ReadTokens(e.codec, entry, itemTokens, 0)
		if keyErr != nil {
			deduped = append(deduped, entry)
			continue
		}
		identity := e.pipelineValueKey(key)
		if _, exists := seen[identity]; exists {
			continue
		}
		seen[identity] = struct{}{}
		deduped = append(deduped, entry)
	}
	next, err := e.updatePath(value, arrayTokens, 0, func(Value) Value {
		return e.codec.NewArray(deduped)
	})
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	return next, nil
}

func normalizeFilterOperator(value string) string {
	switch value {
	case filterOperatorGT, filterOperatorGTE, filterOperatorEQ, filterOperatorLT, filterOperatorLTE,
		filterOperatorIncludes, filterOperatorExcludes, filterOperatorNotNull, filterOperatorNotEmpty,
		filterOperatorIsNull, filterOperatorIsEmpty,
		filterOperatorStringLengthGT, filterOperatorStringLengthGTE, filterOperatorStringLengthEQ,
		filterOperatorStringLengthLT, filterOperatorStringLengthLTE:
		return value
	default:
		return filterOperatorEQ
	}
}

func emptyJSONValue(value Value) bool {
	if value == nil {
		return true
	}
	switch value.Kind() {
	case KindNull:
		return true
	case KindString:
		return value.Str() == ""
	case KindArray:
		return len(value.Arr()) == 0
	case KindObject:
		return len(value.Obj()) == 0
	default:
		return false
	}
}

func filterComparisonMatches(comparison int, operator string) bool {
	switch operator {
	case filterOperatorGT:
		return comparison > 0
	case filterOperatorGTE:
		return comparison >= 0
	case filterOperatorLT:
		return comparison < 0
	case filterOperatorLTE:
		return comparison <= 0
	default:
		return comparison == 0
	}
}

func filterLengthBaseOperator(operator string) string {
	switch operator {
	case filterOperatorStringLengthGT:
		return filterOperatorGT
	case filterOperatorStringLengthGTE:
		return filterOperatorGTE
	case filterOperatorStringLengthLT:
		return filterOperatorLT
	case filterOperatorStringLengthLTE:
		return filterOperatorLTE
	default:
		return filterOperatorEQ
	}
}

func isFilterLengthOperator(operator string) bool {
	switch operator {
	case filterOperatorStringLengthGT, filterOperatorStringLengthGTE, filterOperatorStringLengthEQ,
		filterOperatorStringLengthLT, filterOperatorStringLengthLTE:
		return true
	default:
		return false
	}
}

func isFilterUnaryOperator(operator string) bool {
	switch operator {
	case filterOperatorNotNull, filterOperatorNotEmpty, filterOperatorIsNull, filterOperatorIsEmpty:
		return true
	default:
		return false
	}
}

func isFilterListOperator(operator string) bool {
	return operator == filterOperatorIncludes || operator == filterOperatorExcludes
}

// parseFilterList 解析英文逗号分隔的值列表。合法 JSON 标量按原类型匹配，
// 其余片段按字符串处理，便于直接输入 active,pending 这类值。
func (e *Engine) parseFilterList(raw string, index int) ([]Value, *PipelineError) {
	if strings.TrimSpace(raw) == "" {
		return nil, pipelineError("filterValueRequired", index)
	}
	parts := strings.Split(raw, ",")
	values := make([]Value, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if value, err := e.codec.ParseLoose(part); err == nil && value.IsScalar() {
			values = append(values, value)
			continue
		}
		values = append(values, e.codec.NewString(part))
	}
	if len(values) == 0 {
		return nil, pipelineError("filterValueRequired", index)
	}
	return values, nil
}

func (e *Engine) filterListText(value Value) string {
	if value.Kind() == KindString {
		return value.Str()
	}
	return e.codec.Stringify(value, "")
}

func (e *Engine) executeArrayTrim(value Value, item PipelineItem, index int) (Value, *PipelineError) {
	arrayTokens, failure := pathTokens(item.ArrayPath, index, "arrayPath")
	if failure != nil {
		return nil, failure
	}
	values, failure := e.parseFilterList(item.FilterValue, index)
	if failure != nil {
		return nil, failure
	}
	target, err := ReadTokens(e.codec, value, arrayTokens, 0)
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	if !target.IsArray() {
		return nil, pipelinePathError("arrayPathInvalid", index, item.ArrayPath)
	}
	matchMode := item.MatchMode
	if matchMode != "value" {
		matchMode = "key"
	}
	keys := make(map[string]bool, len(values))
	if matchMode == "key" {
		for _, candidate := range values {
			keys[e.filterListText(candidate)] = true
		}
	}
	arr := target.Arr()
	trimmed := make([]Value, 0, len(arr))
	for _, entry := range arr {
		if !entry.IsObject() {
			trimmed = append(trimmed, entry)
			continue
		}
		obj := entry.Obj()
		kept := make([]Member, 0, len(obj))
		for _, member := range obj {
			keep := false
			if matchMode == "value" {
				if member.Value.IsScalar() {
					for _, candidate := range values {
						if member.Value.Kind() == candidate.Kind() && compareScalars(member.Value, candidate) == 0 {
							keep = true
							break
						}
					}
				}
			} else {
				keep = keys[member.Key]
			}
			if keep {
				kept = append(kept, member)
			}
		}
		trimmed = append(trimmed, e.codec.NewObject(kept))
	}
	next, err := e.updatePath(value, arrayTokens, 0, func(Value) Value {
		return e.codec.NewArray(trimmed)
	})
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	return next, nil
}

func (e *Engine) parseFilterValue(raw string, index int) (Value, *PipelineError) {
	if strings.TrimSpace(raw) == "" {
		return nil, pipelineError("filterValueRequired", index)
	}
	value, err := e.codec.ParseLoose(raw)
	if err != nil || !value.IsScalar() {
		return nil, pipelineError("filterValueInvalid", index)
	}
	return value, nil
}

func (e *Engine) executeFilter(value Value, item PipelineItem, index int) (Value, *PipelineError) {
	arrayTokens, failure := pathTokens(item.ArrayPath, index, "arrayPath")
	if failure != nil {
		return nil, failure
	}
	target, err := ReadTokens(e.codec, value, arrayTokens, 0)
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	if !target.IsArray() {
		return nil, pipelinePathError("arrayPathInvalid", index, item.ArrayPath)
	}
	itemTokens := []PathToken{}
	if strings.TrimSpace(item.ItemPath) != "" {
		itemTokens, failure = pathTokens(item.ItemPath, index, "itemPath")
		if failure != nil {
			return nil, failure
		}
	}
	operator := normalizeFilterOperator(item.Operator)
	var expected Value
	var expectedList []Value
	if isFilterListOperator(operator) {
		expectedList, failure = e.parseFilterList(item.FilterValue, index)
		if failure != nil {
			return nil, failure
		}
	} else if !isFilterUnaryOperator(operator) {
		expected, failure = e.parseFilterValue(item.FilterValue, index)
		if failure != nil {
			return nil, failure
		}
		if isFilterLengthOperator(operator) &&
			(expected.Kind() != KindNumber || expected.Num() < 0 || expected.Num() != math.Trunc(expected.Num())) {
			return nil, pipelineError("filterLengthInvalid", index)
		}
	}
	arr := target.Arr()
	filtered := make([]Value, 0, len(arr))
	for _, entry := range arr {
		matched, ok := ReadOptionalTokens(e.codec, entry, itemTokens)
		if !ok {
			// 排除列表不应丢弃无法读取筛选键的项；它们不可能命中被排除的值。
			if operator == filterOperatorExcludes {
				filtered = append(filtered, entry)
			}
			continue
		}
		matchedOperator := false
		switch operator {
		case filterOperatorIncludes, filterOperatorExcludes:
			included := false
			if matched.IsScalar() {
				for _, candidate := range expectedList {
					if matched.Kind() == candidate.Kind() && compareScalars(matched, candidate) == 0 {
						included = true
						break
					}
				}
			}
			if operator == filterOperatorIncludes {
				matchedOperator = included
			} else {
				matchedOperator = !included
			}
		case filterOperatorNotNull:
			matchedOperator = matched.Kind() != KindNull
		case filterOperatorNotEmpty:
			matchedOperator = !emptyJSONValue(matched)
		case filterOperatorIsNull:
			matchedOperator = matched.Kind() == KindNull
		case filterOperatorIsEmpty:
			matchedOperator = emptyJSONValue(matched)
		default:
			if isFilterLengthOperator(operator) {
				if matched.Kind() != KindString {
					continue
				}
				length := float64(utf8.RuneCountInString(matched.Str()))
				comparison := 0
				switch {
				case length < expected.Num():
					comparison = -1
				case length > expected.Num():
					comparison = 1
				}
				matchedOperator = filterComparisonMatches(comparison, filterLengthBaseOperator(operator))
			} else {
				if !matched.IsScalar() || matched.Kind() != expected.Kind() {
					continue
				}
				matchedOperator = filterComparisonMatches(compareScalars(matched, expected), operator)
			}
		}
		if matchedOperator {
			filtered = append(filtered, entry)
		}
	}
	next, err := e.updatePath(value, arrayTokens, 0, func(Value) Value { return e.codec.NewArray(filtered) })
	if err != nil {
		return nil, pipelinePathError("arrayPathNotFound", index, item.ArrayPath)
	}
	return next, nil
}

var templatePathPattern = regexp.MustCompile(`\{(\$[^{}]*)\}`)

func (e *Engine) executeTemplate(value Value, template string, index int) (Value, *PipelineError) {
	if strings.TrimSpace(template) == "" {
		return nil, pipelineError("templateRequired", index)
	}
	if !value.IsObject() {
		return nil, pipelineError("templateRequiresObject", index)
	}
	var failure *PipelineError
	rendered := templatePathPattern.ReplaceAllStringFunc(template, func(match string) string {
		if failure != nil {
			return match
		}
		path := match[1 : len(match)-1]
		matched, err := e.readPath(value, path, true, index, "template")
		if err != nil {
			failure = err
			return match
		}
		if matched.IsArray() {
			failure = pipelinePathError("templateArrayValue", index, path)
			return match
		}
		if matched.Kind() == KindString {
			return matched.Str()
		}
		return e.codec.Stringify(matched, "")
	})
	if failure != nil {
		return nil, failure
	}
	return e.codec.NewString(rendered), nil
}

// ExecutePipelineItem 执行单个流水线步骤。
func (e *Engine) ExecutePipelineItem(value Value, item PipelineItem, index int) (Value, bool, *PipelineError) {
	switch item.Type {
	case TypeExtract:
		result, failure := e.readPath(value, item.Path, true, index, "path")
		return result, false, failure
	case TypeSort:
		if !value.IsArray() && !value.IsObject() {
			return nil, false, pipelineError("sortRequiresContainer", index)
		}
		if item.SortMode == "value" {
			return e.sortValues(value, item.Direction), false, nil
		}
		return e.sortKeys(value, item.Direction), false, nil
	case TypeArraySort:
		result, failure := e.executeArraySort(value, item, index)
		return result, false, failure
	case TypeFilter:
		result, failure := e.executeFilter(value, item, index)
		return result, false, failure
	case TypeArrayDedupe:
		result, failure := e.executeArrayDedupe(value, item, index)
		return result, false, failure
	case TypeArrayTrim:
		result, failure := e.executeArrayTrim(value, item, index)
		return result, false, failure
	default:
		result, failure := e.executeTemplate(value, item.Template, index)
		return result, true, failure
	}
}

// ValidateTemplatePlacement 校验模板步骤是否位于流水线末尾。
func ValidateTemplatePlacement(items []PipelineItem) *PipelineError {
	for index := range items {
		if items[index].Type != TypeTemplate || !items[index].Enabled {
			continue
		}
		for next := index + 1; next < len(items); next++ {
			if items[next].Enabled {
				return pipelineError("templateNotLast", index)
			}
		}
	}
	return nil
}
