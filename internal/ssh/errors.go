package ssh

import (
	"encoding/json"
	"errors"
)

// LocalizedError 是返回给上层/前端的用户可见错误。
// Key 指向前端多语言文案，Detail 保存原始外部错误文本，Cause 仅用于保留错误链。
type LocalizedError struct {
	Key    string         `json:"key"`
	Params map[string]any `json:"params,omitempty"`
	Detail string         `json:"detail,omitempty"`

	Cause error `json:"-"`
}

func (e *LocalizedError) Error() string {
	data, err := json.Marshal(e)
	if err != nil {
		return e.Key
	}
	return string(data)
}

func (e *LocalizedError) Unwrap() error { return e.Cause }

func UserError(key string) error {
	return &LocalizedError{Key: key}
}

func UserErrorParams(key string, params map[string]any) error {
	return &LocalizedError{Key: key, Params: params}
}

func UserErrorCause(key string, cause error) error {
	err := &LocalizedError{Key: key, Cause: cause}
	if cause != nil {
		err.Detail = cause.Error()
	}
	return err
}

func UserErrorParamsCause(key string, params map[string]any, cause error) error {
	err := &LocalizedError{Key: key, Params: params, Cause: cause}
	if cause != nil {
		err.Detail = cause.Error()
	}
	return err
}

// LocalizedErrorKey 返回错误链中最内层用户可见错误的 key，非用户可见错误返回空串。
func LocalizedErrorKey(err error) string {
	var target *LocalizedError
	if errors.As(err, &target) {
		return target.Key
	}
	return ""
}

func userError(key string) error { return UserError(key) }

func userErrorParams(key string, params map[string]any) error { return UserErrorParams(key, params) }

func userErrorCause(key string, cause error) error { return UserErrorCause(key, cause) }

func userErrorParamsCause(key string, params map[string]any, cause error) error {
	return UserErrorParamsCause(key, params, cause)
}

func localizedErrorKey(err error) string { return LocalizedErrorKey(err) }
