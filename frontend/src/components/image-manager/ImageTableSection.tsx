import {
  ArrowsClockwise,
  CaretDown,
  CaretUp,
  CloudArrowDown,
  Copy,
  DownloadSimple,
  IdentificationCard,
  Package,
  PencilSimple,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { DockerImage, ImageSource } from '../../../bindings/tinkerkit/models';
import { imageArchitectures } from '../../lib/image-architectures';
import {
  ToolActionButton,
  ToolCanceledState,
  ToolEmptyState,
  ToolLoadingState,
  useCheckboxDragSelect,
  VirtualTableSpacerRow,
} from '../shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../ui/context-menu';
import { ScrollArea } from '../ui/scroll-area';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { createImageDeleteItems } from './delete-selection';
import {
  formatBytes,
  formatCreatedAt,
  formatCreatedAtCompact,
  imageRowLabel,
  imageSizeBytes,
  isNamedImageRow,
  shortId,
  type ConfirmState,
  type ImageRow,
  type SortDirection,
  type SortKey,
} from './model';

export interface ImageTableSectionProps {
  watchCanceled: boolean;
  restartWatch: () => void;
  cancelWatch: () => void;
  contentViewState: ReturnType<typeof import('./model').resolveContentViewState>;
  sourceViewState: ReturnType<typeof import('./model').resolveSourceViewState>;
  contentError: string;
  refreshList: () => void;
  filteredRows: ImageRow[];
  selected: Set<string>;
  setSelected: Dispatch<SetStateAction<Set<string>>>;
  allSelected: boolean;
  someSelected: boolean;
  sortKey: SortKey;
  setSortKey: Dispatch<SetStateAction<SortKey>>;
  sortDirection: SortDirection;
  setSortDirection: Dispatch<SetStateAction<SortDirection>>;
  operationRowsFor: (row: ImageRow) => ImageRow[];
  source: ImageSource;
  sourceSupportsDockerMutations: boolean;
  sourceCanDelete: boolean;
  sourceConfigKey: string;
  images: DockerImage[];
  unnamed: string;
  interactionBlocked: boolean;
  actionBlocked: boolean;
  viewRow: (row: ImageRow) => void;
  copyImageNames: (rows: ImageRow[]) => void;
  copyImageIds: (rows: ImageRow[]) => void;
  runExport: (row: ImageRow) => Promise<void>;
  runBatchExport: (rows?: ImageRow[]) => Promise<void>;
  runPull: (rows: ImageRow[]) => void;
  openPushDialog: (rows: ImageRow[]) => void;
  openRenameDialog: (rows: ImageRow[]) => void;
  openCopyTagDialog: (rows: ImageRow[]) => void;
  setConfirm: Dispatch<SetStateAction<ConfirmState>>;
}

export function ImageTableSection({
  watchCanceled,
  restartWatch,
  cancelWatch,
  contentViewState,
  sourceViewState,
  contentError,
  refreshList,
  filteredRows,
  selected,
  setSelected,
  allSelected,
  someSelected,
  sortKey,
  setSortKey,
  sortDirection,
  setSortDirection,
  operationRowsFor,
  source,
  sourceSupportsDockerMutations,
  sourceCanDelete,
  sourceConfigKey,
  images,
  unnamed,
  interactionBlocked,
  actionBlocked,
  viewRow,
  copyImageNames,
  copyImageIds,
  runExport,
  runBatchExport,
  runPull,
  openPushDialog,
  openRenameDialog,
  openCopyTagDialog,
  setConfirm,
}: ImageTableSectionProps) {
  const { t, i18n } = useTranslation();

  // 只渲染可视区域的行：列表可达上千条，全量 DOM 会让工具切换与滚动明显卡顿。
  const [imageListViewport, setImageListViewport] = useState<HTMLElement | null>(null);
  const imageRowVirtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => imageListViewport,
    estimateSize: () => 37,
    overscan: 12,
  });
  const imageVirtualRows = imageRowVirtualizer.getVirtualItems();
  const imagePaddingTop = imageVirtualRows.length > 0 ? imageVirtualRows[0].start : 0;
  const imagePaddingBottom =
    imageVirtualRows.length > 0
      ? imageRowVirtualizer.getTotalSize() - imageVirtualRows[imageVirtualRows.length - 1].end
      : 0;

  const toggleAll = (checked: boolean) => {
    setSelected(checked ? new Set(filteredRows.map((row) => row.key)) : new Set());
  };

  const toggleRow = (key: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const startCheckboxDrag = useCheckboxDragSelect((key) => selected.has(key), toggleRow);

  const changeSort = (nextKey: SortKey) => {
    if (sortKey === nextKey)
      setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(nextKey);
      setSortDirection('asc');
    }
  };

  const sortLabel = (key: SortKey) =>
    t(
      `imageManagerTool.sort${key === 'createdAt' ? 'Created' : key[0].toUpperCase() + key.slice(1)}`,
    );

  const sortableHeader = (key: SortKey, label: string) => {
    const activeSort = sortKey === key;
    const directionLabel = activeSort
      ? sortDirection === 'asc'
        ? t('imageManagerTool.sortAscending')
        : t('imageManagerTool.sortDescending')
      : t('imageManagerTool.sortNotActive');
    return (
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 h-7 px-2 text-[11px] font-medium"
        aria-label={t('imageManagerTool.sortBy', {
          column: sortLabel(key),
          direction: directionLabel,
        })}
        onClick={() => changeSort(key)}
      >
        {label}
        {activeSort ? (
          sortDirection === 'asc' ? (
            <CaretUp weight="regular" data-icon="inline-end" aria-hidden="true" />
          ) : (
            <CaretDown weight="regular" data-icon="inline-end" aria-hidden="true" />
          )
        ) : null}
      </Button>
    );
  };

  if (watchCanceled) {
    return <ToolCanceledState onRetry={restartWatch} retryLabel={t('common.retry')} />;
  }

  if (contentViewState === 'loading') {
    return (
      <ToolLoadingState
        label={
          sourceViewState === 'connecting'
            ? t('imageManagerTool.connecting')
            : t('common.loading')
        }
        onCancel={cancelWatch}
      />
    );
  }

  if (contentViewState === 'error') {
    return (
      <div className="flex h-auto min-h-0 flex-1 flex-col items-center justify-center gap-2 text-center">
        <Package size={28} weight="regular" className="text-muted-foreground" />
        <div className="text-sm font-medium text-foreground">
          {t('imageManagerTool.loadFailed')}
        </div>
        <div className="max-w-md text-xs text-muted-foreground">
          {contentError || t('imageManagerTool.loadFailedHint')}
        </div>
        <ToolActionButton
          variant="secondary"
          solid
          icon={ArrowsClockwise}
          label={t('imageManagerTool.refresh')}
          onPress={refreshList}
          className="mt-2"
        />
      </div>
    );
  }

  if (contentViewState === 'empty' || contentViewState === 'no-results') {
    return (
      <ToolEmptyState
        icon={Package}
        title={t(
          contentViewState === 'no-results'
            ? 'imageManagerTool.searchNoResults'
            : 'imageManagerTool.emptyTitle',
        )}
        hint={t(
          contentViewState === 'no-results'
            ? 'imageManagerTool.searchNoResultsHint'
            : 'imageManagerTool.emptyHint',
        )}
      />
    );
  }

  return (
    <ScrollArea
      className="min-h-0 flex-1 overscroll-contain [padding-inline-end:var(--overlay-scrollbar-size)]"
      edgeOverlay
      edgeOverlayTopClass="top-10"
      onViewport={setImageListViewport}
    >
      <Table className="min-w-[640px]" containerClassName="overflow-visible">
        <TableHeader className="sticky top-0 z-10 bg-background [&_tr]:border-b-0">
          <TableRow className="hover:bg-transparent [&>th]:bg-[color-mix(in_oklch,var(--muted)_45%,var(--background))] [&>th]:text-muted-foreground [&>th:first-child]:rounded-l-md [&>th:last-child]:rounded-r-md">
            <TableHead className="w-10 whitespace-nowrap">
              <Checkbox
                checked={allSelected}
                indeterminate={someSelected}
                onCheckedChange={(checked) => toggleAll(checked === true)}
                aria-label={t('imageManagerTool.selectAll')}
              />
            </TableHead>
            <TableHead className="w-[110px] whitespace-nowrap">
              {t('imageManagerTool.columnId')}
            </TableHead>
            <TableHead
              className="min-w-40"
              aria-sort={
                sortKey === 'name'
                  ? sortDirection === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'
              }
            >
              {sortableHeader('name', t('imageManagerTool.columnName'))}
            </TableHead>
            <TableHead
              className="w-[104px] whitespace-nowrap"
              aria-sort={
                sortKey === 'size'
                  ? sortDirection === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'
              }
            >
              {sortableHeader('size', t('imageManagerTool.columnSize'))}
            </TableHead>
            <TableHead
              className="w-[160px] whitespace-nowrap"
              aria-sort={
                sortKey === 'createdAt'
                  ? sortDirection === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'
              }
            >
              {sortableHeader('createdAt', t('imageManagerTool.columnCreated'))}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <VirtualTableSpacerRow height={imagePaddingTop} colSpan={5} />
          {imageVirtualRows.map((virtualRow) => {
            const row = filteredRows[virtualRow.index];
            const operationRows = operationRowsFor(row);
            const tagOperationAllowed =
              operationRows.length > 0 &&
              operationRows.every((item) => isNamedImageRow(item));
            const dockerOperationAllowed =
              sourceSupportsDockerMutations && tagOperationAllowed;
            const rowLabel = imageRowLabel(row, unnamed);
            const architectures = imageArchitectures(row.image);
            return (
              <ContextMenu key={row.key}>
                <ContextMenuTrigger
                  render={
                    <TableRow
                      ref={imageRowVirtualizer.measureElement}
                      data-index={virtualRow.index}
                      data-row-key={row.key}
                      data-state={selected.has(row.key) ? 'selected' : undefined}
                      className={`select-none border-b-0 hover:bg-transparent data-[state=selected]:bg-transparent [&>td]:transition-colors${
                        virtualRow.index % 2 === 1
                          ? ' [&>td]:bg-muted/30 [&>td:first-child]:rounded-l-md [&>td:last-child]:rounded-r-md'
                          : ''
                      } hover:[&>td]:bg-muted/50 hover:[&>td:first-child]:rounded-l-md hover:[&>td:last-child]:rounded-r-md data-[state=selected]:[&>td]:bg-muted data-[state=selected]:[&>td:first-child]:rounded-l-md data-[state=selected]:[&>td:last-child]:rounded-r-md`}
                    />
                  }
                >
                  <TableCell
                    className="cursor-default"
                    onPointerDown={(event) => startCheckboxDrag(event, row.key)}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <Checkbox
                      className="cursor-default"
                      checked={selected.has(row.key)}
                      onCheckedChange={(checked) => toggleRow(row.key, checked === true)}
                      aria-label={t('imageManagerTool.selectRow')}
                    />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="font-mono text-[12px]" title={row.image.id}>
                      {source.kind === 'registry'
                        ? row.image.digest
                          ? shortId(row.image.digest)
                          : t('imageManagerTool.emptyValue')
                        : shortId(row.image.id)}
                    </span>
                  </TableCell>
                  <TableCell className="min-w-40">
                    <div className="inline-flex items-center gap-2 whitespace-nowrap">
                      <Button
                        type="button"
                        variant="link"
                        size="xs"
                        className="h-auto justify-start p-0 text-left"
                        disabled={interactionBlocked}
                        title={t('imageManagerTool.viewName', { name: rowLabel })}
                        aria-label={t('imageManagerTool.viewName', { name: rowLabel })}
                        onClick={() => void viewRow(row)}
                      >
                        {rowLabel}
                      </Button>
                      {architectures.length > 0 ? (
                        <Badge
                          variant="secondary"
                          title={t('imageManagerTool.architectureHint', {
                            architectures: architectures.join(', '),
                          })}
                        >
                          {architectures.length === 1
                            ? architectures[0]
                            : t('imageManagerTool.architectureMulti')}
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {formatBytes(imageSizeBytes(row.image), i18n.language) ||
                      t('imageManagerTool.emptyValue')}
                  </TableCell>
                  <TableCell
                    className="whitespace-nowrap text-muted-foreground"
                    title={formatCreatedAt(row.image.createdAt, i18n.language)}
                  >
                    {formatCreatedAtCompact(row.image.createdAt, i18n.language)}
                  </TableCell>
                </ContextMenuTrigger>
                <ContextMenuContent className="min-w-48">
                  <ContextMenuGroup>
                    <ContextMenuItem
                      disabled={interactionBlocked}
                      onClick={() => copyImageNames(operationRows)}
                    >
                      <Copy data-icon="inline-start" weight="regular" />
                      {operationRows.length > 1
                        ? t('imageManagerTool.batchCopyName')
                        : t('imageManagerTool.copyName')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={interactionBlocked}
                      onClick={() => copyImageIds(operationRows)}
                    >
                      <IdentificationCard data-icon="inline-start" weight="regular" />
                      {operationRows.length > 1
                        ? t('imageManagerTool.batchCopyId')
                        : t('imageManagerTool.copyId')}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                  <ContextMenuSeparator />
                  <ContextMenuGroup>
                    <ContextMenuItem
                      disabled={actionBlocked}
                      onClick={() =>
                        operationRows.length === 1
                          ? void runExport(operationRows[0])
                          : void runBatchExport(operationRows)
                      }
                    >
                      <DownloadSimple data-icon="inline-start" weight="regular" />
                      {operationRows.length > 1
                        ? t('imageManagerTool.batchExport')
                        : t('imageManagerTool.exportTar')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={actionBlocked || !dockerOperationAllowed}
                      onClick={() => void runPull(operationRows)}
                    >
                      <CloudArrowDown data-icon="inline-start" weight="regular" />
                      {operationRows.length > 1
                        ? t('imageManagerTool.batchPullUpdate')
                        : t('imageManagerTool.pullUpdate')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={actionBlocked || !dockerOperationAllowed}
                      onClick={() => openPushDialog(operationRows)}
                    >
                      <UploadSimple data-icon="inline-start" weight="regular" />
                      {operationRows.length > 1
                        ? t('imageManagerTool.batchPushRemote')
                        : t('imageManagerTool.pushRemote')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={actionBlocked || !tagOperationAllowed}
                      onClick={() => openRenameDialog(operationRows)}
                    >
                      <PencilSimple data-icon="inline-start" weight="regular" />
                      {operationRows.length > 1
                        ? t('imageManagerTool.batchRename')
                        : t('imageManagerTool.rename')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={actionBlocked || !tagOperationAllowed}
                      onClick={() => openCopyTagDialog(operationRows)}
                    >
                      <Copy data-icon="inline-start" weight="regular" />
                      {operationRows.length > 1
                        ? t('imageManagerTool.batchCopyTagAction')
                        : t('imageManagerTool.copyTagAction')}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    variant="destructive"
                    disabled={actionBlocked || !sourceCanDelete}
                    onClick={() =>
                      setConfirm({
                        type: 'delete',
                        items: createImageDeleteItems(operationRows, source.kind, images),
                        sourceId: source.id,
                        sourceKind: source.kind,
                        sourceConfigKey,
                        deleteManifest: true,
                      })
                    }
                  >
                    <Trash data-icon="inline-start" weight="regular" />
                    {operationRows.length > 1
                      ? t('imageManagerTool.batchDelete')
                      : t('imageManagerTool.delete')}
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
          <VirtualTableSpacerRow height={imagePaddingBottom} colSpan={5} />
        </TableBody>
      </Table>
    </ScrollArea>
  );
}
