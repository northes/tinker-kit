package jsonpipeline

import (
	"context"
	"strings"
)

// Stage 记录单个步骤的输入快照与输出。所有 Value 都是不可变节点，
// 因此 stage 之间会共享未变化的子树，缓存是安全且可并发读取的。
type Stage struct {
	Item   PipelineItem
	Input  Value
	Output Value
	Text   bool
	Error  *PipelineError
}

// Run 是一次完整评估的不可变结果，供结果事件、分页和补全复用。
type Run struct {
	Doc    Value
	Items  []PipelineItem
	Stages []Stage
	Output Value
	Text   bool
	Error  *PipelineError
}

// Stage 返回指定索引的步骤快照。
func (run *Run) Stage(index int) *Stage {
	if run == nil || index < 0 || index >= len(run.Stages) {
		return nil
	}
	return &run.Stages[index]
}

// RunPipeline 执行流水线，并尽量复用 previous 中未受影响的前缀 stage。
func (e *Engine) RunPipeline(ctx context.Context, doc Value, items []PipelineItem, previous *Run) *Run {
	run := &Run{Doc: doc, Items: items}
	prefix := 0
	if previous != nil && previous.Doc == doc && previous.Error == nil {
		limit := len(previous.Items)
		if len(items) < limit {
			limit = len(items)
		}
		for prefix < limit && prefix < len(previous.Stages) {
			if !SamePipelineExecution(previous.Items[prefix], items[prefix]) {
				break
			}
			if previous.Stages[prefix].Error != nil {
				break
			}
			prefix++
		}
	}
	run.Stages = append(run.Stages, previous.stagesPrefix(prefix)...)

	var value Value
	text := false
	if prefix > 0 {
		last := previous.Stages[prefix-1]
		value = last.Output
		text = last.Text
	} else {
		value = doc
	}
	if value == nil {
		// 前缀失效但缺少输出，退回全量执行。
		prefix = 0
		run.Stages = run.Stages[:0]
		value = doc
		text = false
	}

	for index := prefix; index < len(items); index++ {
		if ctx != nil && ctx.Err() != nil {
			run.Error = &PipelineError{Code: "cancelled"}
			return run
		}
		item := items[index]
		stage := Stage{Item: item, Input: value}
		if item.Type == TypeTemplate && item.Enabled && hasEnabledAfter(items, index) {
			stage.Error = pipelineError("templateNotLast", index)
			run.Stages = append(run.Stages, stage)
			run.Error = stage.Error
			return run
		}
		if !item.Enabled {
			stage.Output = value
			stage.Text = text
			run.Stages = append(run.Stages, stage)
			continue
		}
		result, isText, failure := e.ExecutePipelineItem(value, item, index)
		if failure != nil {
			stage.Error = failure
			run.Stages = append(run.Stages, stage)
			run.Error = failure
			return run
		}
		stage.Output = result
		stage.Text = isText
		run.Stages = append(run.Stages, stage)
		value = result
		text = isText
	}
	run.Output = value
	run.Text = text
	return run
}

func (run *Run) stagesPrefix(prefix int) []Stage {
	if run == nil || prefix <= 0 {
		return nil
	}
	if prefix > len(run.Stages) {
		prefix = len(run.Stages)
	}
	return run.Stages[:prefix]
}

func hasEnabledAfter(items []PipelineItem, index int) bool {
	for next := index + 1; next < len(items); next++ {
		if items[next].Enabled {
			return true
		}
	}
	return false
}

// CompletionRoot 返回该步骤用于路径补全的输入节点。
func (stage *Stage) CompletionRoot() Value { return stage.Input }

// CompletionItemRoot 返回数组排序/筛选/去重的数组项代表节点。
func (stage *Stage) CompletionItemRoot(codec Codec) Value {
	if stage.Item.Type != TypeArraySort && stage.Item.Type != TypeFilter && stage.Item.Type != TypeArrayDedupe {
		return stage.Input
	}
	tokens, err := ParsePath(stage.Item.ArrayPath)
	if err != nil {
		return nil
	}
	target, err := ReadTokens(codec, stage.Input, tokens, 0)
	if err != nil || !target.IsArray() {
		return nil
	}
	var firstNonNull Value
	for _, entry := range target.Arr() {
		if entry.Kind() == KindNull {
			continue
		}
		if firstNonNull == nil {
			firstNonNull = entry
		}
		if entry.IsObject() || entry.IsArray() {
			return entry
		}
	}
	return firstNonNull
}

// CompletionTrimValues 返回数组修剪的补全候选：按 key 时汇总数组项对象的键，
// 按 value 时汇总数组项对象内的标量值。
func (stage *Stage) CompletionTrimValues(codec Codec, prefix string, limit int) ([]CompletionOption, bool) {
	if stage.Item.Type != TypeArrayTrim {
		return nil, false
	}
	tokens, err := ParsePath(stage.Item.ArrayPath)
	if err != nil {
		return nil, true
	}
	target, err := ReadTokens(codec, stage.Input, tokens, 0)
	if err != nil || !target.IsArray() {
		return nil, true
	}
	if strings.TrimSpace(stage.Item.MatchMode) == "value" {
		values := make([]Value, 0)
		for _, entry := range target.Arr() {
			if !entry.IsObject() {
				continue
			}
			for _, member := range entry.Obj() {
				if member.Value.IsScalar() {
					values = append(values, member.Value)
				}
			}
		}
		return ValueCompletionOptions(codec, values, prefix, limit), true
	}
	seen := make(map[string]bool)
	options := make([]CompletionOption, 0)
	for _, entry := range target.Arr() {
		if !entry.IsObject() {
			continue
		}
		for _, member := range entry.Obj() {
			if seen[member.Key] {
				continue
			}
			seen[member.Key] = true
			options = append(options, CompletionOption{Label: member.Key, Apply: member.Key, Type: "property"})
		}
	}
	options = filterCompletionOptions(options, normalizeCompletionText(strings.TrimSpace(prefix)))
	if len(options) > limit {
		options = options[:limit]
	}
	return options, true
}

// CompletionFilterValues 返回筛选值补全的标量候选（未去重）。
func (stage *Stage) CompletionFilterValues(codec Codec) []Value {
	if stage.Item.Type != TypeFilter {
		return nil
	}
	tokens, err := ParsePath(stage.Item.ArrayPath)
	if err != nil {
		return nil
	}
	target, err := ReadTokens(codec, stage.Input, tokens, 0)
	if err != nil || !target.IsArray() {
		return nil
	}
	itemTokens := []PathToken{}
	if trimmed := strings.TrimSpace(stage.Item.ItemPath); trimmed != "" {
		itemTokens, err = ParsePath(stage.Item.ItemPath)
		if err != nil {
			return nil
		}
	}
	values := make([]Value, 0, len(target.Arr()))
	for _, entry := range target.Arr() {
		matched, ok := ReadOptionalTokens(codec, entry, itemTokens)
		if !ok || !matched.IsScalar() {
			continue
		}
		values = append(values, matched)
	}
	return values
}
