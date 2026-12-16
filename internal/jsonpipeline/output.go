package jsonpipeline

import "strings"

type boundedJSONSink struct {
	builder   strings.Builder
	limit     int
	truncated bool
}

func (sink *boundedJSONSink) WriteString(value string) (int, error) {
	return sink.write(value)
}

func (sink *boundedJSONSink) WriteByte(value byte) error {
	_, err := sink.write(string(value))
	return err
}

func (sink *boundedJSONSink) write(value string) (int, error) {
	if sink.limit <= 0 {
		sink.builder.WriteString(value)
		return len(value), nil
	}
	remaining := sink.limit - sink.builder.Len()
	if remaining <= 0 {
		sink.truncated = true
		return len(value), nil
	}
	if len(value) > remaining {
		sink.builder.WriteString(value[:remaining])
		sink.truncated = true
		return len(value), nil
	}
	sink.builder.WriteString(value)
	return len(value), nil
}

type countingJSONSink struct {
	bytes int
	lines int
}

func (sink *countingJSONSink) WriteString(value string) (int, error) {
	sink.bytes += len(value)
	sink.lines += strings.Count(value, "\n")
	return len(value), nil
}

func (sink *countingJSONSink) WriteByte(value byte) error {
	sink.bytes++
	if value == '\n' {
		sink.lines++
	}
	return nil
}

// BoundedJSONPreview 生成有字节预算的预览，超出预算时标记 truncated。
func BoundedJSONPreview(codec Codec, value Value, indent string, limit int) (string, bool) {
	if limit <= 0 {
		return codec.Stringify(value, indent), false
	}
	sink := &boundedJSONSink{limit: limit}
	codec.WriteJSON(sink, value, indent, 0)
	return sink.builder.String(), sink.truncated
}

// MeasureJSON 统计完整序列化的字节数与行数，不构造完整字符串。
func MeasureJSON(codec Codec, value Value, indent string) (int, int) {
	sink := &countingJSONSink{}
	codec.WriteJSON(sink, value, indent, 0)
	return sink.bytes, sink.lines
}

// TruncateUTF8Bytes 按 UTF-8 边界截断字符串。
func TruncateUTF8Bytes(value string, limit int) (string, bool) {
	if limit <= 0 || len(value) <= limit {
		return value, false
	}
	cut := limit
	for cut > 0 && (value[cut]&0xC0) == 0x80 {
		cut--
	}
	return value[:cut], true
}

// CountLines 统计非空字符串的行数。
func CountLines(value string) int {
	if value == "" {
		return 0
	}
	return strings.Count(value, "\n") + 1
}
