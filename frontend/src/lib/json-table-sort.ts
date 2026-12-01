import type { Row } from '@tanstack/react-table';

const isContainer = (value: unknown): boolean =>
  value !== null && typeof value === 'object';

/** JSON 表格列比较值：用于 TanStack 排序；null/undefined/缺失统一为 undefined（配合 sortUndefined: 'last'）。 */
export function jsonTableSortableValue(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value;
  if (isContainer(value)) return stableJsonText(value);
  return String(value);
}

export function stableJsonText(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function compareJsonTableCellValues(a: unknown, b: unknown): number {
  const left = jsonTableSortableValue(a);
  const right = jsonTableSortableValue(b);
  if (left === undefined && right === undefined) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'boolean' && typeof right === 'boolean') {
    if (left === right) return 0;
    return left ? 1 : -1;
  }
  if (typeof left === 'string' && typeof right === 'string') {
    return left.localeCompare(right, undefined, { sensitivity: 'accent' });
  }
  return String(left).localeCompare(String(right), undefined, { sensitivity: 'accent' });
}

export function jsonTableSortingFn<T>(rowA: Row<T>, rowB: Row<T>, columnId: string): number {
  return compareJsonTableCellValues(rowA.getValue(columnId), rowB.getValue(columnId));
}
