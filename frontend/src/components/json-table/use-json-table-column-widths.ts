import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import {
  JSON_TABLE_CELL_PADDING_INLINE_PX,
  JSON_TABLE_COLUMN_MIN_PX,
  clampJsonTableManualColumnWidth,
  collectJsonTableColumnWidths,
  jsonTableHeaderMeasureFontFallback,
  resolveJsonTableHeaderMeasureFont,
  resolveJsonTableMeasureFont,
} from '../../lib/json-table-column-width';
import type { JsonTableColumnPlan } from '../../lib/json-table-pivot';
import type { JsonTimeFormat } from '../../lib/json-time-format';
import {
  jsonTableColumnHasSettings,
  type createJsonTableLayerStore,
  type JsonTableLayerSnapshot,
} from './json-table-layer-store';

export const JSON_TABLE_COLUMN_RESIZE_STEP_PX = 16;

type JsonTableColumnResizeDrag = {
  columnId: string;
  x: number;
  width: number;
  latestWidth: number;
  startedAsManual: boolean;
};

function jsonTableColumnWidthStyle(width: number, manual: boolean): CSSProperties {
  const style: CSSProperties = {
    width,
    minWidth: width,
    maxWidth: width,
  };
  if (!manual) return style;
  const contentMax = Math.max(0, width - JSON_TABLE_CELL_PADDING_INLINE_PX * 2);
  return {
    ...style,
    '--json-table-col-content-max': `${contentMax}px`,
  } as CSSProperties;
}

function jsonTableColumnDomIndex(table: HTMLTableElement, columnId: string): number {
  const headRow = table.tHead?.rows[0];
  if (!headRow) return -1;
  for (let i = 0; i < headRow.cells.length; i += 1) {
    if (headRow.cells[i]!.dataset.columnId === columnId) return i;
  }
  return -1;
}

function applyJsonTableColumnWidthDom(
  table: HTMLTableElement,
  colIndex: number,
  width: number,
  manual: boolean,
) {
  if (colIndex < 0) return;
  const style = jsonTableColumnWidthStyle(width, manual);
  const widthPx = `${width}px`;
  const contentMax =
    manual && typeof style['--json-table-col-content-max'] === 'string'
      ? style['--json-table-col-content-max']
      : null;
  for (const row of table.rows) {
    const cell = row.cells[colIndex];
    if (!cell) continue;
    cell.style.width = widthPx;
    cell.style.minWidth = widthPx;
    cell.style.maxWidth = widthPx;
    if (contentMax) cell.style.setProperty('--json-table-col-content-max', contentMax);
    else cell.style.removeProperty('--json-table-col-content-max');
  }
}

type UseJsonTableColumnWidthsOptions = {
  rows: Record<string, unknown>[];
  columnPlan: JsonTableColumnPlan[];
  tablePath: string;
  layerStore: ReturnType<typeof createJsonTableLayerStore>;
  layerSnapshot: JsonTableLayerSnapshot;
  viewport: HTMLElement | null;
  tableElRef: RefObject<HTMLTableElement | null>;
  timeForColumn: (columnId: string, fieldKey: string | undefined) => JsonTimeFormat;
  t: (key: string, options?: Record<string, unknown>) => string;
};

/** 管理列宽自动测量、字体同步、手动列宽及拖拽调整。 */
export function useJsonTableColumnWidths({
  rows,
  columnPlan,
  tablePath,
  layerStore,
  layerSnapshot,
  viewport,
  tableElRef,
  timeForColumn,
  t,
}: UseJsonTableColumnWidthsOptions) {
  const [tableMeasureFont, setTableMeasureFont] = useState(() =>
    typeof document !== 'undefined' ? resolveJsonTableMeasureFont() : '16px monospace',
  );
  const [headerMeasureFont, setHeaderMeasureFont] = useState(() =>
    typeof document !== 'undefined'
      ? resolveJsonTableHeaderMeasureFont()
      : jsonTableHeaderMeasureFontFallback(),
  );

  const syncTableMeasureFont = useCallback(() => {
    const table = tableElRef.current;
    setTableMeasureFont((prev) => {
      const next = resolveJsonTableMeasureFont(table);
      return prev === next ? prev : next;
    });
    setHeaderMeasureFont((prev) => {
      const next = resolveJsonTableHeaderMeasureFont(table);
      return prev === next ? prev : next;
    });
  }, [tableElRef]);

  const bindTableMeasureRef = useCallback(
    (wrap: HTMLDivElement | null) => {
      tableElRef.current =
        wrap?.querySelector<HTMLTableElement>('[data-slot="table"].json-table-data') ?? null;
      if (tableElRef.current) syncTableMeasureFont();
    },
    [syncTableMeasureFont, tableElRef],
  );

  useLayoutEffect(() => {
    syncTableMeasureFont();
  }, [syncTableMeasureFont, rows.length, columnPlan.length]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new MutationObserver(() => syncTableMeasureFont());
    observer.observe(root, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [syncTableMeasureFont]);

  const columnWidths = useMemo(
    () =>
      collectJsonTableColumnWidths({
        rows,
        columns: columnPlan,
        timeFormatForColumn: (column) =>
          timeForColumn(
            column.kind === 'field' ? column.field : column.header,
            column.kind === 'field' ? column.field : column.fieldKey,
          ),
        columnHasSettings: (column) =>
          jsonTableColumnHasSettings(
            column.kind === 'field' ? column.field : column.header,
            column.kind === 'field' ? column.field : column.fieldKey,
            column.kind === 'pivot' ? column.arrayField : undefined,
            layerSnapshot,
          ),
        t,
        font: tableMeasureFont,
        headerFont: headerMeasureFont,
      }),
    [
      columnPlan,
      headerMeasureFont,
      layerSnapshot.columnTimeFormats,
      layerSnapshot.flattenedFields,
      rows,
      t,
      timeForColumn,
      tableMeasureFont,
    ],
  );

  const manualWidths = layerSnapshot.columnManualWidths ?? {};
  const resizeDrag = useRef<JsonTableColumnResizeDrag | null>(null);

  const setResizeScrollbarsHidden = useCallback(
    (hidden: boolean) => {
      viewport
        ?.closest<HTMLElement>('[data-overlayscrollbars~="host"]')
        ?.classList.toggle('json-table-column-resizing', hidden);
    },
    [viewport],
  );
  useEffect(() => () => setResizeScrollbarsHidden(false), [setResizeScrollbarsHidden]);

  const setColumnManualWidth = useCallback(
    (columnId: string, width: number | null) => {
      const next = { ...(layerStore.getLayer(tablePath).columnManualWidths ?? {}) };
      if (width == null) {
        if (next[columnId] == null) return;
        delete next[columnId];
      } else {
        const clamped = clampJsonTableManualColumnWidth(width);
        if (next[columnId] === clamped) return;
        next[columnId] = clamped;
      }
      layerStore.updateLayer(tablePath, { columnManualWidths: next });
    },
    [layerStore, tablePath],
  );

  const syncColumnWidthDom = useCallback(
    (columnId: string, width: number, manual: boolean) => {
      const table = tableElRef.current;
      if (!table) return;
      applyJsonTableColumnWidthDom(
        table,
        jsonTableColumnDomIndex(table, columnId),
        width,
        manual,
      );
    },
    [tableElRef],
  );

  const revertColumnWidthDom = useCallback(
    (columnId: string) => {
      const manual = manualWidths[columnId] != null;
      const stored = manualWidths[columnId];
      const width =
        stored != null
          ? clampJsonTableManualColumnWidth(stored)
          : (columnWidths[columnId] ?? JSON_TABLE_COLUMN_MIN_PX);
      syncColumnWidthDom(columnId, width, manual);
    },
    [columnWidths, manualWidths, syncColumnWidthDom],
  );

  const startColumnResize = useCallback(
    (columnId: string, clientX: number, effectiveWidth: number, startedAsManual: boolean) => {
      setResizeScrollbarsHidden(true);
      resizeDrag.current = {
        columnId,
        x: clientX,
        width: effectiveWidth,
        latestWidth: effectiveWidth,
        startedAsManual,
      };
    },
    [setResizeScrollbarsHidden],
  );

  const moveColumnResize = useCallback(
    (columnId: string, colIndex: number, clientX: number): number | null => {
      const start = resizeDrag.current;
      if (!start || start.columnId !== columnId) return null;
      const nextWidth = clampJsonTableManualColumnWidth(start.width + clientX - start.x);
      if (nextWidth === start.latestWidth) return null;
      start.latestWidth = nextWidth;
      const table = tableElRef.current;
      if (table) {
        applyJsonTableColumnWidthDom(table, colIndex, nextWidth, true);
      }
      return nextWidth;
    },
    [tableElRef],
  );

  const finishColumnResize = useCallback(
    (columnId: string): boolean => {
      const drag = resizeDrag.current;
      if (!drag || drag.columnId !== columnId) return false;
      const finalWidth = drag.latestWidth;
      resizeDrag.current = null;
      setResizeScrollbarsHidden(false);
      if (!drag.startedAsManual && finalWidth === drag.width) {
        revertColumnWidthDom(columnId);
        return true;
      }
      setColumnManualWidth(columnId, finalWidth);
      return true;
    },
    [revertColumnWidthDom, setColumnManualWidth, setResizeScrollbarsHidden],
  );

  const cancelColumnResize = useCallback(
    (columnId: string) => {
      if (resizeDrag.current?.columnId !== columnId) return;
      resizeDrag.current = null;
      setResizeScrollbarsHidden(false);
      revertColumnWidthDom(columnId);
    },
    [revertColumnWidthDom, setResizeScrollbarsHidden],
  );

  const resetColumnWidth = useCallback(
    (columnId: string) => {
      resizeDrag.current = null;
      setResizeScrollbarsHidden(false);
      setColumnManualWidth(columnId, null);
    },
    [setColumnManualWidth, setResizeScrollbarsHidden],
  );

  const resolveColumnWidth = useCallback(
    (columnId: string): number => {
      const drag = resizeDrag.current;
      if (drag?.columnId === columnId) return drag.latestWidth;
      const manual = manualWidths[columnId];
      if (manual != null) return clampJsonTableManualColumnWidth(manual);
      return columnWidths[columnId] ?? JSON_TABLE_COLUMN_MIN_PX;
    },
    [columnWidths, manualWidths],
  );

  const columnWidthStyle = useCallback(
    (columnId: string): CSSProperties | undefined => {
      const drag = resizeDrag.current;
      if (drag?.columnId === columnId) {
        return jsonTableColumnWidthStyle(drag.latestWidth, true);
      }
      const manual = manualWidths[columnId];
      const width =
        manual != null ? clampJsonTableManualColumnWidth(manual) : columnWidths[columnId];
      if (width == null) return undefined;
      return jsonTableColumnWidthStyle(width, manual != null);
    },
    [columnWidths, manualWidths],
  );

  return {
    bindTableMeasureRef,
    manualWidths,
    resolveColumnWidth,
    columnWidthStyle,
    setColumnManualWidth,
    startColumnResize,
    moveColumnResize,
    finishColumnResize,
    cancelColumnResize,
    resetColumnWidth,
  };
}
