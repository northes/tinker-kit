import type { JsonSchemaObject, JsonSchemaValue } from './types';

export const JSON_SCHEMA_TYPES = new Set([
  'array',
  'boolean',
  'integer',
  'null',
  'number',
  'object',
  'string',
]);

export const JSON_SCHEMA_STRUCTURAL_KEYS = new Set([
  '$defs',
  '$ref',
  'additionalProperties',
  'allOf',
  'anyOf',
  'contains',
  'dependentRequired',
  'dependentSchemas',
  'definitions',
  'else',
  'if',
  'items',
  'not',
  'oneOf',
  'patternProperties',
  'prefixItems',
  'properties',
  'propertyNames',
  'required',
  'then',
  'unevaluatedItems',
  'unevaluatedProperties',
]);

export const JSON_SCHEMA_CONSTRAINT_KEYS = new Set([
  'const',
  'enum',
  'exclusiveMaximum',
  'exclusiveMinimum',
  'format',
  'maximum',
  'maxItems',
  'maxLength',
  'maxProperties',
  'minimum',
  'minItems',
  'minLength',
  'minProperties',
  'multipleOf',
  'pattern',
  'uniqueItems',
]);

export const JSON_SCHEMA_METADATA_KEYS = new Set([
  '$comment',
  '$id',
  '$schema',
  'default',
  'description',
  'examples',
  'readOnly',
  'title',
  'writeOnly',
]);

export const JSON_SCHEMA_KEYS = new Set([
  ...JSON_SCHEMA_STRUCTURAL_KEYS,
  ...JSON_SCHEMA_CONSTRAINT_KEYS,
  ...JSON_SCHEMA_METADATA_KEYS,
  'type',
]);

export const DEFINITION_KEYWORDS = ['$defs', 'definitions', 'dependentSchemas'] as const;
export const COMPOSITION_KEYWORDS = ['allOf', 'anyOf', 'oneOf'] as const;
export const KEYWORD_CHILD_KEYS = [
  'contains',
  'else',
  'if',
  'not',
  'propertyNames',
  'then',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
] as const;

export const META_ORDER = [
  '$ref',
  'enum',
  'const',
  'format',
  'pattern',
  'default',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'readOnly',
  'writeOnly',
  'deprecated',
] as const;

export const EMPTY_REF_STACK: string[] = [];

/** 判断值是否为非数组普通对象 */
export function isObject(value: unknown): value is JsonSchemaObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 判断值是否为合法的 JSON Schema 节点（布尔或对象） */
export function isSchemaValue(value: unknown): value is JsonSchemaValue {
  return typeof value === 'boolean' || isObject(value);
}

function isSchemaType(value: unknown): boolean {
  return (
    (typeof value === 'string' && JSON_SCHEMA_TYPES.has(value)) ||
    (Array.isArray(value) && value.length > 0 && value.every((item) => isSchemaType(item)))
  );
}

/**
 * JSON Schema 并不强制要求包含可选的 `$schema` 标记。
 * 优先识别 `$schema`/`$id`/`$ref` 标记，其次根据结构或约束关键字判断文档是否符合 Schema 形态。
 */
export function isJsonSchema(value: unknown): value is JsonSchemaObject {
  if (!isObject(value)) return false;

  const keys = Object.keys(value);
  const hasSchemaMarker = ['$schema', '$id', '$ref'].some((key) => key in value);
  const hasStructuralShape = keys.some((key) => JSON_SCHEMA_STRUCTURAL_KEYS.has(key));
  const hasConstraintShape = keys.some((key) => JSON_SCHEMA_CONSTRAINT_KEYS.has(key));
  const hasValidType = isSchemaType(value.type);

  if (hasSchemaMarker || hasStructuralShape || hasConstraintShape) return true;
  return hasValidType && keys.every((key) => JSON_SCHEMA_KEYS.has(key));
}
