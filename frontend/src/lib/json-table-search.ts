import { SearchQuery } from '@codemirror/search';
import { Text } from '@codemirror/state';
import { jsonTableChildPath } from './json-table-expansion';
import {
  getJsonTableCellValue,
  planJsonTableColumns,
  type JsonTableColumnPlan,
} from './json-table-pivot';
import { jsonTableCellDisplayText } from './json-table-filter';
import type { JsonTimeFormat } from './json-time-format';

export const JSON_TABLE_SEARCH_MAX_MATCHES = 1000;

export type JsonTableSearchOptions = {
  search: string;
  caseSensitive: boolean;
  regexp: boolean;
  wholeWord: boolean;
};

export type JsonTableSearchHit = {
  id: string;
  /** 自根到命中所在单元格需展开的路径（不含根）。 */
  expandPaths: string[];
  tablePath: string;
  rowIndex: number;
  columnId?: string;
  fieldKey?: string;
  keyPath?: string;
  text: string;
  matchFrom: number;
  matchTo: number;
};

export type JsonTableSearchResult = {
  hits: JsonTableSearchHit[];
  capped: boolean;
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

function expandPathPrefixes(fullPath: string): string[] {
  if (!fullPath) return [];
  const parts = fullPath.split('/').filter(Boolean);
  const out: string[] = [];
  let acc = '';
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    out.push(acc);
  }
  return out;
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

type SearchWalkCtx = {
  t: (key: string) => string;
  timeForTable: (tablePath: string, fieldKey: string | undefined) => JsonTimeFormat;
  flattenedForTable: (tablePath: string) => ReadonlySet<string>;
};

function walkKeyValue(
  value: Record<string, unknown> | unknown[],
  path: string,
  tablePath: string,
  query: SearchQuery,
  hits: JsonTableSearchHit[],
  cappedRef: { capped: boolean },
  ctx: SearchWalkCtx,
): void {
  const entries = Array.isArray(value)
    ? value.map((item, i) => [String(i), item] as const)
    : Object.entries(value);
  for (const [key, item] of entries) {
    const childPath = jsonTableChildPath(path, key);
    const expandPaths = expandPathPrefixes(childPath);
    const fieldKey = Array.isArray(value) ? undefined : key;
    if (!isContainer(item)) {
      const text = jsonTableCellDisplayText(
        item,
        fieldKey,
        ctx.timeForTable(tablePath, fieldKey),
        ctx.t,
      );
      collectMatchesInText(
        text,
        query,
        {
          expandPaths,
          tablePath,
          rowIndex: -1,
          fieldKey,
          keyPath: childPath,
        },
        hits,
        cappedRef,
      );
      if (cappedRef.capped) return;
      continue;
    }
    if (Array.isArray(item) && isObjectArray(item)) {
      walkObjectArray(item, childPath, query, hits, cappedRef, ctx);
      if (cappedRef.capped) return;
      continue;
    }
    walkKeyValue(item, childPath, tablePath, query, hits, cappedRef, ctx);
    if (cappedRef.capped) return;
  }
}

function walkObjectArray(
  rows: Record<string, unknown>[],
  tablePath: string,
  query: SearchQuery,
  hits: JsonTableSearchHit[],
  cappedRef: { capped: boolean },
  ctx: SearchWalkCtx,
): void {
  const flattened = ctx.flattenedForTable(tablePath);
  const plan = planJsonTableColumns(rows, flattened);
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]!;
    for (const column of plan) {
      const columnId = columnPlanId(column);
      const fieldKey = column.kind === 'field' ? column.field : column.fieldKey;
      const cellPathKey = column.kind === 'field' ? column.field : column.arrayField;
      const value = getJsonTableCellValue(row, column);
      const cellPath = jsonTableChildPath(jsonTableChildPath(tablePath, rowIndex), cellPathKey);
      const expandPaths = expandPathPrefixes(cellPath);
      if (!isContainer(value)) {
        const text = jsonTableCellDisplayText(
          value,
          fieldKey,
          ctx.timeForTable(tablePath, fieldKey),
          ctx.t,
        );
        collectMatchesInText(
          text,
          query,
          { expandPaths, tablePath, rowIndex, columnId, fieldKey },
          hits,
          cappedRef,
        );
        if (cappedRef.capped) return;
        continue;
      }
      if (Array.isArray(value) && isObjectArray(value)) {
        walkObjectArray(value, cellPath, query, hits, cappedRef, ctx);
        if (cappedRef.capped) return;
        continue;
      }
      walkKeyValue(value, cellPath, tablePath, query, hits, cappedRef, ctx);
      if (cappedRef.capped) return;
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
  ctx: {
    t: (key: string) => string;
    timeForTable: (tablePath: string, fieldKey: string | undefined) => JsonTimeFormat;
    flattenedForTable: (tablePath: string) => ReadonlySet<string>;
  },
): JsonTableSearchResult {
  const query = buildJsonTableSearchQuery(options);
  const hits: JsonTableSearchHit[] = [];
  const cappedRef = { capped: false };
  const walkCtx: SearchWalkCtx = {
    t: ctx.t,
    timeForTable: ctx.timeForTable,
    flattenedForTable: ctx.flattenedForTable,
  };

  if (!query.valid || !options.search) {
    return { hits: [], capped: false };
  }

  if (Array.isArray(root) && isObjectArray(root)) {
    walkObjectArray(root, '', query, hits, cappedRef, walkCtx);
  } else if (isContainer(root)) {
    walkKeyValue(root, '', '', query, hits, cappedRef, walkCtx);
  } else {
    const text = jsonTableCellDisplayText(root, undefined, 'none', ctx.t);
    collectMatchesInText(text, query, { expandPaths: [], tablePath: '', rowIndex: -1 }, hits, cappedRef);
  }

  return { hits, capped: cappedRef.capped };
}

/** 高亮命中片段 */
export function splitSearchHighlight(
  text: string,
  from: number,
  to: number,
): { before: string; match: string; after: string } {
  return {
    before: text.slice(0, from),
    match: text.slice(from, to),
    after: text.slice(to),
  };
}
