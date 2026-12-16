package jsonpipeline

import (
	"strconv"
	"strings"
	"unicode"
)

// CompletionOption 是后端返回的原始补全候选，前端负责渲染与插入。
type CompletionOption struct {
	Label string `json:"label"`
	Apply string `json:"apply"`
	Type  string `json:"type"`
}

// CompletionPathSplit 保存不完整路径的拆分结果。
type CompletionPathSplit struct {
	Tokens        []PathToken
	Partial       string
	InBracket     bool
	FollowedBySep bool
}

// SplitCompletionPath 复刻前端 splitPathSegments：容忍不完整的路径输入。
func SplitCompletionPath(input string) CompletionPathSplit {
	result := CompletionPathSplit{}
	source := strings.TrimPrefix(input, "$")
	index := 0
	for index < len(source) {
		switch source[index] {
		case '.', ' ', '/':
			index++
			continue
		case '[':
			end := strings.IndexByte(source[index:], ']')
			if end < 0 {
				result.InBracket = true
				result.Partial = source[index+1:]
				return result
			}
			end += index
			inner := strings.TrimSpace(source[index+1 : end])
			switch {
			case inner == "*":
				result.Tokens = append(result.Tokens, PathToken{Type: PathTokenAll, Value: "*"})
			case isIntegerLiteral(inner):
				result.Tokens = append(result.Tokens, PathToken{Type: PathTokenIndex, Value: inner})
			case (strings.HasPrefix(inner, "'") && strings.HasSuffix(inner, "'")) ||
				(strings.HasPrefix(inner, `"`) && strings.HasSuffix(inner, `"`)):
				result.Tokens = append(result.Tokens, PathToken{Type: PathTokenKey, Value: inner[1 : len(inner)-1]})
			default:
				result.InBracket = true
				result.Partial = inner
				return result
			}
			index = end + 1
			result.FollowedBySep = index < len(source) && (source[index] == '.' || source[index] == '/')
		default:
			if !isPathKeyChar(source[index]) {
				index++
				continue
			}
			end := index
			for end < len(source) && (isPathKeyChar(source[end]) || source[end] == '-') {
				end++
			}
			if end >= len(source) {
				result.Partial = source[index:]
				return result
			}
			result.Tokens = append(result.Tokens, PathToken{Type: PathTokenKey, Value: source[index:end]})
			index = end
		}
	}
	return result
}

func normalizeCompletionText(value string) string {
	var builder strings.Builder
	for _, r := range strings.ToLower(value) {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			builder.WriteRune(r)
		}
	}
	return builder.String()
}

func fuzzyCompletionMatch(value, query string) bool {
	candidate := []rune(normalizeCompletionText(value))
	needle := []rune(normalizeCompletionText(query))
	cursor := 0
	for _, target := range needle {
		found := false
		for cursor < len(candidate) {
			if candidate[cursor] == target {
				found = true
				cursor++
				break
			}
			cursor++
		}
		if !found {
			return false
		}
	}
	return true
}

// ResolveCompletionNode 解析路径 tokens，返回用于取子节点的节点。
func ResolveCompletionNode(codec Codec, root Value, split CompletionPathSplit) Value {
	node := resolveCompletionTokens(codec, root, split.Tokens)
	if node == nil || !split.FollowedBySep || len(split.Tokens) == 0 {
		return node
	}
	last := split.Tokens[len(split.Tokens)-1]
	if last.Type != PathTokenAll || !node.IsArray() {
		return node
	}
	// `$[*].` 已经进入数组元素对象，补全应返回对象字段，不能再次带上 `[*].`。
	arr := node.Arr()
	objects := make([]Value, 0, len(arr))
	for _, item := range arr {
		if item != nil && item.IsObject() {
			objects = append(objects, item)
		}
	}
	return mergeCompletionNodes(codec, objects)
}

func resolveCompletionTokens(codec Codec, node Value, tokens []PathToken) Value {
	if node == nil {
		return nil
	}
	if len(tokens) == 0 {
		return node
	}
	token := tokens[0]
	switch token.Type {
	case PathTokenAll:
		var values []Value
		switch {
		case node.IsArray():
			values = node.Arr()
		case node.IsObject():
			obj := node.Obj()
			values = make([]Value, 0, len(obj))
			for _, member := range obj {
				values = append(values, member.Value)
			}
		default:
			return nil
		}
		if len(tokens) == 1 {
			return codec.NewArray(values)
		}
		resolved := make([]Value, 0, len(values))
		for _, value := range values {
			if next := resolveCompletionTokens(codec, value, tokens[1:]); next != nil {
				resolved = append(resolved, next)
			}
		}
		return mergeCompletionNodes(codec, resolved)
	case PathTokenIndex:
		if !node.IsArray() {
			return nil
		}
		position, err := strconv.Atoi(token.Value)
		arr := node.Arr()
		if err != nil || position < 0 || position >= len(arr) {
			return nil
		}
		return resolveCompletionTokens(codec, arr[position], tokens[1:])
	default:
		if !node.IsObject() {
			return nil
		}
		child, ok := node.Member(token.Value)
		if !ok {
			return nil
		}
		return resolveCompletionTokens(codec, child, tokens[1:])
	}
}

func mergeCompletionNodes(codec Codec, nodes []Value) Value {
	if len(nodes) == 0 {
		return nil
	}
	if len(nodes) == 1 {
		return nodes[0]
	}
	merged := make([]Member, 0)
	seen := map[string]bool{}
	for _, node := range nodes {
		if !node.IsObject() {
			return nodes[0]
		}
		for _, member := range node.Obj() {
			if !seen[member.Key] {
				seen[member.Key] = true
				merged = append(merged, member)
			}
		}
	}
	return codec.NewObject(merged)
}

// CompletionOptionsForNode 根据目标节点与路径拆分生成补全候选项。
func CompletionOptionsForNode(node Value, split CompletionPathSplit) []CompletionOption {
	if node == nil || (!node.IsObject() && !node.IsArray()) {
		return nil
	}
	filter := normalizeCompletionText(strings.TrimSpace(split.Partial))
	options := []CompletionOption{}
	if node.IsArray() {
		arr := node.Arr()
		if !split.InBracket {
			var sample Value
			for _, item := range arr {
				if item.IsObject() {
					sample = item
					break
				}
			}
			if sample == nil {
				return nil
			}
			for _, member := range sample.Obj() {
				label := "[*]." + member.Key
				options = append(options, CompletionOption{Label: label, Apply: label, Type: "property"})
			}
			return filterCompletionOptions(options, filter)
		}
		// 通配放最前：数组很长时也不会被补全上限截断。
		options = append(options, CompletionOption{Label: "[*]", Apply: "[*]", Type: "keyword"})
		for index := range arr {
			label := "[" + strconv.Itoa(index) + "]"
			options = append(options, CompletionOption{Label: label, Apply: label, Type: "keyword"})
		}
		return filterCompletionOptions(options, filter)
	}
	if split.InBracket {
		options = append(options, CompletionOption{Label: "[*]", Apply: "[*]", Type: "keyword"})
	}
	for _, member := range node.Obj() {
		if split.InBracket {
			label := "['" + member.Key + "']"
			options = append(options, CompletionOption{Label: label, Apply: label, Type: "property"})
		} else {
			options = append(options, CompletionOption{Label: member.Key, Apply: member.Key, Type: "property"})
		}
	}
	return filterCompletionOptions(options, filter)
}

func filterCompletionOptions(options []CompletionOption, filter string) []CompletionOption {
	if filter == "" {
		return options
	}
	filtered := make([]CompletionOption, 0, len(options))
	for _, option := range options {
		candidate := option.Label
		if strings.HasPrefix(candidate, "[") {
			candidate = strings.Trim(candidate, "[]'")
			candidate = strings.TrimPrefix(candidate, "*.")
		}
		if fuzzyCompletionMatch(candidate, filter) {
			filtered = append(filtered, option)
		}
	}
	return filtered
}

// PropertyCompletionOptions 用于对象键补全（path/template/arrayPath/itemPath）。
func PropertyCompletionOptions(codec Codec, root Value, prefix string) []CompletionOption {
	split := SplitCompletionPath(prefix)
	node := ResolveCompletionNode(codec, root, split)
	return CompletionOptionsForNode(node, split)
}

// ValueCompletionOptions 用于筛选值补全：去重并限量。
func ValueCompletionOptions(codec Codec, values []Value, prefix string, limit int) []CompletionOption {
	if limit <= 0 {
		limit = 100
	}
	seen := make(map[string]bool, len(values))
	options := make([]CompletionOption, 0, len(values))
	typed := strings.ToLower(prefix)
	for _, value := range values {
		if value == nil || !value.IsScalar() {
			continue
		}
		label := codec.Stringify(value, "")
		if seen[label] {
			continue
		}
		seen[label] = true
		if typed != "" && !fuzzyCompletionMatch(label, typed) {
			continue
		}
		options = append(options, CompletionOption{Label: label, Apply: label, Type: "value"})
		if len(options) >= limit {
			break
		}
	}
	return options
}
