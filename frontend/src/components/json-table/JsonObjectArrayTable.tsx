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
import { useVirtualizer } from '@tanstack/react-virtual';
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
  /** 嵌套表复用外层 viewport，不做内部 ScrollArea */
  nested?: boolean;
};

function columnPlanId(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.header;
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

/** 滚动只更新这里。虚拟列表的 setState 不能让表头菜单和 useReactTable 跟着重渲。 */
const JsonTableVirtualRows = memo(function JsonTableVirtualRows({
  rows,
  colSpan,
  viewport,
  tablePath,
  registerTableScroller,
}: {
  rows: Row<Record<string, unknown>>[];
  colSpan: number;
  viewport: HTMLElement | null;
  tablePath: string;
  registerTableScroller: (tablePath: string, scrollToRow: (rowIndex: number) => void) => () => void;
}) {
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport,
    estimateSize: () => JSON_TABLE_ROW_ESTIMATE,
    overscan: 8,
    getItemKey: (index) => rows[index]?.id ?? index,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const paddingTop = virtualRows.length > 0 ? virtualRows[0]!.start : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? virtualizer.getTotalSize() - virtualRows[virtualRows.length - 1]!.end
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
        <TableRow aria-hidden className="border-0 hover:bg-transparent">
          <TableCell colSpan={colSpan} className="border-0 p-0" style={{ height: paddingTop }} />
        </TableRow>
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
        <TableRow aria-hidden className="border-0 hover:bg-transparent">
          <TableCell colSpan={colSpan} className="border-0 p-0" style={{ height: paddingBottom }} />
        </TableRow>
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

export function JsonObjectArrayTable({ rows, tablePath, stickyHeader, nested = false }: Props) {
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
      layerSnapshot,
      layerSnapshot.columnTimeFormats,
      rows,
      t,
      timeForColumn,
      tableMeasureFont,
    ],
  );

  const columnWidthStyle = useCallback(
    (columnId: string): CSSProperties | undefined => {
      const width = columnWidths[columnId];
      if (width == null) return undefined;
      return {
        width,
        minWidth: width,
        maxWidth: width,
      };
    },
    [columnWidths],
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
      <TableHeader className={stickyHeader && !nested ? 'sticky top-0 z-10 bg-card' : 'bg-card'}>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => {
              const column = header.column;
              const sortDirection = column.getIsSorted();
              return (
                <TableHead
                  key={header.id}
                  className={
                    column.id !== '__rowIndex' && numericKeys.has(column.id)
                      ? 'is-numeric'
                      : undefined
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
                  {column.id === '__rowIndex'
                    ? null
                    : renderHeader(
                        column,
                        flexRender(column.columnDef.header, header.getContext()) as string,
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
          colSpan={columns.length}
          viewport={viewport}
          tablePath={tablePath}
          registerTableScroller={registerTableScroller}
        />
      </TableBody>
    </Table>
  );

  const wrap = (
    <div ref={bindTableMeasureRef} className="json-table-array-wrap" data-table-path={tablePath}>
      {tableView}
    </div>
  );
  if (nested) return <div className="json-table-scroll">{wrap}</div>;
  if (viewport) return <div className="json-table-scroll min-h-0">{wrap}</div>;
  if (!stickyHeader) return <div className="json-table-scroll">{wrap}</div>;
  return (
    <ScrollArea
      className="json-table-scroll min-h-0 flex-1"
      edgeOverlay
      edgeOverlayTopClass="top-10"
    >
      {wrap}
    </ScrollArea>
  );
}
