import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Fragment, useCallback, useMemo, useSyncExternalStore } from 'react';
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
  jsonTableCellDisplayText,
  jsonTableFilterTest,
  type JsonTableColumnFilterState,
  type JsonTableValueFilter,
} from '../../lib/json-table-filter';
import { formatJsonTimeValue, JSON_TIME_FORMATS, type JsonTimeFormat } from '../../lib/json-time-format';
import { isJsonTableTimeFieldKey } from '../../lib/json-table-time-field';
import { jsonTableSortingFn } from '../../lib/json-table-sort';

import { Button } from '../ui/button';
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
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

export function JsonObjectArrayTable({ rows, tablePath, stickyHeader, nested = false }: Props) {
  const { layerStore, search, viewport, registerRowIndex, activeHit, t } = useJsonTablePreviewContext();

  const subscribeLayer = useCallback(
    (listener: () => void) => layerStore.subscribeTable(tablePath, listener),
    [layerStore, tablePath],
  );
  const layerSnapshot = useSyncExternalStore(subscribeLayer, () => layerStore.getLayer(tablePath));

  const flattenedFields = layerSnapshot.flattenedFields;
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
      const accessorFn = (row: Record<string, unknown>) => getJsonTableCellValue(row, plan);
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
          return jsonTableFilterTest(
            value,
            fieldKey,
            timeForColumn(columnId, fieldKey),
            filter,
            t,
          );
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

  const onColumnFiltersChange = useCallback(
    (updater: ColumnFiltersState | ((old: ColumnFiltersState) => ColumnFiltersState)) => {
      const base = filterStateToTanStack(layerSnapshot.columnFilters);
      const next = typeof updater === 'function' ? updater(base) : updater;
      layerStore.updateLayer(tablePath, { columnFilters: tanStackToFilterState(next) });
    },
    [layerSnapshot.columnFilters, layerStore, tablePath],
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
      columnFilters: filterStateToTanStack(layerSnapshot.columnFilters),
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
  const scrollElement = viewport;

  const virtualizer = useVirtualizer({
    count: modelRows.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => 32,
    overscan: 12,
    getItemKey: (index) => modelRows[index]?.id ?? index,
  });

  const virtualRows = virtualizer.getVirtualItems();
  const paddingTop = virtualRows.length > 0 ? virtualRows[0]!.start : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? virtualizer.getTotalSize() - virtualRows[virtualRows.length - 1]!.end
      : 0;

  const applyLayerPatch = useCallback(
    (patch: Parameters<typeof layerStore.updateLayer>[1]) => layerStore.updateLayer(tablePath, patch),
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
    const showDot = jsonTableColumnHasSettings(tablePath, columnId, fieldKey, layerSnapshot);
    const sortDir = layerSnapshot.sorting.find((s) => s.id === columnId)?.desc;
    const rawValues = rows.map((row) => getJsonTableCellValue(row, plan));
    const enumChoices = collectJsonTableDistinctDisplayValues(
      rawValues,
      fieldKey,
      timeForColumn(columnId, fieldKey),
      t,
    );
    const currentFilter = layerSnapshot.columnFilters[columnId];

    return (
      <ContextMenu>
        <ContextMenuTrigger className="inline-flex max-w-full items-center gap-1">
          {showDot ? <span className="json-table-col-dot size-1.5 shrink-0 rounded-full bg-primary" aria-hidden /> : null}
          <span className="truncate">{headerLabel}</span>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuLabel>{headerLabel}</ContextMenuLabel>
          <ContextMenuItem
            onSelect={() => onSortingChange([{ id: columnId, desc: false }])}
          >
            {t('jsonTool.tableSortAsc')}
            {sortDir === false ? ' ✓' : ''}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onSortingChange([{ id: columnId, desc: true }])}>
            {t('jsonTool.tableSortDesc')}
            {sortDir === true ? ' ✓' : ''}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onSortingChange([])}>
            {t('jsonTool.tableSortClear')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onSelect={() => {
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
                    const formats = { ...layerSnapshot.columnTimeFormats, [columnId]: value as JsonTimeFormat };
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
          {plan.kind === 'field' && canPivotJsonTableField(rows, plan.field) && !flattenedFields.has(plan.field) ? (
            <ContextMenuItem
              onSelect={() => {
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
              onSelect={() => {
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
                        if (nextValues.length) filters[columnId] = { kind: 'values', values: nextValues };
                        else delete filters[columnId];
                        applyLayerPatch({ columnFilters: filters });
                      }}
                    >
                      <span className="max-w-48 truncate font-mono text-xs">{value || '—'}</span>
                    </ContextMenuCheckboxItem>
                  );
                })
              ) : (
                <ContextMenuItem
                  onSelect={() => {
                    const query = window.prompt(t('jsonTool.tableFilterContainsHint'));
                    if (query === null) return;
                    const filters = { ...layerSnapshot.columnFilters };
                    if (query.trim()) filters[columnId] = { kind: 'contains', query };
                    else delete filters[columnId];
                    applyLayerPatch({ columnFilters: filters });
                  }}
                >
                  {t('jsonTool.tableFilterContains')}
                </ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem
                onSelect={() => {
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
                  : renderHeaderMenu(header.column.id, flexRender(header.column.columnDef.header, header.getContext()) as string)}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {paddingTop > 0 ? (
          <TableRow aria-hidden className="border-0 hover:bg-transparent">
            <TableCell colSpan={columns.length} className="border-0 p-0" style={{ height: paddingTop }} />
          </TableRow>
        ) : null}
        {virtualRows.map((virtualRow) => {
          const row = modelRows[virtualRow.index]!;
          registerRowIndex(tablePath, row.id, row.index);
          const stripe = row.index % 2 === 1;
          return (
            <TableRow
              key={row.id}
              data-index={virtualRow.index}
              ref={(node) => {
                if (node) virtualizer.measureElement(node);
              }}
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
            <TableCell colSpan={columns.length} className="border-0 p-0" style={{ height: paddingBottom }} />
          </TableRow>
        ) : null}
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
    <ScrollArea className="json-table-scroll min-h-0 flex-1" edgeOverlay edgeOverlayTopClass="top-10">
      {wrap}
    </ScrollArea>
  );
}
