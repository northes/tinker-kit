import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jsonTableCellDisplayText } from './json-table-filter.ts';
import {
  JSON_TABLE_COLUMN_MAX_PX,
  JSON_TABLE_MEASURE_FONT_MONO_FALLBACK,
  collectJsonTableColumnWidths,
  jsonTableMeasureFontFallback,
  measureJsonTableTextWidth,
  resolveJsonTableMeasureFont,
} from './json-table-column-width.ts';

const measured = [];
const font = '16px monospace';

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

test('短列取最宽文本，并加上左右内边距', () => {
  const widths = collect(
    [{ n: 'a' }, { n: 'abcd' }, { n: 'bb' }],
    [{ kind: 'field', field: 'n' }],
  );
  assert.equal(widths.n, 4 * 10 + 16);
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
  assert.deepEqual(measured, ['n', 'wide']);
});

test('表头比单元格更宽时取表头', () => {
  const widths = collect([{ abcd: 'a' }], [{ kind: 'field', field: 'abcd' }]);
  assert.equal(widths.abcd, 4 * 10 + 16);
  assert.deepEqual(measured, ['abcd', 'a']);
});

test('相同文本只测量一次', () => {
  collect(
    [{ col: 'repeat' }, { col: 'repeat' }, { col: 'repeat' }],
    [{ kind: 'field', field: 'col' }],
  );
  assert.deepEqual(measured, ['col', 'repeat']);
});

test('空列不报错，宽度只含内边距', () => {
  const widths = collect([{ '': '' }, { '': { nested: true } }], [{ kind: 'field', field: '' }]);
  assert.equal(widths[''], 16);
  assert.deepEqual(measured, []);
});

test('同一输入连续测量结果稳定', () => {
  const rows = [{ n: 'ab' }, { n: 'abcd' }, { n: 'ab' }];
  const columns = [{ kind: 'field', field: 'n' }];
  const first = collect(rows, columns);
  const second = collect(rows, columns);
  assert.deepEqual(first, second);
  assert.equal(first.n, 4 * 10 + 16);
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
