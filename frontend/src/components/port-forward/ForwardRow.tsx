import { useSortable } from '@dnd-kit/sortable';
import { Copy, DotsSixVertical, PencilSimple, Play, Stop, Trash } from '@phosphor-icons/react';
import { Browser } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import type { PortForward } from '../../../bindings/tinkerkit/models';
import { formatBackendError } from '../../lib/backend-error';
import { WheelText } from '../shared';
import { Button } from '../ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../ui/context-menu';
import { TableCell, TableRow } from '../ui/table';
import { browserAddress, forwardLabel, isForwardRunning } from './forward-model';

function ForwardAddressLink({ host, port }: { host: string; port: number }) {
  const { t } = useTranslation();
  const address = `${host}:${port}`;
  const url = browserAddress(host, port);
  return (
    <Button
      type="button"
      variant="link"
      className="h-auto w-full cursor-pointer justify-start p-0 text-left font-normal text-inherit hover:text-primary"
      aria-label={t('portTool.openInBrowser', { url })}
      title={t('portTool.openInBrowser', { url })}
      onClick={() => void Browser.OpenURL(url)}
    >
      <WheelText>{address}</WheelText>
    </Button>
  );
}

type ForwardRowProps = {
  forward: PortForward;
  sourceName: string;
  sortable: boolean;
  busy: boolean;
  rowIndex: number;
  onToggle: () => void;
  onEdit: () => void;
  onCopy: () => void;
  onDelete: () => void;
  onMove: (delta: number) => void;
};

// 转发行同时是 dnd-kit 的可排序项：首列是拖动手柄，键盘可用上下键调整顺序。
// 列排序是临时视图，定义顺序不可见，因此只有默认顺序下才提供拖动手柄。
export function ForwardRow({
  forward,
  sourceName,
  sortable,
  busy,
  rowIndex,
  onToggle,
  onEdit,
  onCopy,
  onDelete,
  onMove,
}: ForwardRowProps) {
  const { t } = useTranslation();
  const name = forwardLabel(forward);
  const running = isForwardRunning(forward);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: forward.id,
    disabled: !sortable,
  });
  // 与 JSON 流水线一致：纵向列表只透传 y 位移，否则被拖动行会在横向滚动容器里撑出滚动条。
  // 提升到表头（z-10）之上，避免拖动时被吸顶表头盖住。
  const style = {
    transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined,
    transition,
    zIndex: isDragging ? 20 : undefined,
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <TableRow
            ref={setNodeRef}
            style={style}
            className={`border-b-0 hover:bg-transparent [&>td]:transition-colors hover:[&>td]:bg-muted/50 hover:[&>td:first-child]:rounded-l-md hover:[&>td:last-child]:rounded-r-md ${rowIndex % 2 === 1 ? '[&>td]:bg-muted/30 [&>td:first-child]:rounded-l-md [&>td:last-child]:rounded-r-md' : ''} ${running ? '' : 'text-muted-foreground'} ${isDragging ? 'bg-accent' : ''}`}
          />
        }
      >
        <TableCell className="w-[40px]">
          {sortable ? (
            <Button
              ref={setActivatorNodeRef}
              variant="ghost"
              size="icon-xs"
              className="cursor-grab touch-none text-muted-foreground/60 active:cursor-grabbing"
              {...attributes}
              {...listeners}
              aria-label={t('portTool.dragForward', { name })}
              aria-keyshortcuts="ArrowUp ArrowDown"
              onKeyDown={(event) => {
                if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  onMove(-1);
                } else if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  onMove(1);
                } else {
                  listeners?.onKeyDown?.(event);
                }
              }}
            >
              <DotsSixVertical weight="regular" />
              <span className="sr-only">
                {t('portTool.moveForwardUp', { name })}. {t('portTool.moveForwardDown', { name })}
              </span>
            </Button>
          ) : null}
        </TableCell>
        <TableCell>
          <WheelText>{name}</WheelText>
        </TableCell>
        <TableCell>{t(`portTool.${forward.direction}Forward`)}</TableCell>
        <TableCell>
          <WheelText>{sourceName}</WheelText>
        </TableCell>
        <TableCell>
          <ForwardAddressLink host={forward.listenHost} port={forward.listenPort} />
        </TableCell>
        <TableCell>
          <ForwardAddressLink host={forward.targetHost} port={forward.targetPort} />
        </TableCell>
        <TableCell>
          {t(`portTool.${forward.status}`)}
          {forward.error && (
            <WheelText className="text-xs text-destructive">
              {formatBackendError(forward.error)}
            </WheelText>
          )}
        </TableCell>
        <TableCell>{forward.retries}/5</TableCell>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-40">
        <ContextMenuItem disabled={busy} onClick={onToggle}>
          {running ? <Stop weight="regular" /> : <Play weight="regular" />}
          {t(running ? 'portTool.stop' : 'portTool.start')}
        </ContextMenuItem>
        <ContextMenuItem onClick={onEdit}>
          <PencilSimple weight="regular" />
          {t('portTool.editForward')}
        </ContextMenuItem>
        <ContextMenuItem onClick={onCopy}>
          <Copy weight="regular" />
          {t('portTool.copyForward')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={onDelete}>
          <Trash weight="regular" />
          {t('portTool.delete')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
