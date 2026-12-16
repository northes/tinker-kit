import type { useTranslation } from 'react-i18next';

/** JSON Schema 对象类型 */
export type JsonSchemaObject = Record<string, unknown>;

/** JSON Schema 节点允许的值（布尔值或对象） */
export type JsonSchemaValue = boolean | JsonSchemaObject;

/** Schema 子节点类型 */
export type SchemaChildKind = 'property' | 'index' | 'definition' | 'composition' | 'keyword';

/** 展开后的 Schema 子节点描述 */
export type SchemaChild = {
  label: string;
  path: string;
  schema: JsonSchemaValue;
  required?: boolean;
  kind: SchemaChildKind;
};

/** 正在解析的 Schema 文档上下文 */
export type SchemaDocument = {
  root: JsonSchemaValue;
  key: string;
  baseUrl?: string;
};

/** 外部 $ref 引用信息 */
export type ExternalReference = {
  key: string;
  requestUrl: string;
  fragment: string;
  source: string;
};

/** 外部 $ref 加载状态 */
export type ExternalRefState =
  | { status: 'loading' }
  | { status: 'loaded'; schema: JsonSchemaValue; document: SchemaDocument }
  | { status: 'error' };

/** 节点约束/元数据标签 */
export type SchemaMeta = { keyword: string; value?: string; full?: string };

/** 全文搜索匹配结果 */
export type SchemaMatches = {
  count: number;
  starts: Map<string, number>;
  pathsById: string[];
};

/** 树节点全部展开/收起指令 */
export type TreeCommand = { id: number; expanded: boolean };

/** 需要展开并滚动定位的目标路径 */
export type ExpandTarget = { id: number; path: string };

/** i18n 翻译函数类型 */
export type Translate = ReturnType<typeof useTranslation>['t'];
