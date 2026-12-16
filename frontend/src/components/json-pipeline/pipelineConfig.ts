import { isObject } from '../JsonPipelineEngine';
import type {
  PipelineDirection,
  PipelineFilterOperator,
  PipelineItem,
  PipelineItemType,
  PipelineMatchMode,
  PipelineSortMode,
} from '../JsonPipelineEngine';

/**
 * 流水线配置解析异常，用于标识无效的 JSON 结构或字段类型。
 */
class PipelineConfigError extends Error {
  constructor() {
    super('invalidConfig');
  }
}

const createPipelineId = () => `pipeline-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * 创建一个带默认字段的新流水线阶段项。
 */
export function newPipelineItem(type: PipelineItemType = 'extract'): PipelineItem {
  return {
    id: createPipelineId(),
    enabled: true,
    type,
    path: '$',
    sortMode: 'key',
    direction: 'asc',
    arrayPath: '$',
    itemPath: '$',
    operator: 'eq',
    matchMode: 'key',
    filterValue: '',
    template: '{$.name}?token={$.token}',
  };
}

export const filterOperators: PipelineFilterOperator[] = [
  'gt',
  'gte',
  'eq',
  'lt',
  'lte',
  'includes',
  'excludes',
  'notNull',
  'notEmpty',
  'isNull',
  'isEmpty',
  'stringLengthGt',
  'stringLengthGte',
  'stringLengthEq',
  'stringLengthLt',
  'stringLengthLte',
];

export const unaryFilterOperators: PipelineFilterOperator[] = [
  'notNull',
  'notEmpty',
  'isNull',
  'isEmpty',
];

export const typeOptions: PipelineItemType[] = [
  'extract',
  'sort',
  'arraySort',
  'filter',
  'arrayDedupe',
  'arrayTrim',
  'template',
];

const configString = (item: Record<string, unknown>, key: string, fallback: string) => {
  const value = item[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw new PipelineConfigError();
  return value;
};

/**
 * 解析并校验流水线配置 JSON 字符串，返回规范化后的阶段列表。
 */
export function parsePipelineConfig(source: string): PipelineItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new PipelineConfigError();
  }
  if (isObject(parsed) && parsed.version !== undefined && parsed.version !== 1)
    throw new PipelineConfigError();
  const items = Array.isArray(parsed)
    ? parsed
    : isObject(parsed) && Array.isArray(parsed.items)
      ? parsed.items
      : null;
  if (!items) throw new PipelineConfigError();
  const result = items.map((raw) => {
    if (
      !isObject(raw) ||
      typeof raw.type !== 'string' ||
      !typeOptions.includes(raw.type as PipelineItemType)
    )
      throw new PipelineConfigError();
    if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean')
      throw new PipelineConfigError();
    if (raw.sortMode !== undefined && raw.sortMode !== 'key' && raw.sortMode !== 'value')
      throw new PipelineConfigError();
    if (raw.direction !== undefined && raw.direction !== 'asc' && raw.direction !== 'desc')
      throw new PipelineConfigError();
    if (
      raw.operator !== undefined &&
      (typeof raw.operator !== 'string' ||
        !filterOperators.includes(raw.operator as PipelineFilterOperator))
    )
      throw new PipelineConfigError();
    if (raw.matchMode !== undefined && raw.matchMode !== 'key' && raw.matchMode !== 'value')
      throw new PipelineConfigError();
    const item: PipelineItem = {
      id: createPipelineId(),
      enabled: raw.enabled ?? true,
      type: raw.type as PipelineItemType,
      path: configString(raw, 'path', '$'),
      sortMode: (raw.sortMode ?? 'key') as PipelineSortMode,
      direction: (raw.direction ?? 'asc') as PipelineDirection,
      arrayPath: configString(raw, 'arrayPath', '$'),
      itemPath: configString(raw, 'itemPath', '$'),
      operator: (raw.operator ?? 'eq') as PipelineFilterOperator,
      matchMode: (raw.matchMode ?? 'key') as PipelineMatchMode,
      filterValue: configString(raw, 'filterValue', ''),
      template: configString(raw, 'template', '{$.name}?token={$.token}'),
    };
    return item;
  });
  if (result.filter((item) => item.type === 'template').length > 1) throw new PipelineConfigError();
  const template = result.find((item) => item.type === 'template');
  return template ? [...result.filter((item) => item !== template), template] : result;
}

/**
 * 将流水线规则列表序列化为带版本号的 JSON 配置字符串。
 */
export function serializePipeline(rules: PipelineItem[]): string {
  return JSON.stringify({ version: 1, items: rules.map(({ id, ...item }) => item) }, null, 2);
}
