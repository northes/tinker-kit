import {
  flexRender,
  getCoreRowModel,
  getFacetedRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { jsonTableChildPath } from '../../lib/json-table-expansion';
import {
  jsonTableFilterTest,
  type JsonTableColumnFilterState,
  type JsonTableValueFilter,
} from '../../lib/json-table-filter';
import {
  canPivotJsonTableField,
  getJsonTableCellValue,
  jsonTableNumericColumnKeys,
  planJsonTableColumns,
  type JsonTableColumnPlan,
} from '../../lib/json-table-pivot';
import { jsonTableSortableValue, jsonTableSortingFn } from '../../lib/json-table-sort';
import type { JsonTimeFormat } from '../../lib/json-time-format';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '../ui/table';
import { useJsonTablePreviewContext } from './json-table-context';
import { JsonTableColumnHeader } from './JsonTableColumnHeader';
import { JsonTableValueCell } from './JsonTableValueCell';
import { JsonTableVirtualRows } from './JsonTableVirtualRows';
import { useJsonTableColumnWidths } from './use-json-table-column-widths';

type Props = {
  rows: Record<string, unknown>[];
  tablePath: string;
  stickyHeader: boolean;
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

  const timeForColumn = useCallback(
    (columnId: string, fieldKey: string | undefined): JsonTimeFormat =>
      layerStore.timeFormatForColumn(tablePath, columnId, fieldKey),
    [layerStore, tablePath],
  );

  const {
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
  } = useJsonTableColumnWidths({
    rows,
    columnPlan,
    tablePath,
    layerStore,
    layerSnapshot,
    viewport,
    tableElRef,
    timeForColumn,
    t,
  });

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

  const handleToggleSort = useCallback(
    (columnId: string, sortDirection: false | 'asc' | 'desc') => {
      onSortingChange(
        sortDirection === 'desc' ? [] : [{ id: columnId, desc: sortDirection === 'asc' }],
      );
    },
    [onSortingChange],
  );

  const tableView = (
    <Table containerClassName="overflow-x-visible" className="json-table-data">
      <TableHeader className={stickyHeader ? 'sticky top-0 z-10 bg-card' : 'bg-card'}>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header, colIndex) => {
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
                    <JsonTableColumnHeader
                      column={column}
                      headerLabel={headerLabel}
                      colIndex={colIndex}
                      rows={rows}
                      menuOpen={openColumnId === column.id}
                      onMenuOpenChange={(open) => setOpenColumnId(open ? column.id : null)}
                      layerSnapshot={layerSnapshot}
                      pivotableFields={pivotableFields}
                      timeForColumn={timeForColumn}
                      applyLayerPatch={applyLayerPatch}
                      onToggleSort={handleToggleSort}
                      effectiveWidth={effectiveWidth}
                      isManualWidth={manual != null}
                      onStartResize={startColumnResize}
                      onMoveResize={moveColumnResize}
                      onFinishResize={finishColumnResize}
                      onCancelResize={cancelColumnResize}
                      onResetWidth={resetColumnWidth}
                      onStepWidth={setColumnManualWidth}
                    />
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
