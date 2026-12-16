import { flexRender, type Row } from '@tanstack/react-table';
import { measureElement, observeElementOffset, useVirtualizer } from '@tanstack/react-virtual';
import { Fragment, memo, useEffect } from 'react';
import { VirtualTableSpacerRow } from '../shared';
import { TableCell, TableRow } from '../ui/table';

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

type JsonTableVirtualRowsProps = {
  rows: Row<Record<string, unknown>>[];
  colSpan: number;
  viewport: HTMLElement | null;
  tablePath: string;
  scrollMargin: number;
  adjustScroll: boolean;
  registerTableScroller: (tablePath: string, scrollToRow: (rowIndex: number) => void) => () => void;
};

/** 滚动只更新这里。虚拟列表的 setState 不能让表头菜单和 useReactTable 跟着重渲。 */
export const JsonTableVirtualRows = memo(function JsonTableVirtualRows({
  rows,
  colSpan,
  viewport,
  tablePath,
  scrollMargin,
  adjustScroll,
  registerTableScroller,
}: JsonTableVirtualRowsProps) {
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
      <VirtualTableSpacerRow height={paddingTop} colSpan={colSpan} />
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
      <VirtualTableSpacerRow height={paddingBottom} colSpan={colSpan} />
    </>
  );
});
