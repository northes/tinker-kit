import type { JsonTimeFormat } from './json-time-format.ts';
import { formatJsonTimeValue } from './json-time-format.ts';

export type JsonTableValueFilter =
  | { kind: 'values'; values: string[] }
  | { kind: 'contains'; query: string };

export type JsonTableColumnFilterState = Record<string, JsonTableValueFilter>;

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

export function collectJsonTableDisplayValues(
  values: readonly unknown[],
  fieldKey: string | undefined,
  timeFormat: JsonTimeFormat,
  t: (key: string) => string,
): string[] {
  return values.map((value) => jsonTableCellDisplayText(value, fieldKey, timeFormat, t));
}

export function collectJsonTableValueCounts(
  displayValues: readonly string[],
  rowIndexes: readonly number[],
): { value: string; total: number }[] {
  const totals = new Map<string, number>();
  for (const rowIndex of rowIndexes) {
    const value = displayValues[rowIndex];
    if (value !== undefined) totals.set(value, (totals.get(value) ?? 0) + 1);
  }
  return [...totals].map(([value, total]) => ({ value, total }));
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
