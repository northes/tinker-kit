import { SearchQuery } from '@codemirror/search';
import { Text } from '@codemirror/state';
import { jsonTableChildPath } from './json-table-expansion.ts';
import {
  getJsonTableCellValue,
  planJsonTableColumns,
  type JsonTableColumnPlan,
} from './json-table-pivot.ts';
import {
  jsonTableCellDisplayText,
  jsonTableFilterTest,
  type JsonTableValueFilter,
} from './json-table-filter.ts';
import { compareJsonTableCellValues, jsonTableSortableValue } from './json-table-sort.ts';
import type { JsonTimeFormat } from './json-time-format.ts';

export const JSON_TABLE_SEARCH_MAX_MATCHES = 1000;

export type JsonTableSearchOptions = {
  search: string;
  caseSensitive: boolean;
  regexp: boolean;
  wholeWord: boolean;
};

export type JsonTableSearchHit = {
  id: string;
  /** 自根到命中所在单元格需展开的容器路径（不含根）。 */
  expandPaths: string[];
  tablePath: string;
  rowIndex: number;
  columnId?: string;
  fieldKey?: string;
  keyPath?: string;
  /** 命中单元格自身的路径，用于定位与高亮。 */
  cellPath: string;
  text: string;
  matchFrom: number;
  matchTo: number;
};

export type JsonTableSearchResult = {
  hits: JsonTableSearchHit[];
  capped: boolean;
};

/** 表格层中影响视觉行序的状态（排序、筛选、隐藏列）。 */
export type JsonTableSearchLayerState = {
  sorting: readonly { id: string; desc?: boolean }[];
  columnFilters: Readonly<Record<string, JsonTableValueFilter>>;
  columnVisibility: Readonly<Record<string, boolean>>;
};

export type JsonTableSearchContext = {
  t: (key: string) => string;
  timeForTable: (tablePath: string, fieldKey: string | undefined) => JsonTimeFormat;
  timeForColumn: (
    tablePath: string,
    columnId: string,
    fieldKey: string | undefined,
  ) => JsonTimeFormat;
  flattenedForTable: (tablePath: string) => ReadonlySet<string>;
  layerForTable: (tablePath: string) => JsonTableSearchLayerState;
};

const isObjectArray = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item));

const isContainer = (value: unknown): value is Record<string, unknown> | unknown[] =>
  value !== null && typeof value === 'object';

function columnPlanId(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.header;
}

function columnFieldKey(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.fieldKey;
}

function columnPathKey(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.arrayField;
}

/**
 * 当前表的视觉行序：先应用 AND 筛选，再按排序状态排序；空值（null / undefined / 缺失）
 * 始终排在最后，与 `sortUndefined: 'last'` 的 TanStack 行为一致。
 */
export function visibleJsonTableRowIndices(
  rows: Record<string, unknown>[],
  plan: JsonTableColumnPlan[],
  layer: JsonTableSearchLayerState,
  ctx: JsonTableSearchContext,
  tablePath: string,
): number[] {
  const planById = new Map(plan.map((column) => [columnPlanId(column), column]));
  const indices = rows.map((_, index) => index);
  const activeFilters = Object.entries(layer.columnFilters).filter(([, filter]) => Boolean(filter));
  const filtered =
    activeFilters.length === 0
      ? indices
      : indices.filter((index) => {
          const row = rows[index]!;
          return activeFilters.every(([columnId, filter]) => {
            const column = planById.get(columnId);
            if (!column) return true;
            const fieldKey = columnFieldKey(column);
            return jsonTableFilterTest(
              getJsonTableCellValue(row, column),
              fieldKey,
              ctx.timeForColumn(tablePath, columnId, fieldKey),
              filter,
              ctx.t,
            );
          });
        });

  const sorting = layer.sorting.filter((entry) => planById.has(entry.id));
  if (sorting.length === 0) return filtered;

  return filtered.sort((leftIndex, rightIndex) => {
    const leftRow = rows[leftIndex]!;
    const rightRow = rows[rightIndex]!;
    for (const entry of sorting) {
      const column = planById.get(entry.id)!;
      const left = jsonTableSortableValue(getJsonTableCellValue(leftRow, column));
      const right = jsonTableSortableValue(getJsonTableCellValue(rightRow, column));
      if (left === undefined || right === undefined) {
        if (left === undefined && right === undefined) continue;
        return left === undefined ? 1 : -1;
      }
      const result = compareJsonTableCellValues(left, right);
      if (result !== 0) return entry.desc ? -result : result;
    }
    return leftIndex - rightIndex;
  });
}

function collectMatchesInText(
  text: string,
  query: SearchQuery,
  meta: Omit<JsonTableSearchHit, 'id' | 'text' | 'matchFrom' | 'matchTo'>,
  hits: JsonTableSearchHit[],
  cappedRef: { capped: boolean },
): void {
  if (!query.valid || !text) return;
  const doc = Text.of([text]);
  const cursor = query.getCursor(doc, 0, text.length);
  let idBase = hits.length;
  for (;;) {
    const next = cursor.next();
    if (next.done) break;
    hits.push({
      ...meta,
      id: `h${idBase++}`,
      text,
      matchFrom: next.value.from,
      matchTo: next.value.to,
    });
    if (hits.length >= JSON_TABLE_SEARCH_MAX_MATCHES) {
      cappedRef.capped = true;
      return;
    }
  }
}

type SearchWalkState = {
  query: SearchQuery;
  hits: JsonTableSearchHit[];
  cappedRef: { capped: boolean };
  ctx: JsonTableSearchContext;
};

function walkKeyValue(
  value: Record<string, unknown> | unknown[],
  path: string,
  tablePath: string,
  ancestors: string[],
  state: SearchWalkState,
): void {
  const entries = Array.isArray(value)
    ? value.map((item, i) => [String(i), item] as const)
    : Object.entries(value);
  for (const [key, item] of entries) {
    const childPath = jsonTableChildPath(path, key);
    const fieldKey = Array.isArray(value) ? undefined : key;
    if (!isContainer(item)) {
      const text = jsonTableCellDisplayText(
        item,
        fieldKey,
        state.ctx.timeForTable(tablePath, fieldKey),
        state.ctx.t,
      );
      collectMatchesInText(
        text,
        state.query,
        {
          expandPaths: ancestors,
          tablePath,
          rowIndex: -1,
          fieldKey,
          keyPath: childPath,
          cellPath: childPath,
        },
        state.hits,
        state.cappedRef,
      );
      if (state.cappedRef.capped) return;
      continue;
    }
    const childAncestors = [...ancestors, childPath];
    if (Array.isArray(item) && isObjectArray(item)) {
      walkObjectArray(item, childPath, childAncestors, state);
      if (state.cappedRef.capped) return;
      continue;
    }
    walkKeyValue(item, childPath, tablePath, childAncestors, state);
    if (state.cappedRef.capped) return;
  }
}

function walkObjectArray(
  rows: Record<string, unknown>[],
  tablePath: string,
  ancestors: string[],
  state: SearchWalkState,
): void {
  const layer = state.ctx.layerForTable(tablePath);
  const plan = planJsonTableColumns(rows, state.ctx.flattenedForTable(tablePath));
  const order = visibleJsonTableRowIndices(rows, plan, layer, state.ctx, tablePath);
  const columns = plan.filter((column) => layer.columnVisibility[columnPlanId(column)] !== false);
  for (const rowIndex of order) {
    const row = rows[rowIndex]!;
    for (const column of columns) {
      const columnId = columnPlanId(column);
      const fieldKey = columnFieldKey(column);
      const value = getJsonTableCellValue(row, column);
      const cellPath = jsonTableChildPath(
        jsonTableChildPath(tablePath, rowIndex),
        columnPathKey(column),
      );
      if (!isContainer(value)) {
        const text = jsonTableCellDisplayText(
          value,
          fieldKey,
          state.ctx.timeForColumn(tablePath, columnId, fieldKey),
          state.ctx.t,
        );
        collectMatchesInText(
          text,
          state.query,
          {
            expandPaths: ancestors,
            tablePath,
            rowIndex,
            columnId,
            fieldKey,
            cellPath,
          },
          state.hits,
          state.cappedRef,
        );
        if (state.cappedRef.capped) return;
        continue;
      }
      const childAncestors = [...ancestors, cellPath];
      if (Array.isArray(value) && isObjectArray(value)) {
        walkObjectArray(value, cellPath, childAncestors, state);
        if (state.cappedRef.capped) return;
        continue;
      }
      walkKeyValue(value, cellPath, tablePath, childAncestors, state);
      if (state.cappedRef.capped) return;
    }
  }
}

export function buildJsonTableSearchQuery(options: JsonTableSearchOptions): SearchQuery {
  return new SearchQuery({
    search: options.search,
    caseSensitive: options.caseSensitive,
    regexp: options.regexp,
    wholeWord: options.wholeWord,
  });
}

export function searchJsonTablePreview(
  root: unknown,
  options: JsonTableSearchOptions,
  ctx: JsonTableSearchContext,
): JsonTableSearchResult {
  const query = buildJsonTableSearchQuery(options);
  const hits: JsonTableSearchHit[] = [];
  const cappedRef = { capped: false };

  if (!query.valid || !options.search) {
    return { hits: [], capped: false };
  }

  const state: SearchWalkState = { query, hits, cappedRef, ctx };
  if (Array.isArray(root) && isObjectArray(root)) {
    walkObjectArray(root, '', [], state);
  } else if (isContainer(root)) {
    walkKeyValue(root, '', '', [], state);
  } else {
    const text = jsonTableCellDisplayText(root, undefined, 'none', ctx.t);
    collectMatchesInText(
      text,
      query,
      { expandPaths: [], tablePath: '', rowIndex: -1, cellPath: '', keyPath: undefined },
      hits,
      cappedRef,
    );
  }

  return { hits, capped: cappedRef.capped };
}

/** 同一单元格内的命中共用这个 key，用于把命中片段映射回单元格高亮。 */
export function jsonTableSearchHitCellKey(input: {
  tablePath: string;
  rowIndex: number;
  columnId?: string;
  cellPath: string;
}): string {
  if (input.rowIndex >= 0 && input.columnId) {
    return `cell\u0000${input.tablePath}\u0000${input.rowIndex}\u0000${input.columnId}`;
  }
  return `path\u0000${input.cellPath}`;
}

export type JsonTableSearchTextSegment = {
  text: string;
  match: boolean;
  active: boolean;
};

/** 把一个单元格文本按全部命中片段切段；重叠片段取先出现的一个。 */
export function splitSearchHighlights(
  text: string,
  ranges: readonly { from: number; to: number; active?: boolean }[],
): JsonTableSearchTextSegment[] {
  const sorted = ranges
    .filter((range) => range.from < range.to && range.to <= text.length)
    .slice()
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const segments: JsonTableSearchTextSegment[] = [];
  let position = 0;
  for (const range of sorted) {
    if (range.from < position) continue;
    if (range.from > position) {
      segments.push({ text: text.slice(position, range.from), match: false, active: false });
    }
    segments.push({
      text: text.slice(range.from, range.to),
      match: true,
      active: range.active === true,
    });
    position = range.to;
  }
  if (position < text.length) {
    segments.push({ text: text.slice(position), match: false, active: false });
  }
  return segments;
}
