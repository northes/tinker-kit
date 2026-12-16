import {
  COMPOSITION_KEYWORDS,
  DEFINITION_KEYWORDS,
  KEYWORD_CHILD_KEYS,
  META_ORDER,
  isObject,
  isSchemaValue,
} from './schemaCore';
import { pointerSegment } from './schemaRef';
import type {
  JsonSchemaObject,
  JsonSchemaValue,
  SchemaChild,
  SchemaMeta,
  Translate,
} from './types';

/** 提取用于展示的 Schema 类型文本 */
export function schemaType(schema: JsonSchemaValue): string {
  if (typeof schema === 'boolean') return schema ? 'any' : 'never';
  if (typeof schema.type === 'string') return schema.type;
  if (Array.isArray(schema.type)) return schema.type.join(' | ');
  if (
    isObject(schema.properties) ||
    isObject(schema.patternProperties) ||
    'required' in schema ||
    'additionalProperties' in schema
  )
    return 'object';
  if ('items' in schema || 'prefixItems' in schema) return 'array';
  if (typeof schema.$ref === 'string') return '$ref';
  if ('enum' in schema) return 'enum';
  if ('const' in schema) return 'const';
  return 'any';
}

/** 提取用于样式着色 `data-type` 的归一化类型令牌 */
export function schemaTypeToken(schema: JsonSchemaValue): string {
  if (typeof schema === 'boolean') return schema ? 'any' : 'never';
  if (Array.isArray(schema.type)) return 'union';
  if (typeof schema.type === 'string') return schema.type === 'integer' ? 'number' : schema.type;
  if (
    isObject(schema.properties) ||
    isObject(schema.patternProperties) ||
    'required' in schema ||
    'additionalProperties' in schema
  )
    return 'object';
  if ('items' in schema || 'prefixItems' in schema) return 'array';
  if (typeof schema.$ref === 'string') return 'ref';
  if ('enum' in schema || 'const' in schema) return 'enum';
  return 'plain';
}

function requiredProperties(schema: JsonSchemaObject) {
  return new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((value): value is string => typeof value === 'string')
      : [],
  );
}

/** 收集节点下可展开的子节点列表 */
export function schemaChildren(
  schema: JsonSchemaValue,
  itemsLabel: string,
  parentPath: string,
): SchemaChild[] {
  if (typeof schema === 'boolean') return [];

  const children: SchemaChild[] = [];
  const required = requiredProperties(schema);

  if (isObject(schema.properties)) {
    for (const [label, child] of Object.entries(schema.properties)) {
      if (isSchemaValue(child))
        children.push({
          label,
          path: `${parentPath}/properties/${pointerSegment(label)}`,
          schema: child,
          required: required.has(label),
          kind: 'property',
        });
    }
  }

  if (isObject(schema.patternProperties)) {
    for (const [label, child] of Object.entries(schema.patternProperties)) {
      if (isSchemaValue(child))
        children.push({
          label,
          path: `${parentPath}/patternProperties/${pointerSegment(label)}`,
          schema: child,
          kind: 'property',
        });
    }
  }

  const items = schema.items;
  if (isSchemaValue(items) && isObject(items)) {
    children.push({ label: itemsLabel, path: `${parentPath}/items`, schema: items, kind: 'index' });
  } else if (Array.isArray(items)) {
    items.forEach((item, index) => {
      if (isSchemaValue(item))
        children.push({
          label: `${itemsLabel}[${index}]`,
          path: `${parentPath}/items/${index}`,
          schema: item,
          kind: 'index',
        });
    });
  } else if (items === true || items === false) {
    children.push({
      label: itemsLabel,
      path: `${parentPath}/items`,
      schema: items,
      kind: 'index',
    });
  }

  if (Array.isArray(schema.prefixItems)) {
    schema.prefixItems.forEach((item, index) => {
      if (isSchemaValue(item))
        children.push({
          label: `prefixItems[${index}]`,
          path: `${parentPath}/prefixItems/${index}`,
          schema: item,
          kind: 'index',
        });
    });
  }

  for (const keyword of COMPOSITION_KEYWORDS) {
    const alternatives = schema[keyword];
    if (!Array.isArray(alternatives)) continue;
    alternatives.forEach((item, index) => {
      if (isSchemaValue(item))
        children.push({
          label: `${keyword}[${index}]`,
          path: `${parentPath}/${keyword}/${index}`,
          schema: item,
          kind: 'composition',
        });
    });
  }

  for (const keyword of DEFINITION_KEYWORDS) {
    const definitions = schema[keyword];
    if (!isObject(definitions)) continue;
    for (const [label, child] of Object.entries(definitions)) {
      if (isSchemaValue(child))
        children.push({
          label: `${keyword}.${label}`,
          path: `${parentPath}/${keyword}/${pointerSegment(label)}`,
          schema: child,
          kind: 'definition',
        });
    }
  }

  for (const keyword of KEYWORD_CHILD_KEYS) {
    const child = schema[keyword];
    if (isObject(child))
      children.push({
        label: keyword,
        path: `${parentPath}/${keyword}`,
        schema: child,
        kind: 'keyword',
      });
  }

  return children;
}

/** 判断节点是否属于容器型 Schema（即使当前子节点为空） */
export function schemaIsContainer(schema: JsonSchemaValue): boolean {
  if (typeof schema === 'boolean') return false;
  return (
    isObject(schema.properties) ||
    isObject(schema.patternProperties) ||
    isObject(schema.$defs) ||
    isObject(schema.definitions) ||
    isObject(schema.dependentSchemas) ||
    'items' in schema ||
    'prefixItems' in schema ||
    Array.isArray(schema.allOf) ||
    Array.isArray(schema.anyOf) ||
    Array.isArray(schema.oneOf)
  );
}

function compactValue(value: unknown, quote = false): string {
  if (typeof value === 'string') return quote ? JSON.stringify(value) : value;
  if (typeof value === 'number' || typeof value === 'boolean' || value === null)
    return String(value);
  try {
    const text = JSON.stringify(value);
    return text.length > 56 ? `${text.slice(0, 53)}…` : text;
  } catch {
    return '';
  }
}

function formatMeta(keyword: string, raw: unknown): SchemaMeta | null {
  if (raw === undefined) return null;

  switch (keyword) {
    case 'enum': {
      if (!Array.isArray(raw) || raw.length === 0) return null;
      const values = raw.map((value) => compactValue(value, true));
      const shown = values.slice(0, 6);
      const overflow = values.length - shown.length;
      return {
        keyword,
        value: overflow > 0 ? `${shown.join(' | ')} +${overflow}` : shown.join(' | '),
        full: values.join(' | '),
      };
    }
    case 'const':
    case 'default':
      return { keyword, value: compactValue(raw, true) };
    case 'pattern':
      return typeof raw === 'string' ? { keyword, value: raw } : null;
    case 'format':
      return typeof raw === 'string' ? { keyword, value: raw } : null;
    case 'readOnly':
    case 'writeOnly':
    case 'deprecated':
    case 'uniqueItems':
      return raw === true ? { keyword } : null;
    case 'additionalProperties':
    case 'unevaluatedProperties':
    case 'unevaluatedItems':
      return typeof raw === 'boolean' ? { keyword, value: String(raw) } : null;
    default:
      if (typeof raw === 'string') return { keyword, value: raw };
      if (typeof raw === 'number' || typeof raw === 'boolean' || raw === null)
        return { keyword, value: String(raw) };
      return { keyword, value: compactValue(raw) };
  }
}

/** 按固定顺序从多个 Schema 层级收集并去重约束/元数据标签 */
export function collectSchemaMeta(...schemas: JsonSchemaValue[]): SchemaMeta[] {
  const entries: SchemaMeta[] = [];
  const seen = new Set<string>();
  for (const keyword of META_ORDER) {
    for (const schema of schemas) {
      if (typeof schema === 'boolean' || seen.has(keyword) || !(keyword in schema)) continue;
      const meta = formatMeta(keyword, schema[keyword]);
      if (meta) {
        entries.push(meta);
        seen.add(keyword);
      }
    }
  }
  return entries;
}

function schemaFieldCount(schema: JsonSchemaValue): number {
  return isObject(schema) && isObject(schema.properties)
    ? Object.keys(schema.properties).length
    : 0;
}

function schemaItemCount(schema: JsonSchemaValue): number {
  if (!isObject(schema)) return 0;
  if (Array.isArray(schema.prefixItems)) return schema.prefixItems.length;
  if (Array.isArray(schema.items)) return schema.items.length;
  return 0;
}

/** 生成节点行展示的子项数量摘要 */
export function schemaContainerCount(schema: JsonSchemaValue, t: Translate): string {
  const fields = schemaFieldCount(schema);
  if (fields) return t('jsonTool.schemaPreviewFieldCount', { total: fields });
  const items = schemaItemCount(schema);
  if (items) return t('jsonTool.schemaPreviewItemCount', { total: items });
  return '';
}

/** 生成顶部摘要统计标签列表 */
export function schemaStats(schema: JsonSchemaValue, t: Translate): string[] {
  const stats: string[] = [];
  const fields = schemaFieldCount(schema);
  if (fields) stats.push(t('jsonTool.schemaPreviewFieldCount', { total: fields }));
  if (isObject(schema)) {
    const required = requiredProperties(schema).size;
    if (required) stats.push(t('jsonTool.schemaPreviewRequiredCount', { total: required }));
  }
  const items = schemaItemCount(schema);
  if (items) stats.push(t('jsonTool.schemaPreviewItemCount', { total: items }));
  return stats;
}

/** 提取节点的 `title` 文本 */
export function schemaNodeTitle(schema: JsonSchemaValue): string {
  return isObject(schema) && typeof schema.title === 'string' ? schema.title : '';
}

/** 提取节点的 `description` 文本 */
export function schemaNodeDescription(schema: JsonSchemaValue): string {
  return isObject(schema) && typeof schema.description === 'string' ? schema.description : '';
}
