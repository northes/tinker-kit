import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type Row,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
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
  collectJsonTableDistinctDisplayValues,
  jsonTableFilterTest,
  type JsonTableColumnFilterState,
  type JsonTableValueFilter,
} from '../../lib/json-table-filter';
import { JSON_TIME_FORMATS, type JsonTimeFormat } from '../../lib/json-time-format';
import { isJsonTableTimeFieldKey } from '../../lib/json-table-time-field';
import { jsonTableSortingFn, jsonTableSortableValue } from '../../lib/json-table-sort';

import { Input } from '../ui/input';
import {
  ContextMenu,
  ContextMenuCheckboxItem,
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

function ColumnTextFilter({
  value,
  label,
  placeholder,
  onChange,
}: {
  value: string;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <div
      className="px-2 pb-1.5 pt-1"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') event.stopPropagation();
      }}
    >
      <Input
        value={value}
        aria-label={label}
        placeholder={placeholder}
        className="h-7 font-mono text-xs"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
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

  const timeForColumn = useCallback(
    (columnId: string, fieldKey: string | undefined): JsonTimeFormat =>
      layerStore.timeFormatForColumn(tablePath, columnId, fieldKey),
    [layerStore, tablePath],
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
          />
        ),
      });
    }
    return defs;
  }, [columnPlan, numericKeys, tablePath, t, timeForColumn]);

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

  const renderHeaderMenu = (columnId: string, headerLabel: string) => {
    const column = table.getColumn(columnId);
    if (!column || columnId === '__rowIndex') return headerLabel;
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
    const sortDir = layerSnapshot.sorting.find((s) => s.id === columnId)?.desc;
    const menuOpen = openColumnId === columnId;
    const enumChoices = menuOpen
      ? collectJsonTableDistinctDisplayValues(
          rows.map((row) => getJsonTableCellValue(row, plan)),
          fieldKey,
          timeForColumn(columnId, fieldKey),
          t,
        )
      : null;
    const currentFilter = layerSnapshot.columnFilters[columnId];

    return (
      <ContextMenu open={menuOpen} onOpenChange={(open) => setOpenColumnId(open ? columnId : null)}>
        <ContextMenuTrigger
          className="inline-flex max-w-full items-center gap-1"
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
          <span className="truncate">{headerLabel}</span>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuGroup>
            <ContextMenuLabel>{headerLabel}</ContextMenuLabel>
          </ContextMenuGroup>
          <ContextMenuItem onClick={() => onSortingChange([{ id: columnId, desc: false }])}>
            {t('jsonTool.tableSortAsc')}
            {sortDir === false ? ' ✓' : ''}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onSortingChange([{ id: columnId, desc: true }])}>
            {t('jsonTool.tableSortDesc')}
            {sortDir === true ? ' ✓' : ''}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onSortingChange([])}>
            {t('jsonTool.tableSortClear')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => {
              column.toggleVisibility(false);
            }}
          >
            {t('jsonTool.tableHideColumn')}
          </ContextMenuItem>
          <ContextMenuSeparator />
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
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t('jsonTool.tableFilter')}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="max-h-64">
              {enumChoices ? (
                enumChoices.values.map((value) => {
                  const selected =
                    currentFilter?.kind === 'values' && currentFilter.values.includes(value);
                  return (
                    <ContextMenuCheckboxItem
                      key={value || '—'}
                      checked={selected}
                      onCheckedChange={(checked) => {
                        const base =
                          currentFilter?.kind === 'values' ? [...currentFilter.values] : [];
                        const nextValues = checked
                          ? [...new Set([...base, value])]
                          : base.filter((v) => v !== value);
                        const filters = { ...layerSnapshot.columnFilters };
                        if (nextValues.length)
                          filters[columnId] = { kind: 'values', values: nextValues };
                        else delete filters[columnId];
                        applyLayerPatch({ columnFilters: filters });
                      }}
                    >
                      <span className="max-w-48 truncate font-mono text-xs">{value || '—'}</span>
                    </ContextMenuCheckboxItem>
                  );
                })
              ) : (
                <ColumnTextFilter
                  value={currentFilter?.kind === 'contains' ? currentFilter.query : ''}
                  label={t('jsonTool.tableFilterContains')}
                  placeholder={t('jsonTool.tableFilterContainsHint')}
                  onChange={(query) => {
                    const filters = { ...layerSnapshot.columnFilters };
                    if (query.trim()) filters[columnId] = { kind: 'contains', query };
                    else delete filters[columnId];
                    applyLayerPatch({ columnFilters: filters });
                  }}
                />
              )}
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => {
                  const filters = { ...layerSnapshot.columnFilters };
                  delete filters[columnId];
                  applyLayerPatch({ columnFilters: filters });
                }}
              >
                {t('jsonTool.tableFilterClear')}
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  const tableView = (
    <Table containerClassName="overflow-x-visible" className="json-table-data">
      <TableHeader className={stickyHeader && !nested ? 'sticky top-0 z-10 bg-card' : 'bg-card'}>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead
                key={header.id}
                className={
                  header.column.id !== '__rowIndex' && numericKeys.has(header.column.id)
                    ? 'is-numeric'
                    : undefined
                }
              >
                {header.column.id === '__rowIndex'
                  ? null
                  : renderHeaderMenu(
                      header.column.id,
                      flexRender(header.column.columnDef.header, header.getContext()) as string,
                    )}
              </TableHead>
            ))}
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
    <div className="json-table-array-wrap" data-table-path={tablePath}>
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
