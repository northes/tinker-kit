package networktest

import (
	"encoding/json"
	"errors"
)

// 网络测试工具的后端文案约定（与根目录 localizederror.go 一致）：我们自己写的提示与结论只返回
// 多语言 key 与插值参数，由前端 i18next 按当前语言渲染；detail 保留不翻译的外部文本
// （系统与库错误、协议原文）。
//
// 边界：协议数据原样返回，不套 key——状态行、头部、SDP、hex、体内容等属于数据；只有我们
// 自己组织的句子（结论、提示、说明、请求/响应的文字描述）使用 key。

// ErrorFormatter 允许调用方注入本地化错误构造函数，未注入时回退到内置的 JSON 格式化实现。
type ErrorFormatter struct {
	UserError            func(key string) error
	UserErrorParams      func(key string, params map[string]any) error
	UserErrorCause       func(key string, cause error) error
	UserErrorParamsCause func(key string, params map[string]any, cause error) error
}

type localizedErrorPayload struct {
	Key    string         `json:"key"`
	Params map[string]any `json:"params,omitempty"`
	Detail string         `json:"detail,omitempty"`

	cause error
}

func (e *localizedErrorPayload) Error() string {
	data, err := json.Marshal(e)
	if err != nil {
		return e.Key
	}
	return string(data)
}

func (e *localizedErrorPayload) Unwrap() error { return e.cause }

func defaultUserError(key string) error {
	return &localizedErrorPayload{Key: key}
}

func defaultUserErrorParams(key string, params map[string]any) error {
	return &localizedErrorPayload{Key: key, Params: params}
}

func defaultUserErrorCause(key string, cause error) error {
	payload := &localizedErrorPayload{Key: key, cause: cause}
	if cause != nil {
		payload.Detail = cause.Error()
	}
	return payload
}

func defaultUserErrorParamsCause(key string, params map[string]any, cause error) error {
	payload := &localizedErrorPayload{Key: key, Params: params, cause: cause}
	if cause != nil {
		payload.Detail = cause.Error()
	}
	return payload
}

func (s *Service) formatError(key string) error {
	if s != nil && s.deps.Errors.UserError != nil {
		return s.deps.Errors.UserError(key)
	}
	return defaultUserError(key)
}

func (s *Service) formatErrorParams(key string, params map[string]any) error {
	if s != nil && s.deps.Errors.UserErrorParams != nil {
		return s.deps.Errors.UserErrorParams(key, params)
	}
	return defaultUserErrorParams(key, params)
}

func (s *Service) formatErrorCause(key string, cause error) error {
	if s != nil && s.deps.Errors.UserErrorCause != nil {
		return s.deps.Errors.UserErrorCause(key, cause)
	}
	return defaultUserErrorCause(key, cause)
}

func (s *Service) formatErrorParamsCause(key string, params map[string]any, cause error) error {
	if s != nil && s.deps.Errors.UserErrorParamsCause != nil {
		return s.deps.Errors.UserErrorParamsCause(key, params, cause)
	}
	return defaultUserErrorParamsCause(key, params, cause)
}

// networkTestText 生成前端可渲染的多语言文案字符串（用于阶段的响应说明等非错误字段）。
func networkTestText(key string, params map[string]any) string {
	data, err := json.Marshal(localizedErrorPayload{Key: key, Params: params})
	if err != nil {
		return key
	}
	return string(data)
}

// networkTestError 返回只带 key 的用户可见错误。
func networkTestError(key string) error {
	return defaultUserError(key)
}

// networkTestErrorf 返回带插值参数的用户可见错误：key 之后按 "name", value 成对给出参数。
func networkTestErrorf(key string, pairs ...any) error {
	params := make(map[string]any, len(pairs)/2)
	for index := 0; index+1 < len(pairs); index += 2 {
		name, ok := pairs[index].(string)
		if !ok {
			continue
		}
		params[name] = pairs[index+1]
	}
	return defaultUserErrorParams(key, params)
}

// networkTestErrorCause 返回带外部原始文本的用户可见错误；原始文本不翻译，作为 detail 展示。
func networkTestErrorCause(key string, cause error) error {
	return defaultUserErrorCause(key, cause)
}

// networkTestErrorParamsCause 返回同时带插值参数与外部原始文本的用户可见错误。
func networkTestErrorParamsCause(key string, params map[string]any, cause error) error {
	return defaultUserErrorParamsCause(key, params, cause)
}

// localizedErrorKey 返回错误链中用户可见错误的 key，非用户可见错误返回空串。
func localizedErrorKey(err error) string {
	var target *localizedErrorPayload
	if errors.As(err, &target) && target != nil {
		return target.Key
	}
	for current := err; current != nil; current = errors.Unwrap(current) {
		var payload struct {
			Key string `json:"key"`
		}
		if json.Unmarshal([]byte(current.Error()), &payload) == nil && payload.Key != "" {
			return payload.Key
		}
	}
	return ""
}
