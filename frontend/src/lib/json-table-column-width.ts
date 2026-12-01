import { jsonTableCellDisplayText } from './json-table-filter.ts';
import { getJsonTableCellValue, type JsonTableColumnPlan } from './json-table-pivot.ts';
import type { JsonTimeFormat } from './json-time-format.ts';

/** 列总宽上限（含左右内边距）。 */
export const JSON_TABLE_COLUMN_MAX_PX = 320;
/** 单元格单侧水平内边距，与 `.json-table-data` 的 padding-inline 一致。 */
export const JSON_TABLE_CELL_PADDING_INLINE_PX = 8;
/** 内容区上限：320 − 8 − 8。 */
export const JSON_TABLE_COLUMN_CONTENT_MAX_PX =
  JSON_TABLE_COLUMN_MAX_PX - JSON_TABLE_CELL_PADDING_INLINE_PX * 2;

/**
 * 相对字号的窄字符下限。等宽字形通常宽于半个字号；
 * 只有「半字号 × 字数」也已经超过内容区时，才认定必然超限并跳过测量。
 * 更短的文本一律测量后再夹到上限，因此实际超限的文本不会被算窄。
 * 不能把每字符估值设得大于真实字形，否则十几字的普通值会被提前打成 320px。
 */
const NARROW_CHAR_EM = 0.5;

/** 表头筛选 / 排序 icon-xs 按钮宽（tailwind size-6）。 */
const JSON_TABLE_HEADER_FILTER_SORT_BUTTON_PX = 24;
/** `.json-table-header` 与表头名称行 `gap-1`。 */
const JSON_TABLE_HEADER_GAP_PX = 4;
/** 状态点 `size-1.5` 与名称行同 gap。 */
const JSON_TABLE_HEADER_DOT_PX = 6;

export type CollectJsonTableColumnWidthsInput = {
  rows: readonly Record<string, unknown>[];
  columns: readonly JsonTableColumnPlan[];
  timeFormatForColumn: (column: JsonTableColumnPlan) => JsonTimeFormat;
  t: (key: string) => string;
  font: string;
  /** 表头是否显示时间格式 / 展平状态点（与 `jsonTableColumnHasSettings` 一致）。 */
  columnHasSettings?: (column: JsonTableColumnPlan) => boolean;
};

function columnId(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.header;
}

function columnHeaderLabel(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.header;
}

function columnFieldKey(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.fieldKey;
}

function fontSizePx(font: string): number {
  const matched = /(\d+(?:\.\d+)?)px/i.exec(font);
  if (!matched) return 16;
  const size = Number(matched[1]);
  return Number.isFinite(size) && size > 0 ? size : 16;
}

function textCertainlyExceedsContent(text: string, font: string): boolean {
  const narrowCharPx = Math.max(1, fontSizePx(font) * NARROW_CHAR_EM);
  return text.length * narrowCharPx >= JSON_TABLE_COLUMN_CONTENT_MAX_PX;
}

/**
 * 与 `.json-table-data tbody td` 在无自定义 --font-mono 时的等宽回退一致。
 * 不使用未定义的 `--font-mono`（index.css 仅为自引用 var）。
 */
export const JSON_TABLE_MEASURE_FONT_MONO_FALLBACK =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

/** 无 DOM / 无表格时的完整 canvas font 字符串格式：`{size}px {family}`。 */
export function jsonTableMeasureFontFallback(size = '16px'): string {
  return `${size} ${JSON_TABLE_MEASURE_FONT_MONO_FALLBACK}`;
}

/**
 * 读取表格单元格测量用字体（与 tbody td 实际渲染一致）。
 * 优先在已挂载的 `table.json-table-data` 上取计算样式：有数据行时用首个 `tbody td`（含 code-editor 字号），否则用 table。
 */
export function resolveJsonTableMeasureFont(tableEl?: HTMLTableElement | null): string {
  if (typeof document === 'undefined') return jsonTableMeasureFontFallback();

  if (tableEl) {
    const probe = tableEl.querySelector('tbody td') ?? tableEl;
    const font = getComputedStyle(probe).font;
    if (font.trim()) return font;
  }

  const rootStyle = getComputedStyle(document.documentElement);
  const size = rootStyle.getPropertyValue('--code-editor-font-size').trim() || '16px';
  return jsonTableMeasureFontFallback(size);
}

function canvasContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  try {
    return canvas.getContext('2d');
  } catch {
    return null;
  }
}

export function jsonTableColumnHeaderChromeContentPx(columnHasDot: boolean): number {
  let width =
    JSON_TABLE_HEADER_FILTER_SORT_BUTTON_PX * 2 + JSON_TABLE_HEADER_GAP_PX;
  if (columnHasDot) {
    width += JSON_TABLE_HEADER_DOT_PX + JSON_TABLE_HEADER_GAP_PX;
  }
  return width;
}

/** 用离屏 canvas 测量单行文本宽度，不读取表格 DOM。 */
export function measureJsonTableTextWidth(text: string, font: string): number {
  const context = canvasContext();
  if (!context) return 0;
  context.font = font;
  const width = context.measureText(text).width;
  return Number.isFinite(width) ? width : 0;
}

function columnContentWidth(
  texts: ReadonlySet<string>,
  font: string,
  measure: (text: string) => number,
): number {
  let content = 0;
  for (const text of texts) {
    if (textCertainlyExceedsContent(text, font)) return JSON_TABLE_COLUMN_CONTENT_MAX_PX;
    const raw = measure(text);
    if (!Number.isFinite(raw)) continue;
    const width = Math.ceil(raw);
    if (width > content) content = width;
  }
  if (content < 0) return 0;
  if (content > JSON_TABLE_COLUMN_CONTENT_MAX_PX) return JSON_TABLE_COLUMN_CONTENT_MAX_PX;
  return content;
}

/**
 * 按全量行测量每列宽度。只看当前表的展示文本和表头字段名，容器单元格的展示文本为空，不参与。
 * 不读取筛选、排序后的行，也不扫描已渲染 DOM。
 */
export function collectJsonTableColumnWidths(
  input: CollectJsonTableColumnWidthsInput,
): Record<string, number> {
  const { rows, columns, timeFormatForColumn, t, font, columnHasSettings } = input;
  const context = canvasContext();
  const measure = (text: string) => {
    if (!context) return 0;
    context.font = font;
    const width = context.measureText(text).width;
    return Number.isFinite(width) ? width : 0;
  };
  const widths: Record<string, number> = {};
  for (const column of columns) {
    const texts = new Set<string>();
    const headerLabel = columnHeaderLabel(column);
    const fieldKey = columnFieldKey(column);
    const timeFormat = timeFormatForColumn(column);
    for (const row of rows) {
      const text = jsonTableCellDisplayText(
        getJsonTableCellValue(row, column),
        fieldKey,
        timeFormat,
        t,
      );
      if (text) texts.add(text);
    }
    const bodyContent = columnContentWidth(texts, font, measure);
    const headerLabelContent = headerLabel ? Math.ceil(measure(headerLabel)) : 0;
    const hasDot = columnHasSettings?.(column) ?? false;
    const headerChrome = jsonTableColumnHeaderChromeContentPx(hasDot);
    const content = Math.max(bodyContent, headerLabelContent + headerChrome);
    widths[columnId(column)] = Math.min(
      JSON_TABLE_COLUMN_MAX_PX,
      content + JSON_TABLE_CELL_PADDING_INLINE_PX * 2,
    );
  }
  return widths;
}
