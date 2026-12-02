import {
  flexRender,
  getCoreRowModel,
  getFacetedRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type Column,
  type ColumnDef,
  type ColumnFiltersState,
  type Row,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { CaretDown, CaretUp, CaretUpDown, Funnel } from '@phosphor-icons/react';
import { measureElement, observeElementOffset, useVirtualizer } from '@tanstack/react-virtual';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  useSyncExternalStore,
} from 'react';
import { jsonTableChildPath } from '../../lib/json-table-expansion';
import {
  canPivotJsonTableField,
  getJsonTableCellValue,
  jsonTableNumericColumnKeys,
  planJsonTableColumns,
  type JsonTableColumnPlan,
} from '../../lib/json-table-pivot';
import {
  collectJsonTableDisplayValues,
  collectJsonTableValueCounts,
  jsonTableFilterTest,
  type JsonTableColumnFilterState,
  type JsonTableValueFilter,
} from '../../lib/json-table-filter';
import { JSON_TIME_FORMATS, type JsonTimeFormat } from '../../lib/json-time-format';
import { isJsonTableTimeFieldKey } from '../../lib/json-table-time-field';
import { jsonTableSortingFn, jsonTableSortableValue } from '../../lib/json-table-sort';
import {
  JSON_TABLE_CELL_PADDING_INLINE_PX,
  JSON_TABLE_COLUMN_MIN_PX,
  clampJsonTableManualColumnWidth,
  collectJsonTableColumnWidths,
  jsonTableHeaderMeasureFontFallback,
  resolveJsonTableHeaderMeasureFont,
  resolveJsonTableMeasureFont,
} from '../../lib/json-table-column-width';

import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '../ui/context-menu';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '../ui/popover';
import { ScrollArea } from '../ui/scroll-area';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { jsonTableColumnHasSettings } from './json-table-layer-store';
import { useJsonTablePreviewContext } from './json-table-context';
import { JsonTableValueCell } from './JsonTableValueCell';

type Props = {
  rows: Record<string, unknown>[];
  tablePath: string;
  stickyHeader: boolean;
};

const JSON_TABLE_COLUMN_RESIZE_STEP_PX = 16;

function columnPlanId(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.header;
}

function jsonTableColumnWidthStyle(
  width: number,
  manual: boolean,
): CSSProperties {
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

type JsonTableColumnResizeDrag = {
  columnId: string;
  x: number;
  width: number;
  latestWidth: number;
  startedAsManual: boolean;
};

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

function filterStateToTanStack(state: JsonTableColumnFilterState): ColumnFiltersState {
  return Object.entries(state).map(([id, value]) => ({ id, value }));
}

function tanStackToFilterState(filters: ColumnFiltersState): JsonTableColumnFilterState {
  const out: JsonTableColumnFilterState = {};
  for (const entry of filters) {
    if (entry.value) out[entry.id] = entry.value as JsonTableValueFilter;
  }
  return out;
}

const JSON_TABLE_ROW_ESTIMATE = 36;

const observeJsonTableOffset: typeof observeElementOffset<HTMLElement> = (instance, onOffset) => {
  const viewport = instance.scrollElement;
  if (!viewport) return;
  return observeElementOffset(instance, (offset, isScrolling) => {
    // 弹性偏移超过底部时不能交给虚拟列表。滚动中不限幅的话，库会自己把 scrollTop 写回合法范围，惯性会被打断。
    const maxOffset = viewport.scrollHeight - viewport.clientHeight;
    onOffset(Math.max(0, Math.min(offset, maxOffset)), isScrolling);
  });
};

const measureJsonTableRow: typeof measureElement<HTMLElement> = (element, entry, instance) => {
  const measured = measureElement(element, entry, instance);
  // 表格行在布局完成前可能报告 0 高。把它当成行高会让滚动位置按估算高度往回退。
  if (measured > 0) return measured;
  const index = instance.indexFromElement(element);
  if (index < 0) return JSON_TABLE_ROW_ESTIMATE;
  return instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? JSON_TABLE_ROW_ESTIMATE;
};

/** 滚动只更新这里。虚拟列表的 setState 不能让表头菜单和 useReactTable 跟着重渲。 */
const JsonTableVirtualRows = memo(function JsonTableVirtualRows({
  rows,
  colSpan,
  viewport,
  tablePath,
  scrollMargin,
  adjustScroll,
  registerTableScroller,
}: {
  rows: Row<Record<string, unknown>>[];
  colSpan: number;
  viewport: HTMLElement | null;
  tablePath: string;
  scrollMargin: number;
  adjustScroll: boolean;
  registerTableScroller: (tablePath: string, scrollToRow: (rowIndex: number) => void) => () => void;
}) {
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport,
    observeElementOffset: observeJsonTableOffset,
    measureElement: measureJsonTableRow,
    estimateSize: () => JSON_TABLE_ROW_ESTIMATE,
    overscan: 8,
    scrollMargin,
    getItemKey: (index) => rows[index]?.id ?? index,
    ...(adjustScroll ? {} : { shouldAdjustScrollPositionOnItemSizeChange: () => false }),
  });
  const virtualRows = virtualizer.getVirtualItems();
  const scrollOrigin = virtualizer.options.scrollMargin;
  const paddingTop = virtualRows.length > 0 ? Math.max(0, virtualRows[0]!.start - scrollOrigin) : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? Math.max(0, virtualizer.getTotalSize() - (virtualRows[virtualRows.length - 1]!.end - scrollOrigin))
      : 0;

  useEffect(
    () =>
      registerTableScroller(tablePath, (rowIndex) => {
        const visualIndex = rows.findIndex((row) => row.index === rowIndex);
        if (visualIndex < 0) return;
        virtualizer.scrollToIndex(visualIndex, { align: 'center' });
      }),
    [registerTableScroller, rows, tablePath, virtualizer],
  );

  return (
    <>
      {paddingTop > 0 ? (
        <tr aria-hidden>
          <td colSpan={colSpan} style={{ height: paddingTop, padding: 0 }} />
        </tr>
      ) : null}
      {virtualRows.map((virtualRow) => {
        const row = rows[virtualRow.index]!;
        const stripe = virtualRow.index % 2 === 1;
        return (
          <TableRow
            key={row.id}
            data-index={virtualRow.index}
            ref={virtualizer.measureElement}
            className={
              stripe
                ? '[&:not(:hover)>:is(td,th)]:bg-muted/30 [&:not(:hover)>:first-child]:rounded-l-md [&:not(:hover)>:last-child]:rounded-r-md'
                : undefined
            }
            data-row-index={row.index}
          >
            {row.getVisibleCells().map((cell) =>
              cell.column.id === '__rowIndex' ? (
                <TableCell key={cell.id} className="json-table-row-index-cell">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ) : (
                <Fragment key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </Fragment>
              ),
            )}
          </TableRow>
        );
      })}
      {paddingBottom > 0 ? (
        <tr aria-hidden>
          <td colSpan={colSpan} style={{ height: paddingBottom, padding: 0 }} />
        </tr>
      ) : null}
    </>
  );
});

function JsonTableFilterValues({
  column,
  rows,
  plan,
  fieldKey,
  timeFormat,
}: {
  column: Column<Record<string, unknown>>;
  rows: Props['rows'];
  plan: JsonTableColumnPlan;
  fieldKey: string | undefined;
  timeFormat: JsonTimeFormat;
}) {
  const { t } = useJsonTablePreviewContext();
  const [search, setSearch] = useState('');
  const searchLabel = t('jsonTool.tableFilterSearch');
  const emptyLabel = t('jsonTool.tableFilterEmptyValue');
  const query = search.trim().toLocaleLowerCase();
  const filter = column.getFilterValue() as JsonTableValueFilter | undefined;
  const selectedValues = new Set(filter?.kind === 'values' ? filter.values : []);
  const { displayValues, distinctValues } = useMemo(() => {
    const displayValues = collectJsonTableDisplayValues(
      rows.map((row) => getJsonTableCellValue(row, plan)),
      fieldKey,
      timeFormat,
      t,
    );
    const distinctValues = [...new Set(displayValues)].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'accent' }),
    );
    return { displayValues, distinctValues };
  }, [rows, plan, fieldKey, timeFormat, t]);

  // TanStack 已计算各列的匹配结果，列级候选行会忽略本列筛选。
  const facetedRows = column.getFacetedRowModel().rows;
  const totals = useMemo(() => {
    const counts = collectJsonTableValueCounts(
      displayValues,
      facetedRows.map((row) => row.index),
    );
    return new Map(counts.map(({ value, total }) => [value, total]));
  }, [displayValues, facetedRows]);
  const choices = useMemo(
    () => {
      if (!query) return distinctValues;
      return distinctValues.filter((value) =>
        (value || emptyLabel).toLocaleLowerCase().includes(query),
      );
    },
    [distinctValues, emptyLabel, query],
  );

  return (
    <>
      <Input
        type="search"
        value={search}
        aria-label={searchLabel}
        placeholder={searchLabel}
        className="h-7 text-xs"
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="json-table-filter-row mx-1 rounded-md bg-muted/50 text-xs text-muted-foreground">
        <span>{t('jsonTool.tableFilterValue')}</span>
        <span>{t('jsonTool.tableFilterCount')}</span>
      </div>
      {choices.length > 0 ? (
        <ScrollArea className="json-table-filter-list" options={{ overflow: { x: 'hidden' } }}>
          {choices.map((value) => {
            const label = value || emptyLabel;
            return (
              <label
                key={value}
                className="json-table-filter-row rounded-md text-xs even:bg-muted/30 hover:bg-muted/50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Checkbox
                    aria-label={label}
                    checked={selectedValues.has(value)}
                    onCheckedChange={(checked) => {
                      column.setFilterValue((previous: JsonTableValueFilter | undefined) => {
                        const values = new Set(previous?.kind === 'values' ? previous.values : []);
                        if (checked) values.add(value);
                        else values.delete(value);
                        return values.size > 0 ? { kind: 'values', values: [...values] } : undefined;
                      });
                    }}
                  />
                  <span className="truncate font-mono" title={label}>
                    {label}
                  </span>
                </span>
                <span className="tabular-nums text-muted-foreground">{totals.get(value) ?? 0}</span>
              </label>
            );
          })}
        </ScrollArea>
      ) : (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {t('jsonTool.tableFilterNoResults')}
        </p>
      )}
    </>
  );
}

export function JsonObjectArrayTable({ rows, tablePath, stickyHeader }: Props) {
  const { layerStore, viewport, registerTableScroller, t } = useJsonTablePreviewContext();

  const subscribeLayer = useCallback(
    (listener: () => void) => layerStore.subscribeTable(tablePath, listener),
    [layerStore, tablePath],
  );
  const layerSnapshot = useSyncExternalStore(subscribeLayer, () => layerStore.getLayer(tablePath));

  const flattenedFields = layerSnapshot.flattenedFields;
  const [openColumnId, setOpenColumnId] = useState<string | null>(null);

  const columnPlan = useMemo(
    () => planJsonTableColumns(rows, flattenedFields),
    [rows, flattenedFields],
  );
  const numericKeys = useMemo(
    () => jsonTableNumericColumnKeys(rows, columnPlan),
    [rows, columnPlan],
  );

  const tableElRef = useRef<HTMLTableElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    // 嵌套表和外层表共用滚动容器。不补自己的起点时，它会把外层 scrollTop 当成自己的行号。
    if (tablePath === '' || !viewport) return;
    const table = tableElRef.current;
    if (!table) return;
    const theadHeight = table.tHead?.offsetHeight ?? 0;
    const next = Math.max(
      0,
      Math.round(
        table.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top +
          viewport.scrollTop +
          theadHeight,
      ),
    );
    setScrollMargin((current) => (current === next ? current : next));
  });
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
  }, []);

  const bindTableMeasureRef = useCallback(
    (wrap: HTMLDivElement | null) => {
      tableElRef.current =
        wrap?.querySelector<HTMLTableElement>('[data-slot="table"].json-table-data') ?? null;
      if (tableElRef.current) syncTableMeasureFont();
    },
    [syncTableMeasureFont],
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

  const timeForColumn = useCallback(
    (columnId: string, fieldKey: string | undefined): JsonTimeFormat =>
      layerStore.timeFormatForColumn(tablePath, columnId, fieldKey),
    [layerStore, tablePath],
  );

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
    [],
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

  const finishColumnResize = useCallback(
    (columnId: string) => {
      const drag = resizeDrag.current;
      if (!drag || drag.columnId !== columnId) return;
      const finalWidth = drag.latestWidth;
      resizeDrag.current = null;
      setResizeScrollbarsHidden(false);
      if (!drag.startedAsManual && finalWidth === drag.width) {
        revertColumnWidthDom(columnId);
        return;
      }
      setColumnManualWidth(columnId, finalWidth);
    },
    [revertColumnWidthDom, setColumnManualWidth, setResizeScrollbarsHidden],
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

  const columns = useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    const defs: ColumnDef<Record<string, unknown>>[] = [
      {
        id: '__rowIndex',
        header: '',
        cell: ({ row }) => <span className="json-table-row-index">{row.index}</span>,
        size: 32,
        enableSorting: false,
        enableHiding: false,
      },
    ];
    for (const plan of columnPlan) {
      const columnId = columnPlanId(plan);
      const fieldKey = plan.kind === 'field' ? plan.field : plan.fieldKey;
      const cellPathKey = plan.kind === 'field' ? plan.field : plan.arrayField;
      const accessorFn = (row: Record<string, unknown>) =>
        jsonTableSortableValue(getJsonTableCellValue(row, plan));
      defs.push({
        id: columnId,
        accessorFn,
        header: plan.kind === 'field' ? plan.field : plan.header,
        sortingFn: jsonTableSortingFn,
        sortUndefined: 'last',
        enableSorting: true,
        filterFn: (row, _columnId, filterValue) => {
          const value = getJsonTableCellValue(row.original, plan);
          const filter = filterValue as JsonTableValueFilter;
          if (!filter) return true;
          return jsonTableFilterTest(value, fieldKey, timeForColumn(columnId, fieldKey), filter, t);
        },
        meta: { plan, fieldKey, cellPathKey },
        cell: ({ row }) => (
          <JsonTableValueCell
            value={getJsonTableCellValue(row.original, plan)}
            path={jsonTableChildPath(jsonTableChildPath(tablePath, row.index), cellPathKey)}
            fieldKey={fieldKey}
            numeric={numericKeys.has(columnId)}
            columnId={columnId}
            tablePath={tablePath}
            rowIndex={row.index}
            columnWidthStyle={columnWidthStyle(columnId)}
          />
        ),
      });
    }
    return defs;
  }, [columnPlan, columnWidthStyle, numericKeys, tablePath, t, timeForColumn]);

  const onSortingChange = useCallback(
    (updater: SortingState | ((old: SortingState) => SortingState)) => {
      const next = typeof updater === 'function' ? updater(layerSnapshot.sorting) : updater;
      layerStore.updateLayer(tablePath, { sorting: next });
    },
    [layerSnapshot.sorting, layerStore, tablePath],
  );

  // 必须稳住引用。每次渲染都新建数组会让 TanStack 丢掉筛选/排序缓存，滚动重渲时整表重算。
  const tanstackFilters = useMemo(
    () => filterStateToTanStack(layerSnapshot.columnFilters),
    [layerSnapshot.columnFilters],
  );

  const onColumnFiltersChange = useCallback(
    (updater: ColumnFiltersState | ((old: ColumnFiltersState) => ColumnFiltersState)) => {
      const next = typeof updater === 'function' ? updater(tanstackFilters) : updater;
      layerStore.updateLayer(tablePath, { columnFilters: tanStackToFilterState(next) });
    },
    [layerStore, tablePath, tanstackFilters],
  );

  const onColumnVisibilityChange = useCallback(
    (updater: VisibilityState | ((old: VisibilityState) => VisibilityState)) => {
      const next =
        typeof updater === 'function' ? updater(layerSnapshot.columnVisibility) : updater;
      layerStore.updateLayer(tablePath, { columnVisibility: next });
    },
    [layerSnapshot.columnVisibility, layerStore, tablePath],
  );

  const table = useReactTable({
    data: rows,
    columns,
    state: {
      sorting: layerSnapshot.sorting,
      columnFilters: tanstackFilters,
      columnVisibility: layerSnapshot.columnVisibility,
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
    onSortingChange,
    onColumnFiltersChange,
    onColumnVisibilityChange,
    getRowId: (_row, index) => String(index),
  });

  const modelRows = table.getRowModel().rows;

  const pivotableFields = useMemo(() => {
    const names = new Set<string>();
    for (const plan of columnPlan) {
      if (plan.kind === 'field' && canPivotJsonTableField(rows, plan.field)) names.add(plan.field);
    }
    return names;
  }, [columnPlan, rows]);

  const applyLayerPatch = useCallback(
    (patch: Parameters<typeof layerStore.updateLayer>[1]) =>
      layerStore.updateLayer(tablePath, patch),
    [layerStore, tablePath],
  );

  const renderHeader = (column: Column<Record<string, unknown>>, headerLabel: string) => {
    const columnId = column.id;
    const meta = column.columnDef.meta as {
      plan: JsonTableColumnPlan;
      fieldKey?: string;
    };
    const plan = meta.plan;
    const fieldKey = meta.fieldKey;
    const fieldName = plan.kind === 'field' ? plan.field : plan.arrayField;
    const isPivot = plan.kind === 'pivot';
    const showDot = jsonTableColumnHasSettings(
      columnId,
      fieldKey,
      isPivot ? fieldName : undefined,
      layerSnapshot,
    );
    const sortDirection = column.getIsSorted();
    const SortIcon =
      sortDirection === 'asc' ? CaretUp : sortDirection === 'desc' ? CaretDown : CaretUpDown;
    const menuOpen = openColumnId === columnId;
    const isFiltered = column.getIsFiltered();
    const filterTitle = t('jsonTool.tableFilterTitle', { column: headerLabel });
    const sortLabel = t('jsonTool.tableSortToggle', { column: headerLabel });

    return (
      <div className="json-table-header">
        <ContextMenu
          open={menuOpen}
          onOpenChange={(open) => setOpenColumnId(open ? columnId : null)}
        >
          <ContextMenuTrigger
            className="inline-flex min-w-0 max-w-full items-center gap-1"
            tabIndex={0}
            role="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
                event.preventDefault();
                setOpenColumnId(columnId);
              }
            }}
          >
            {showDot ? (
              <span
                className="json-table-col-dot size-1.5 shrink-0 rounded-full bg-primary"
                aria-hidden
              />
            ) : null}
            <span className="min-w-0 truncate" title={headerLabel}>
              {headerLabel}
            </span>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuGroup>
              <ContextMenuLabel>{headerLabel}</ContextMenuLabel>
            </ContextMenuGroup>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => {
                column.toggleVisibility(false);
              }}
            >
              {t('jsonTool.tableHideColumn')}
            </ContextMenuItem>
            {fieldKey && isJsonTableTimeFieldKey(fieldKey) ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger>{t('jsonTool.tableTimeFormat')}</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  <ContextMenuRadioGroup
                    value={timeForColumn(columnId, fieldKey)}
                    onValueChange={(value) => {
                      const formats = {
                        ...layerSnapshot.columnTimeFormats,
                        [columnId]: value as JsonTimeFormat,
                      };
                      applyLayerPatch({ columnTimeFormats: formats });
                    }}
                  >
                    {JSON_TIME_FORMATS.map((fmt) => (
                      <ContextMenuRadioItem key={fmt} value={fmt}>
                        {t(`jsonTool.timeFormats.${fmt}`)}
                      </ContextMenuRadioItem>
                    ))}
                  </ContextMenuRadioGroup>
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : null}
            {plan.kind === 'field' &&
             pivotableFields.has(plan.field) &&
             !flattenedFields.has(plan.field) ? (
              <ContextMenuItem
                onClick={() => {
                  const next = new Set(flattenedFields);
                  next.add(plan.field);
                  applyLayerPatch({ flattenedFields: next });
                }}
              >
                {t('jsonTool.tableFlattenPivot')}
              </ContextMenuItem>
            ) : null}
            {isPivot ? (
              <ContextMenuItem
                onClick={() => {
                  const next = new Set(flattenedFields);
                  next.delete(fieldName);
                  applyLayerPatch({ flattenedFields: next });
                }}
              >
                {t('jsonTool.tableUnflattenPivot')}
              </ContextMenuItem>
            ) : null}
          </ContextMenuContent>
        </ContextMenu>
        <div className="json-table-header-actions">
          <Popover>
            <PopoverTrigger
              render={<Button variant="ghost" size="icon-xs" />}
              aria-label={filterTitle}
              title={filterTitle}
              data-active={isFiltered || undefined}
            >
              <Funnel aria-hidden weight={isFiltered ? 'fill' : 'regular'} />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-(--available-height) max-w-(--available-width) overflow-hidden"
            >
              <PopoverTitle className="truncate" title={filterTitle}>
                {filterTitle}
              </PopoverTitle>
              <JsonTableFilterValues
                column={column}
                rows={rows}
                plan={plan}
                fieldKey={fieldKey}
                timeFormat={timeForColumn(columnId, fieldKey)}
              />
              <div className="flex items-center justify-between gap-2">
                <PopoverDescription className="text-xs">
                  {t('jsonTool.tableFilterHint')}
                </PopoverDescription>
                {isFiltered ? (
                  <Button variant="ghost" size="xs" onClick={() => column.setFilterValue(undefined)}>
                    {t('jsonTool.tableFilterClear')}
                  </Button>
                ) : null}
              </div>
            </PopoverContent>
          </Popover>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={sortLabel}
            title={sortLabel}
            data-active={Boolean(sortDirection) || undefined}
            onClick={() =>
              onSortingChange(
                sortDirection === 'desc' ? [] : [{ id: columnId, desc: sortDirection === 'asc' }],
              )
            }
          >
            <SortIcon aria-hidden />
          </Button>
        </div>
      </div>
    );
  };

  const tableView = (
    <Table containerClassName="overflow-x-visible" className="json-table-data">
      <TableHeader className={stickyHeader ? 'sticky top-0 z-10 bg-card' : 'bg-card'}>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => {
              const column = header.column;
              const sortDirection = column.getIsSorted();
              const headerLabel = flexRender(column.columnDef.header, header.getContext()) as string;
              const manual = manualWidths[column.id];
              const effectiveWidth = resolveColumnWidth(column.id);
              return (
                <TableHead
                  key={header.id}
                  data-column-id={column.id === '__rowIndex' ? undefined : column.id}
                  className={
                    column.id !== '__rowIndex' && numericKeys.has(column.id)
                      ? 'relative is-numeric'
                      : 'relative'
                  }
                  style={column.id === '__rowIndex' ? undefined : columnWidthStyle(column.id)}
                  aria-sort={
                    sortDirection === 'asc'
                      ? 'ascending'
                      : sortDirection === 'desc'
                        ? 'descending'
                        : undefined
                  }
                >
                  {column.id === '__rowIndex' ? null : (
                    <>
                      {renderHeader(column, headerLabel)}
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={t('jsonTool.tableResizeColumn', { column: headerLabel })}
                        title={t('jsonTool.tableResizeColumnReset', { column: headerLabel })}
                        aria-valuenow={effectiveWidth}
                        aria-valuemin={JSON_TABLE_COLUMN_MIN_PX}
                        aria-keyshortcuts="ArrowLeft ArrowRight"
                        tabIndex={0}
                        className="json-table-col-resize"
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          // 手柄捕获指针，但仍需阻止 WebKit 开始原生文本选区。
                          event.preventDefault();
                          event.stopPropagation();
                          event.currentTarget.setPointerCapture(event.pointerId);
                          setResizeScrollbarsHidden(true);
                          resizeDrag.current = {
                            columnId: column.id,
                            x: event.clientX,
                            width: effectiveWidth,
                            latestWidth: effectiveWidth,
                            startedAsManual: manual != null,
                          };
                        }}
                        onPointerMove={(event) => {
                          const start = resizeDrag.current;
                          if (!start || start.columnId !== column.id) return;
                          const nextWidth = clampJsonTableManualColumnWidth(
                            start.width + event.clientX - start.x,
                          );
                          if (nextWidth === start.latestWidth) return;
                          start.latestWidth = nextWidth;
                          const table = tableElRef.current;
                          if (table) {
                            const colIndex = group.headers.findIndex(
                              (item) => item.column.id === column.id,
                            );
                            applyJsonTableColumnWidthDom(table, colIndex, nextWidth, true);
                          }
                          event.currentTarget.setAttribute('aria-valuenow', String(nextWidth));
                        }}
                        onPointerUp={(event) => {
                          if (resizeDrag.current?.columnId !== column.id) return;
                          finishColumnResize(column.id);
                          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                            event.currentTarget.releasePointerCapture(event.pointerId);
                          }
                        }}
                        onPointerCancel={() => {
                          if (resizeDrag.current?.columnId !== column.id) return;
                          resizeDrag.current = null;
                          setResizeScrollbarsHidden(false);
                          revertColumnWidthDom(column.id);
                        }}
                        onLostPointerCapture={() => {
                          if (resizeDrag.current?.columnId !== column.id) return;
                          finishColumnResize(column.id);
                        }}
                        onDoubleClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          resizeDrag.current = null;
                          setResizeScrollbarsHidden(false);
                          setColumnManualWidth(column.id, null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                          event.preventDefault();
                          const delta =
                            event.key === 'ArrowRight'
                              ? JSON_TABLE_COLUMN_RESIZE_STEP_PX
                              : -JSON_TABLE_COLUMN_RESIZE_STEP_PX;
                          setColumnManualWidth(column.id, effectiveWidth + delta);
                        }}
                      />
                    </>
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        <JsonTableVirtualRows
          rows={modelRows}
          colSpan={table.getVisibleLeafColumns().length}
          viewport={viewport}
          tablePath={tablePath}
          scrollMargin={tablePath === '' ? 0 : scrollMargin}
          // 行高补偿会在触控板惯性还没结束时写 scrollTop，快速滚动会被弹回。
          adjustScroll={false}
          registerTableScroller={registerTableScroller}
        />
      </TableBody>
    </Table>
  );

  return (
    <div ref={bindTableMeasureRef} className="json-table-array-wrap" data-table-path={tablePath}>
      {tableView}
    </div>
  );
}
