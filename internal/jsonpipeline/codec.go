package jsonpipeline

// Kind 表示有序 JSON AST 节点的类型。
type Kind uint8

const (
	KindNull Kind = iota
	KindBool
	KindNumber
	KindString
	KindArray
	KindObject
)

// Member 表示有序 JSON 对象的一个键值对。
type Member struct {
	Key   string
	Value Value
}

// Value 是 jsonpipeline 对不可变有序 JSON AST 节点的只读抽象，
// 用于解耦领域引擎与具体 JSON AST 实现。
type Value interface {
	Kind() Kind
	Bool() bool
	Num() float64
	Str() string
	Arr() []Value
	Obj() []Member
	Member(key string) (Value, bool)
	SetMember(key string, value Value) Value
	IsObject() bool
	IsArray() bool
	IsScalar() bool
}

// WriteSink 让序列化可以写入统计或限流目标，而不是必须构造完整字符串。
type WriteSink interface {
	WriteString(string) (int, error)
	WriteByte(byte) error
}

// Codec 注入 JSON 解析、序列化与节点构造能力，保持子包无外部包依赖。
type Codec interface {
	ParseLoose(source string) (Value, error)
	Stringify(value Value, indent string) string
	WriteJSON(sink WriteSink, value Value, indent string, depth int)
	NewArray(items []Value) Value
	NewObject(members []Member) Value
	NewString(value string) Value
}

// Engine 封装带有 JSON 编解码能力的流水线领域引擎。
type Engine struct {
	codec Codec
}

// NewEngine 创建流水线领域引擎实例。
func NewEngine(codec Codec) *Engine {
	return &Engine{codec: codec}
}

// Codec 返回引擎关联的编解码器。
func (e *Engine) Codec() Codec {
	return e.codec
}
