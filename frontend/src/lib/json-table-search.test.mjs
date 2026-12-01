import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jsonTableExpandPathFrame } from './json-table-expansion.ts';
import {
  searchJsonTablePreview,
  splitSearchHighlights,
  visibleJsonTableRowIndices,
} from './json-table-search.ts';
import { planJsonTableColumns } from './json-table-pivot.ts';
import { jsonTableColumnHasSettings } from '../components/json-table/json-table-layer-store.ts';

const t = (key) => key;

function searchContext(layers = {}) {
  const empty = { sorting: [], columnFilters: {}, columnVisibility: {} };
  return {
    t,
    timeForTable: () => 'none',
    timeForColumn: () => 'none',
    flattenedForTable: () => new Set(),
    layerForTable: (tablePath) => layers[tablePath] ?? empty,
  };
}

function emptyLayer(patch = {}) {
  return {
    sorting: [],
    columnFilters: {},
    columnVisibility: {},
    flattenedFields: new Set(),
    columnTimeFormats: {},
    ...patch,
  };
}

test('视觉行序先筛选再排序，空值在降序时仍在最后', () => {
  const rows = [
    { n: 1, note: 'keep' },
    { n: null, note: 'keep' },
    { n: 2, note: 'drop' },
    { note: 'keep' },
  ];
  const plan = planJsonTableColumns(rows, new Set());
  const layer = {
    sorting: [{ id: 'n', desc: true }],
    columnFilters: { note: { kind: 'contains', query: 'KEEP' } },
    columnVisibility: {},
  };
  assert.deepEqual(visibleJsonTableRowIndices(rows, plan, layer, searchContext(), ''), [0, 1, 3]);
});

test('全局查找按筛选和排序后的可见行进入子树，并记录真实展开路径', () => {
  const rows = [
    { id: 'b', note: 'keep', kids: [{ n: 'inner-b' }] },
    { id: 'a', note: 'keep', kids: [{ n: 'inner-a' }] },
    { id: 'c', note: 'drop', kids: [{ n: 'inner-c' }] },
  ];
  const result = searchJsonTablePreview(
    rows,
    { search: 'inner', caseSensitive: false, regexp: false, wholeWord: false },
    searchContext({
      '': {
        sorting: [{ id: 'id', desc: false }],
        columnFilters: { note: { kind: 'contains', query: 'keep' } },
        columnVisibility: {},
      },
    }),
  );
  assert.deepEqual(
    result.hits.map((hit) => hit.tablePath),
    ['/1/kids', '/0/kids'],
  );
  assert.equal(result.hits[0].expandPaths.includes('/1/kids'), true);
  assert.deepEqual(jsonTableExpandPathFrame('/1/kids'), { tablePath: '', rowIndex: 1 });
  assert.equal(
    result.hits.some((hit) => hit.text.includes('inner-c')),
    false,
  );
});

test('同一行里先命中当前列，再进入该列子树，然后才是右侧列', () => {
  const rows = [{ name: 'keep', kids: [{ n: 'inner' }], note: 'keep' }];
  const result = searchJsonTablePreview(
    rows,
    { search: 'keep|inner', caseSensitive: false, regexp: true, wholeWord: false },
    searchContext(),
  );
  assert.deepEqual(
    result.hits.map((hit) => hit.columnId ?? hit.fieldKey),
    ['name', 'n', 'note'],
  );
});

test('隐藏列不参与查找，非法正则没有命中', () => {
  const rows = [{ secret: 'hidden-token', note: 'visible' }];
  const hidden = searchJsonTablePreview(
    rows,
    { search: 'hidden-token', caseSensitive: false, regexp: false, wholeWord: false },
    searchContext({ '': { sorting: [], columnFilters: {}, columnVisibility: { secret: false } } }),
  );
  assert.equal(hidden.hits.length, 0);
  const invalid = searchJsonTablePreview(
    rows,
    { search: '(', caseSensitive: false, regexp: true, wholeWord: false },
    searchContext(),
  );
  assert.deepEqual(invalid, { hits: [], capped: false });
});

test('查找命中超过 1000 时截断', () => {
  const rows = Array.from({ length: 1001 }, () => ({ v: 'x' }));
  const result = searchJsonTablePreview(
    rows,
    { search: 'x', caseSensitive: false, regexp: false, wholeWord: false },
    searchContext(),
  );
  assert.equal(result.hits.length, 1000);
  assert.equal(result.capped, true);
});

test('同一单元格的多个命中片段可以切段，当前命中单独标记', () => {
  const segments = splitSearchHighlights('ababa', [
    { from: 2, to: 4, active: false },
    { from: 0, to: 2, active: true },
  ]);
  assert.deepEqual(segments, [
    { text: 'ab', match: true, active: true },
    { text: 'ab', match: true, active: false },
    { text: 'a', match: false, active: false },
  ]);
});

test('列头圆点覆盖排序、筛选、非 none 时间格式和已展平字段', () => {
  assert.equal(
    jsonTableColumnHasSettings(
      'name',
      'name',
      undefined,
      emptyLayer({ sorting: [{ id: 'name', desc: false }] }),
    ),
    true,
  );
  assert.equal(
    jsonTableColumnHasSettings(
      'name',
      'name',
      undefined,
      emptyLayer({ columnFilters: { name: { kind: 'contains', query: 'a' } } }),
    ),
    true,
  );
  assert.equal(
    jsonTableColumnHasSettings(
      'name',
      'name',
      undefined,
      emptyLayer({ columnTimeFormats: { name: 'unix-ms' } }),
    ),
    true,
  );
  assert.equal(
    jsonTableColumnHasSettings(
      'name',
      'name',
      undefined,
      emptyLayer({ columnTimeFormats: { name: 'none' } }),
    ),
    false,
  );
  assert.equal(
    jsonTableColumnHasSettings(
      'Alice',
      'Alice',
      'members',
      emptyLayer({ flattenedFields: new Set(['members']) }),
    ),
    true,
  );
  assert.equal(
    jsonTableColumnHasSettings(
      'name',
      'name',
      undefined,
      emptyLayer({ flattenedFields: new Set(['name']) }),
    ),
    false,
  );
});
