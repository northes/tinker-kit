import type { JsonTimeFormat } from './json-time-format.ts';
import { formatJsonTimeValue } from './json-time-format.ts';

export type JsonTableValueFilter =
  | { kind: 'values'; values: string[] }
  | { kind: 'contains'; query: string };

export type JsonTableColumnFilterState = Record<string, JsonTableValueFilter>;

export const JSON_TABLE_FILTER_ENUM_MAX = 12;

const isContainer = (value: unknown): boolean => value !== null && typeof value === 'object';

/** 与单元格展示一致的可筛文本（不含容器折叠标签）。 */
export function jsonTableCellDisplayText(
  value: unknown,
  fieldKey: string | undefined,
  timeFormat: JsonTimeFormat,
  t: (key: string) => string,
): string {
  if (value === null || value === undefined) return '—';
  const formatted = formatJsonTimeValue(fieldKey, value, timeFormat);
  if (formatted !== null) return formatted;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (isContainer(value)) return '';
  return t('jsonTool.tablePreviewUnsupported');
}

export function collectJsonTableDistinctDisplayValues(
  values: unknown[],
  fieldKey: string | undefined,
  timeFormat: JsonTimeFormat,
  t: (key: string) => string,
  maxDistinct = JSON_TABLE_FILTER_ENUM_MAX,
): { values: string[]; exhaustive: boolean } | null {
  const seen = new Set<string>();
  let hasTextLike = false;
  for (const value of values) {
    const text = jsonTableCellDisplayText(value, fieldKey, timeFormat, t);
    if (text === '') hasTextLike = true;
    seen.add(text);
    if (seen.size > maxDistinct) return null;
  }
  if (hasTextLike && seen.size > maxDistinct) return null;
  const sorted = [...seen].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'accent' }),
  );
  return { values: sorted, exhaustive: true };
}

export function jsonTableFilterTest(
  rawValue: unknown,
  fieldKey: string | undefined,
  timeFormat: JsonTimeFormat,
  filter: JsonTableValueFilter,
  t: (key: string) => string,
): boolean {
  const text = jsonTableCellDisplayText(rawValue, fieldKey, timeFormat, t);
  if (filter.kind === 'values') {
    if (filter.values.length === 0) return true;
    return filter.values.includes(text);
  }
  const query = filter.query.trim();
  if (!query) return true;
  return text.toLowerCase().includes(query.toLowerCase());
}

export function jsonTableColumnFilterFn(
  rawValue: unknown,
  filter: JsonTableValueFilter,
  context: { fieldKey?: string; timeFormat: JsonTimeFormat; t: (key: string) => string },
): boolean {
  return jsonTableFilterTest(rawValue, context.fieldKey, context.timeFormat, filter, context.t);
}

export function isJsonTableScalarLikeValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}
