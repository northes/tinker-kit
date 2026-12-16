import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PortForward } from '../../../bindings/tinkerkit/models';
import { SortableHead } from '../port-list-chrome';
import { ScrollArea } from '../ui/scroll-area';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '../ui/table';
import { ForwardRow } from './ForwardRow';
import {
  FORWARD_COLUMNS,
  FORWARD_HANDLE_COLUMN_WIDTH,
  isForwardRunning,
  type ForwardSortKey,
  type SortState,
} from './forward-model';

type ForwardTableProps = {
  forwardsCount: number;
  visibleForwards: PortForward[];
  sourceName: (id: string) => string;
  sort: SortState | null;
  onChangeSort: (key: ForwardSortKey) => void;
  columnWidths: number[];
  tableMinWidth: number;
  onResizeColumn: (index: number, width: number) => void;
  onSaveColumnWidths: () => void;
  busyForward: string;
  onStartForward: (forward: PortForward) => void;
  onStopForward: (forward: PortForward) => void;
  onEditForward: (forward: PortForward) => void;
  onCopyForward: (forward: PortForward) => void;
  onDeleteForward: (forward: PortForward) => void;
  onReorderForward: (activeID: string, overID: string) => void;
  onMoveForwardBy: (id: string, delta: number) => void;
  liveMessage: string;
  search: string;
  directionFilter: string;
  statusFilter: string;
  sourceFilter: string;
};

// 端口转发规则列表：支持拖拽排序、列宽调整、列头排序与空状态提示。
export function ForwardTable({
  forwardsCount,
  visibleForwards,
  sourceName,
  sort,
  onChangeSort,
  columnWidths,
  tableMinWidth,
  onResizeColumn,
  onSaveColumnWidths,
  busyForward,
  onStartForward,
  onStopForward,
  onEditForward,
  onCopyForward,
  onDeleteForward,
  onReorderForward,
  onMoveForwardBy,
  liveMessage,
  search,
  directionFilter,
  statusFilter,
  sourceFilter,
}: ForwardTableProps) {
  const { t } = useTranslation();
  const [forwardViewport, setForwardViewport] = useState<HTMLElement | null>(null);

  useEffect(() => {
    forwardViewport?.scrollTo({ top: 0 });
  }, [forwardViewport, search, directionFilter, statusFilter, sourceFilter, sort]);

  const forwardSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  return (
    <>
      <DndContext
        sensors={forwardSensors}
        collisionDetection={closestCenter}
        onDragEnd={({ active: dragged, over }) => {
          if (!over || dragged.id === over.id) return;
          onReorderForward(String(dragged.id), String(over.id));
        }}
      >
        <SortableContext
          items={visibleForwards.map((forward) => forward.id)}
          strategy={verticalListSortingStrategy}
        >
          <ScrollArea
            className="min-h-0 flex-1"
            edgeOverlay
            edgeOverlayTopClass="top-10"
            options={{ overflow: { x: 'scroll' } }}
            onViewport={setForwardViewport}
          >
            <Table
              className="table-fixed"
              style={{ minWidth: tableMinWidth }}
              containerClassName="overflow-x-visible"
            >
              <TableHeader className="sticky top-0 z-10 bg-background [&_tr]:border-b-0">
                <TableRow className="hover:bg-transparent [&>th]:bg-[color-mix(in_oklch,var(--muted)_45%,var(--background))] [&>th]:text-muted-foreground [&>th:first-child]:rounded-l-md [&>th:last-child]:rounded-r-md">
                  <TableHead style={{ width: FORWARD_HANDLE_COLUMN_WIDTH }}>
                    <span className="sr-only">{t('portTool.order')}</span>
                  </TableHead>
                  {FORWARD_COLUMNS.map((key, index) => (
                    <SortableHead
                      key={key}
                      label={t(`portTool.${key}`)}
                      active={sort?.key === key}
                      direction={sort?.direction ?? 'asc'}
                      onSort={() => onChangeSort(key)}
                      width={columnWidths[index]}
                      onResize={(width) => onResizeColumn(index, width)}
                      onResizeEnd={onSaveColumnWidths}
                    />
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleForwards.map((forward, index) => (
                  <ForwardRow
                    key={forward.id}
                    forward={forward}
                    sourceName={sourceName(forward.sourceID)}
                    sortable={sort === null}
                    busy={busyForward !== ''}
                    rowIndex={index}
                    onToggle={() =>
                      isForwardRunning(forward)
                        ? onStopForward(forward)
                        : onStartForward(forward)
                    }
                    onEdit={() => onEditForward(forward)}
                    onCopy={() => onCopyForward(forward)}
                    onDelete={() => onDeleteForward(forward)}
                    onMove={(delta) => onMoveForwardBy(forward.id, delta)}
                  />
                ))}
              </TableBody>
            </Table>
            {visibleForwards.length === 0 && (
              <p className="py-8 text-center text-muted-foreground">
                {t(forwardsCount ? 'portTool.noMatches' : 'portTool.emptyForwards')}
              </p>
            )}
          </ScrollArea>
        </SortableContext>
      </DndContext>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>
    </>
  );
}
