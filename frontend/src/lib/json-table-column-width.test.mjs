import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jsonTableCellDisplayText } from './json-table-filter.ts';
import {
  JSON_TABLE_CELL_PADDING_INLINE_PX,
  JSON_TABLE_COLUMN_MAX_PX,
  JSON_TABLE_COLUMN_MIN_PX,
  JSON_TABLE_MEASURE_FONT_MONO_FALLBACK,
  clampJsonTableManualColumnWidth,
  collectJsonTableColumnWidths,
  jsonTableColumnHeaderChromeContentPx,
  jsonTableHeaderMeasureFontFallback,
  jsonTableMeasureFontFallback,
  measureJsonTableTextWidth,
  resolveJsonTableHeaderMeasureFont,
  resolveJsonTableMeasureFont,
} from './json-table-column-width.ts';

const measured = [];
const font = '16px monospace';
const headerChromeNoDot = jsonTableColumnHeaderChromeContentPx(false);
const headerChromeWithDot = jsonTableColumnHeaderChromeContentPx(true);

globalThis.document = {
  createElement() {
    return {
      getContext() {
        return {
          font: '',
          measureText(text) {
            measured.push(text);
            if (text === 'wide') return { width: 1000 };
            return { width: text.length * 10 };
          },
        };
      },
    };
  },
};

function resetMeasured() {
  measured.length = 0;
}

function collect(rows, columns, timeFormatForColumn = () => 'none') {
  resetMeasured();
  return collectJsonTableColumnWidths({
    rows,
    columns,
    timeFormatForColumn,
    t: (key) => key,
    font,
  });
}

test('手动列宽只保留表头按钮与状态点放得下的下限，不设上限', () => {
  const expectedMin = headerChromeWithDot + JSON_TABLE_CELL_PADDING_INLINE_PX * 2;
  assert.equal(JSON_TABLE_COLUMN_MIN_PX, expectedMin);
  assert.equal(clampJsonTableManualColumnWidth(10), expectedMin);
  assert.equal(clampJsonTableManualColumnWidth(expectedMin + 0.4), expectedMin);
  assert.equal(clampJsonTableManualColumnWidth(800.6), 801);
  assert.equal(clampJsonTableManualColumnWidth(JSON_TABLE_COLUMN_MAX_PX + 400), 720);
  assert.equal(clampJsonTableManualColumnWidth(Number.NaN), expectedMin);
  assert.equal(clampJsonTableManualColumnWidth(Number.POSITIVE_INFINITY), expectedMin);
});

test('短列取最宽文本，并加上左右内边距', () => {
  const widths = collect(
    [{ n: 'a' }, { n: 'abcd' }, { n: 'bb' }],
    [{ kind: 'field', field: 'n' }],
  );
  const body = 4 * 10;
  const content = Math.max(body, 1 * 10 + headerChromeNoDot);
  assert.equal(widths.n, content + 16);
  assert.ok(widths.n < JSON_TABLE_COLUMN_MAX_PX);
});

test('长文本不测量，列宽直接到 320', () => {
  const long = 'x'.repeat(80);
  const widths = collect(
    [{ n: 'ab' }, { n: long }],
    [{ kind: 'field', field: 'n' }],
  );
  assert.equal(widths.n, JSON_TABLE_COLUMN_MAX_PX);
  assert.equal(measured.includes(long), false);
  assert.equal(measured.includes('ab'), true);
});

test('测量结果本身超过内容区时也夹到 320', () => {
  const widths = collect([{ n: 'wide' }], [{ kind: 'field', field: 'n' }]);
  assert.equal(widths.n, JSON_TABLE_COLUMN_MAX_PX);
  assert.deepEqual(measured.toSorted(), ['n', 'wide'].toSorted());
});

test('表头比单元格更宽时取表头', () => {
  const widths = collect([{ abcd: 'a' }], [{ kind: 'field', field: 'abcd' }]);
  const content = Math.max(1 * 10, 4 * 10 + headerChromeNoDot);
  assert.equal(widths.abcd, content + 16);
  assert.deepEqual(measured.toSorted(), ['abcd', 'a'].toSorted());
});

test('窄列宽度计入表头筛选排序控件，避免控件被截断', () => {
  const chrome = jsonTableColumnHeaderChromeContentPx(false);
  assert.equal(chrome, 52);
  const widths = collect(
    [{ id: '1' }, { id: '2' }],
    [{ kind: 'field', field: 'id' }],
    () => 'none',
  );
  const headerBody = 2 * 10;
  assert.equal(widths.id, headerBody + chrome + 16);
});

test('有状态点时表头 chrome 更宽', () => {
  const withDot = jsonTableColumnHeaderChromeContentPx(true);
  assert.equal(withDot, jsonTableColumnHeaderChromeContentPx(false) + 10);
  resetMeasured();
  const widths = collectJsonTableColumnWidths({
    rows: [{ id: '1' }],
    columns: [{ kind: 'field', field: 'id' }],
    timeFormatForColumn: () => 'none',
    columnHasSettings: () => true,
    t: (key) => key,
    font,
  });
  assert.equal(widths.id, 2 * 10 + withDot + 16);
});

test('相同文本只测量一次', () => {
  collect(
    [{ col: 'repeat' }, { col: 'repeat' }, { col: 'repeat' }],
    [{ kind: 'field', field: 'col' }],
  );
  assert.deepEqual(measured.toSorted(), ['col', 'repeat'].toSorted());
});

test('空列不报错，宽度至少容纳表头控件', () => {
  const widths = collect([{ '': '' }, { '': { nested: true } }], [{ kind: 'field', field: '' }]);
  assert.equal(widths[''], headerChromeNoDot + 16);
  assert.deepEqual(measured, []);
});

test('同一输入连续测量结果稳定', () => {
  const rows = [{ n: 'ab' }, { n: 'abcd' }, { n: 'ab' }];
  const columns = [{ kind: 'field', field: 'n' }];
  const first = collect(rows, columns);
  const second = collect(rows, columns);
  assert.deepEqual(first, second);
  const content = Math.max(4 * 10, 1 * 10 + headerChromeNoDot);
  assert.equal(first.n, content + 16);
});

test('时间格式按展示文本测量，而不是原始值', () => {
  const raw = 1700000000000;
  const display = jsonTableCellDisplayText(raw, 'created_at', 'datetime', (key) => key);
  assert.notEqual(display, String(raw));
  const widths = collect([{ created_at: raw }], [{ kind: 'field', field: 'created_at' }], () => 'datetime');
  assert.equal(measured.includes(display), true);
  assert.equal(measured.includes(String(raw)), false);
  assert.equal(widths.created_at, display.length * 10 + 16);
});

test('measureJsonTableTextWidth 使用 canvas 测量', () => {
  resetMeasured();
  assert.equal(measureJsonTableTextWidth('ab', font), 20);
  assert.deepEqual(measured, ['ab']);
});

test('resolveJsonTableMeasureFont 无表格时回退为 code-editor 字号 + 明确等宽栈', () => {
  const previousGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (el) => ({
    font: '',
    getPropertyValue(name) {
      if (name === '--code-editor-font-size') return '18px';
      return '';
    },
  });
  try {
    assert.equal(
      resolveJsonTableMeasureFont(null),
      jsonTableMeasureFontFallback('18px'),
    );
    assert.equal(
      jsonTableMeasureFontFallback('18px'),
      `18px ${JSON_TABLE_MEASURE_FONT_MONO_FALLBACK}`,
    );
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});

test('表头字段名按 headerFont 计宽，单元格文本仍按 font', () => {
  const previousCreateElement = globalThis.document.createElement;
  const headerFont = '500 14px sans-serif';
  globalThis.document.createElement = () => ({
    getContext() {
      return {
        font: '',
        measureText(text) {
          measured.push(text);
          const px = String(this.font).includes('sans-serif') ? 8 : 10;
          return { width: text.length * px };
        },
      };
    },
  });
  try {
    resetMeasured();
    const widths = collectJsonTableColumnWidths({
      rows: [{ name: 'abcd' }],
      columns: [{ kind: 'field', field: 'name' }],
      timeFormatForColumn: () => 'none',
      t: (key) => key,
      font,
      headerFont,
    });
    const body = 4 * 10;
    const headerLabel = 4 * 8 + headerChromeNoDot;
    assert.equal(widths.name, Math.max(body, headerLabel) + 16);
    assert.equal(measured.includes('name'), true);
    assert.equal(measured.includes('abcd'), true);
  } finally {
    globalThis.document.createElement = previousCreateElement;
    resetMeasured();
  }
});

test('resolveJsonTableHeaderMeasureFont 无 thead th 时回退为 14px sans', () => {
  const previousGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({
    font: '',
    getPropertyValue: () => '',
  });
  try {
    assert.equal(resolveJsonTableHeaderMeasureFont(null), '500 14px sans-serif');
    assert.equal(jsonTableHeaderMeasureFontFallback(), '500 14px sans-serif');
    const table = { querySelector: () => null };
    assert.equal(resolveJsonTableHeaderMeasureFont(table), '500 14px sans-serif');
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});

test('resolveJsonTableHeaderMeasureFont 能读到根节点 font-family 时用它', () => {
  const previousGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({
    font: '',
    fontFamily: 'Inter, sans-serif',
    getPropertyValue: () => '',
  });
  try {
    assert.equal(jsonTableHeaderMeasureFontFallback(), '500 14px Inter, sans-serif');
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});

test('resolveJsonTableHeaderMeasureFont 优先读取 thead th 的 computed font', () => {
  const previousGetComputedStyle = globalThis.getComputedStyle;
  const thFont = '500 14px Inter, sans-serif';
  const table = {
    querySelector(selector) {
      return selector === 'thead th' ? { tag: 'th' } : null;
    },
  };
  globalThis.getComputedStyle = (el) => {
    if (el?.tag === 'th') return { font: `  ${thFont}  `, getPropertyValue: () => '' };
    return { font: '16px monospace', fontFamily: 'monospace', getPropertyValue: () => '' };
  };
  try {
    assert.equal(resolveJsonTableHeaderMeasureFont(table), thFont);
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});

test('resolveJsonTableMeasureFont 优先读取已挂载表格 tbody td 的 computed font', () => {
  const previousGetComputedStyle = globalThis.getComputedStyle;
  const tdFont = '16px "SF Mono", Menlo, monospace';
  const table = {
    querySelector(selector) {
      return selector === 'tbody td' ? { tag: 'td' } : null;
    },
  };
  globalThis.getComputedStyle = (el) => {
    if (el?.tag === 'td') return { font: tdFont, getPropertyValue: () => '' };
    return { font: '14px sans-serif', getPropertyValue: () => '' };
  };
  try {
    assert.equal(resolveJsonTableMeasureFont(table), tdFont);
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});
