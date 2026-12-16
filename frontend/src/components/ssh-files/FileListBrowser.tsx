import {
  Archive,
  ArrowClockwise,
  ArrowsLeftRight,
  ArrowUpRight,
  CaretDown,
  CaretUp,
  CaretUpDown,
  Copy,
  DownloadSimple,
  FileArchive,
  FilePlus,
  FileText,
  Folder,
  FolderSimplePlus,
  HardDrives,
  Image,
  MagnifyingGlass,
  PencilSimple,
  Star,
  Trash,
  UploadSimple,
  Warning,
  XCircle,
} from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { RemoteFileEntry } from '../../../bindings/tinkerkit/models';
import type { useFileDrop } from '../fileDrop';
import {
  ToolCanceledState,
  ToolEmptyState,
  ToolLoadingState,
  useCheckboxDragSelect,
  VirtualTableSpacerRow,
} from '../shared';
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
import { Spinner } from '../ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import type { CreateEntryKind } from './CreateEntryDialog';
import {
  formatBytes,
  formatRemoteTimestamp,
  isArchivePath,
  isPreviewableImageFile,
  remoteFileIcon,
  remoteParent,
  type DirectoryLoadingPhase,
  type FileSortKey,
  type LoadingKind,
  type RemoteFileOperation,
  type SortDirection,
} from './model';

export function FileListBrowser({
  entries,
  sortedEntries,
  selected,
  setSelected,
  sourceID,
  sourceUsable,
  currentPath,
  searchActive,
  searching,
  loading,
  loadingSources,
  isLoading,
  hasSearchResults,
  directoryLoadingPhase,
  loadingDirectoryPath,
  loadingCanceled,
  error,
  activeSortKey,
  activeSortDirection,
  sizeValues,
  calculatingSizePaths,
  favoritePaths,
  isCurrentPathFavorite,
  favoritesSaving,
  operationRunning,
  probingPath,
  fileDrop,
  onChangeSort,
  onCancelLoading,
  onRetryCanceledLoading,
  onOpenManage,
  onReloadCurrentView,
  onNavigate,
  onOpenImagePreview,
  onOpenTextEditor,
  onDownloadSelected,
  onCalculateSize,
  onCopyPathToClipboard,
  onToggleFavorite,
  onRequestFileOperation,
  onRequestCreateEntry,
}: {
  entries: RemoteFileEntry[];
  sortedEntries: RemoteFileEntry[];
  selected: string[];
  setSelected: Dispatch<SetStateAction<string[]>>;
  sourceID: string;
  sourceUsable: boolean;
  currentPath: string;
  searchActive: boolean;
  searching: boolean;
  loading: boolean;
  loadingSources: boolean;
  isLoading: boolean;
  hasSearchResults: boolean;
  directoryLoadingPhase: DirectoryLoadingPhase;
  loadingDirectoryPath: string;
  loadingCanceled: LoadingKind | null;
  error: string;
  activeSortKey: FileSortKey | null | undefined;
  activeSortDirection: SortDirection;
  sizeValues: Record<string, number>;
  calculatingSizePaths: Set<string>;
  favoritePaths: string[];
  isCurrentPathFavorite: boolean;
  favoritesSaving: boolean;
  operationRunning: boolean;
  probingPath: string | null;
  fileDrop: Pick<ReturnType<typeof useFileDrop>, 'over' | 'dropProps'>;
  onChangeSort: (key: FileSortKey) => void;
  onCancelLoading: () => void;
  onRetryCanceledLoading: () => void;
  onOpenManage: () => void;
  onReloadCurrentView: () => void;
  onNavigate: (path: string) => void;
  onOpenImagePreview: (entry: RemoteFileEntry) => void;
  onOpenTextEditor: (entry: RemoteFileEntry, fallback?: 'download' | 'favorite') => void;
  onDownloadSelected: (paths: string[]) => void;
  onCalculateSize: (entry: RemoteFileEntry) => void;
  onCopyPathToClipboard: (paths: string[]) => void;
  onToggleFavorite: (path?: string, isFile?: boolean) => void;
  onRequestFileOperation: (operation: RemoteFileOperation, paths: string[]) => void;
  onRequestCreateEntry: (kind: CreateEntryKind) => void;
}) {
  const { t, i18n } = useTranslation();

  // 只渲染可视区域的行：远端目录可能很大，全量渲染会拖慢滚动与切换。
  const [fileListViewport, setFileListViewport] = useState<HTMLElement | null>(null);
  const fileRowVirtualizer = useVirtualizer({
    count: sortedEntries.length,
    getScrollElement: () => fileListViewport,
    estimateSize: () => 33,
    overscan: 12,
  });
  const fileVirtualRows = fileRowVirtualizer.getVirtualItems();
  const filePaddingTop = fileVirtualRows.length > 0 ? fileVirtualRows[0].start : 0;
  const filePaddingBottom =
    fileVirtualRows.length > 0
      ? fileRowVirtualizer.getTotalSize() - fileVirtualRows[fileVirtualRows.length - 1].end
      : 0;

  const startCheckboxDrag = useCheckboxDragSelect(
    (path) => selected.includes(path),
    (path, checked) =>
      setSelected((current) =>
        checked
          ? current.includes(path)
            ? current
            : [...current, path]
          : current.filter((item) => item !== path),
      ),
  );

  // 与下面渲染 Table 的分支保持同一条件：加载态、空态、错误态都不出现滚动遮罩。
  const fileListTableVisible =
    Boolean(sourceID) &&
    sourceUsable &&
    entries.length > 0 &&
    !loadingSources &&
    !(loading && !hasSearchResults) &&
    !(loadingCanceled && !hasSearchResults) &&
    !(error && !hasSearchResults);

  const operationPathsFor = (entryPath: string) =>
    selected.includes(entryPath) ? selected : [entryPath];

  const sortLabel = (key: FileSortKey) => {
    if (key === 'name') return t('sshFilesTool.name');
    if (key === 'size') return t('sshFilesTool.size');
    if (key === 'modifiedAt') return t('sshFilesTool.modified');
    return t('sshFilesTool.created');
  };

  const sortableHeader = (key: FileSortKey, label: string) => {
    const activeSort = activeSortKey === key;
    const directionLabel = activeSort
      ? activeSortDirection === 'asc'
        ? t('imageManagerTool.sortAscending')
        : t('imageManagerTool.sortDescending')
      : t('imageManagerTool.sortNotActive');
    return (
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 h-7 px-2 text-[10px] font-medium"
        aria-label={t('imageManagerTool.sortBy', {
          column: sortLabel(key),
          direction: directionLabel,
        })}
        disabled={searching}
        onClick={() => onChangeSort(key)}
      >
        {label}
        {activeSort ? (
          activeSortDirection === 'asc' ? (
            <CaretUp weight="regular" data-icon="inline-end" aria-hidden="true" />
          ) : (
            <CaretDown weight="regular" data-icon="inline-end" aria-hidden="true" />
          )
        ) : (
          <CaretUpDown weight="regular" data-icon="inline-end" aria-hidden="true" />
        )}
      </Button>
    );
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            data-over={fileDrop.over ? 'true' : undefined}
            aria-busy={isLoading}
            {...fileDrop.dropProps}
            className="group/file-drop relative min-h-0 flex-1"
          />
        }
      >
        <ScrollArea
          className="h-full [padding-inline-end:var(--overlay-scrollbar-size)]"
          edgeOverlay={fileListTableVisible}
          edgeOverlayTopClass="top-10"
          onViewport={setFileListViewport}
        >
          {fileDrop.over ? (
            <span className="sr-only" role="status">
              {t('fileDrop.release')}
            </span>
          ) : null}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border border-dashed border-primary bg-primary/10 px-4 py-3 text-primary opacity-0 group-data-[over=true]/file-drop:opacity-100 group-[.file-drop-target-active]/file-drop:opacity-100"
          >
            <span className="flex items-center gap-2 text-xs font-medium">
              <UploadSimple size={16} weight="regular" />
              {t('fileDrop.release')}
            </span>
          </div>
          {loadingSources ? (
            <ToolLoadingState
              className="h-full"
              label={t('sshFilesTool.loadingSources')}
              onCancel={onCancelLoading}
            />
          ) : loading && !hasSearchResults ? (
            <ToolLoadingState
              className="h-full"
              label={
                searching
                  ? t('sshFilesTool.searching')
                  : t(`sshFilesTool.${directoryLoadingPhase}`)
              }
              detail={searching ? undefined : loadingDirectoryPath}
              onCancel={onCancelLoading}
            />
          ) : loadingCanceled && !hasSearchResults ? (
            <ToolCanceledState
              className="h-full"
              onRetry={onRetryCanceledLoading}
              retryLabel={t('sshFilesTool.refresh')}
            />
          ) : !sourceID ? (
            <ToolEmptyState
              className="h-full"
              icon={HardDrives}
              title={t('sshFilesTool.empty')}
              hint={t('sshFilesTool.emptyHint')}
              action={
                <Button variant="outline" className="h-8 text-xs" onClick={onOpenManage}>
                  {t('sshFilesTool.addSource')}
                </Button>
              }
            />
          ) : !sourceUsable ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
              <Warning size={30} weight="regular" className="text-destructive" />
              <div className="text-sm font-medium text-foreground">
                {t('sshFilesTool.sshProfileMissing')}
              </div>
              <div className="max-w-sm text-xs text-muted-foreground">
                {t('sshFilesTool.sshProfileMissingHint')}
              </div>
            </div>
          ) : error && !hasSearchResults ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
              <XCircle size={30} weight="regular" className="text-destructive" />
              <div className="text-sm font-medium text-foreground">
                {t(searchActive ? 'sshFilesTool.searchFailed' : 'sshFilesTool.loadFailed')}
              </div>
              <div className="max-w-lg break-words text-xs text-muted-foreground">{error}</div>
              <Button
                variant="secondary"
                className="mt-1 h-8 text-xs"
                onClick={onReloadCurrentView}
              >
                <ArrowClockwise weight="regular" data-icon="inline-start" size={14} />
                {t('sshFilesTool.refresh')}
              </Button>
            </div>
          ) : entries.length === 0 ? (
            <ToolEmptyState
              className="h-full"
              icon={searchActive ? MagnifyingGlass : Folder}
              title={t(
                searchActive ? 'sshFilesTool.searchNoResults' : 'sshFilesTool.directoryEmpty',
              )}
              hint={t(
                searchActive
                  ? 'sshFilesTool.searchNoResultsHint'
                  : 'sshFilesTool.directoryEmptyHint',
              )}
            />
          ) : (
            <Table className="min-w-[840px] text-xs" containerClassName="overflow-visible">
              <TableHeader className="sticky top-0 z-10 bg-background [&_tr]:border-b-0">
                <TableRow className="hover:bg-transparent [&>th]:bg-[color-mix(in_oklch,var(--muted)_45%,var(--background))] [&>th]:text-muted-foreground [&>th:first-child]:rounded-l-md [&>th:last-child]:rounded-r-md">
                  <TableHead className="w-10 px-3 text-[10px] text-muted-foreground">
                    <Checkbox
                      checked={entries.length > 0 && selected.length === entries.length}
                      indeterminate={selected.length > 0 && selected.length < entries.length}
                      onCheckedChange={(checked) =>
                        setSelected(checked === true ? entries.map((item) => item.path) : [])
                      }
                      aria-label={t(
                        searchActive
                          ? 'sshFilesTool.selectAllSearchResults'
                          : 'sshFilesTool.selectAll',
                      )}
                    />
                  </TableHead>
                  <TableHead
                    className="min-w-[280px] text-[10px] text-muted-foreground"
                    aria-sort={
                      activeSortKey === 'name'
                        ? activeSortDirection === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    {sortableHeader('name', t('sshFilesTool.name'))}
                  </TableHead>
                  <TableHead
                    className="w-32 text-[10px] text-muted-foreground"
                    aria-sort={
                      activeSortKey === 'size'
                        ? activeSortDirection === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    {sortableHeader('size', t('sshFilesTool.size'))}
                  </TableHead>
                  <TableHead
                    className="w-44 text-[10px] text-muted-foreground"
                    aria-sort={
                      activeSortKey === 'modifiedAt'
                        ? activeSortDirection === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    {sortableHeader('modifiedAt', t('sshFilesTool.modified'))}
                  </TableHead>
                  <TableHead
                    className="w-44 text-[10px] text-muted-foreground"
                    aria-sort={
                      activeSortKey === 'createdAt'
                        ? activeSortDirection === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    {sortableHeader('createdAt', t('sshFilesTool.created'))}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <VirtualTableSpacerRow height={filePaddingTop} colSpan={5} />
                {fileVirtualRows.map((virtualRow) => {
                  const entry = sortedEntries[virtualRow.index];
                  const operationPaths = operationPathsFor(entry.path);
                  const archiveSelection = operationPaths.every(isArchivePath);
                  const parentPath = searchActive ? remoteParent(entry.path) : '';
                  const canFavoriteEntry = entry.isDir || !entry.isSymlink;
                  const canOpenInEditor = !entry.isDir && !entry.isSymlink;
                  const canPreviewImage = canOpenInEditor && isPreviewableImageFile(entry.path);
                  const probingEntry = probingPath === entry.path;
                  const isEntryFavorite = favoritePaths.includes(entry.path);
                  const EntryIcon = entry.isDir ? Folder : remoteFileIcon(entry.path);
                  return (
                    <ContextMenu key={entry.path}>
                      <ContextMenuTrigger
                        render={
                          <TableRow
                            ref={fileRowVirtualizer.measureElement}
                            data-index={virtualRow.index}
                            data-row-key={entry.path}
                            data-state={selected.includes(entry.path) ? 'selected' : undefined}
                            className={`group select-none border-b-0 hover:bg-transparent data-[state=selected]:bg-transparent [&>td]:transition-colors hover:[&>td]:bg-muted/50 data-[state=selected]:[&>td]:bg-muted hover:[&>td:first-child]:rounded-l-md hover:[&>td:last-child]:rounded-r-md data-[state=selected]:[&>td:first-child]:rounded-l-md data-[state=selected]:[&>td:last-child]:rounded-r-md ${
                              virtualRow.index % 2 === 1 && !selected.includes(entry.path)
                                ? '[&>td]:bg-muted/30 [&>td:first-child]:rounded-l-md [&>td:last-child]:rounded-r-md'
                                : ''
                            }`}
                          />
                        }
                      >
                        <TableCell
                          className="w-10 cursor-default px-3 py-2"
                          onPointerDown={(event) => startCheckboxDrag(event, entry.path)}
                        >
                          <Checkbox
                            className="cursor-default"
                            checked={selected.includes(entry.path)}
                            onCheckedChange={(checked) =>
                              setSelected((current) =>
                                checked
                                  ? [...current, entry.path]
                                  : current.filter((item) => item !== entry.path),
                              )
                            }
                            aria-label={entry.name}
                          />
                        </TableCell>
                        <TableCell className="min-w-[280px] max-w-0 py-2">
                          <div className="min-w-0 max-w-full">
                            <button
                              type="button"
                              className="flex w-full min-w-0 max-w-full items-center gap-2 text-left text-foreground outline-none hover:underline focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                              title={entry.path}
                              onClick={() => {
                                if (entry.isDir) onNavigate(entry.path);
                                else if (canPreviewImage) onOpenImagePreview(entry);
                                else if (canOpenInEditor) onOpenTextEditor(entry, 'download');
                                else onDownloadSelected([entry.path]);
                              }}
                            >
                              {probingEntry ? (
                                <Spinner className="shrink-0 text-muted-foreground" />
                              ) : (
                                <EntryIcon
                                  size={16}
                                  weight="regular"
                                  className="shrink-0 text-muted-foreground"
                                />
                              )}
                              <span className="min-w-0 truncate">{entry.name}</span>
                              {isEntryFavorite ? (
                                <Star
                                  size={12}
                                  weight="fill"
                                  aria-label={t('sshFilesTool.favorites')}
                                  className="shrink-0 text-muted-foreground"
                                />
                              ) : null}
                              {entry.isSymlink ? (
                                <ArrowUpRight
                                  size={11}
                                  aria-label={t('sshFilesTool.symbolicLink')}
                                  className="shrink-0 text-muted-foreground"
                                />
                              ) : null}
                            </button>
                            {parentPath ? (
                              <button
                                type="button"
                                className="block w-full min-w-0 max-w-full truncate text-left text-[10px] text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                                title={parentPath}
                                onClick={() => onNavigate(parentPath)}
                              >
                                {parentPath}
                              </button>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="w-32 py-2 text-muted-foreground">
                          {entry.isDir ? (
                            calculatingSizePaths.has(entry.path) ? (
                              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                                <Spinner className="size-3" />
                                {t('sshFilesTool.scanning')}
                              </span>
                            ) : sizeValues[entry.path] !== undefined ? (
                              formatBytes(sizeValues[entry.path])
                            ) : (
                              <Button
                                type="button"
                                variant="link"
                                size="xs"
                                className="h-auto p-0 underline underline-offset-2"
                                disabled={calculatingSizePaths.has(entry.path)}
                                onClick={() => onCalculateSize(entry)}
                              >
                                {t('sshFilesTool.calculate')}
                              </Button>
                            )
                          ) : (
                            formatBytes(entry.size)
                          )}
                        </TableCell>
                        <TableCell className="w-44 py-2 text-muted-foreground">
                          {formatRemoteTimestamp(entry.modifiedAt, i18n.language)}
                        </TableCell>
                        <TableCell className="w-44 py-2 text-muted-foreground">
                          {formatRemoteTimestamp(entry.createdAt, i18n.language)}
                        </TableCell>
                      </ContextMenuTrigger>
                      <ContextMenuContent className="min-w-44">
                        <ContextMenuGroup>
                          <ContextMenuItem
                            disabled={operationRunning}
                            onClick={() => onCopyPathToClipboard(operationPaths)}
                          >
                            <Copy size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchCopyPath'
                                : 'sshFilesTool.copyPath',
                            )}
                          </ContextMenuItem>
                          {canFavoriteEntry && operationPaths.length === 1 ? (
                            <ContextMenuItem
                              disabled={favoritesSaving}
                              onClick={() => onToggleFavorite(entry.path, !entry.isDir)}
                            >
                              <Star
                                size={14}
                                weight={isEntryFavorite ? 'fill' : 'regular'}
                                aria-hidden="true"
                              />
                              {t(
                                isEntryFavorite
                                  ? 'sshFilesTool.removeFavoritePath'
                                  : entry.isDir
                                    ? 'sshFilesTool.addFavoritePath'
                                    : 'sshFilesTool.addFavoriteFile',
                              )}
                            </ContextMenuItem>
                          ) : null}
                        </ContextMenuGroup>
                        <ContextMenuSeparator />
                        <ContextMenuGroup>
                          {canPreviewImage ? (
                            <ContextMenuItem onClick={() => onOpenImagePreview(entry)}>
                              <Image size={14} weight="regular" aria-hidden="true" />
                              {t('sshFilesTool.previewImage')}
                            </ContextMenuItem>
                          ) : null}
                          {canOpenInEditor ? (
                            <ContextMenuItem onClick={() => onOpenTextEditor(entry)}>
                              <FileText size={14} weight="regular" aria-hidden="true" />
                              {t('sshFilesTool.openWithEditor')}
                            </ContextMenuItem>
                          ) : null}
                          <ContextMenuItem
                            disabled={operationRunning}
                            onClick={() => onRequestFileOperation('copy', operationPaths)}
                          >
                            <Copy size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchCopy'
                                : 'sshFilesTool.copy',
                            )}
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={operationRunning}
                            onClick={() => onRequestFileOperation('move', operationPaths)}
                          >
                            <ArrowsLeftRight size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchMove'
                                : 'sshFilesTool.move',
                            )}
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={operationRunning}
                            onClick={() => onRequestFileOperation('rename', operationPaths)}
                          >
                            <PencilSimple size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchRename'
                                : 'sshFilesTool.rename',
                            )}
                          </ContextMenuItem>
                          <ContextMenuItem
                            variant="destructive"
                            disabled={operationRunning}
                            onClick={() => onRequestFileOperation('delete', operationPaths)}
                          >
                            <Trash size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchDelete'
                                : 'sshFilesTool.delete',
                            )}
                          </ContextMenuItem>
                        </ContextMenuGroup>
                        <ContextMenuSeparator />
                        <ContextMenuGroup>
                          <ContextMenuItem
                            disabled={operationRunning || !archiveSelection}
                            onClick={() => onRequestFileOperation('extract', operationPaths)}
                          >
                            <FileArchive size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchExtract'
                                : 'sshFilesTool.extract',
                            )}
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={operationRunning}
                            onClick={() => onRequestFileOperation('compress', operationPaths)}
                          >
                            <Archive size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchCompress'
                                : 'sshFilesTool.compress',
                            )}
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={operationRunning}
                            onClick={() => onDownloadSelected(operationPaths)}
                          >
                            <DownloadSimple size={14} weight="regular" aria-hidden="true" />
                            {t(
                              operationPaths.length > 1
                                ? 'sshFilesTool.batchDownload'
                                : 'sshFilesTool.download',
                            )}
                          </ContextMenuItem>
                        </ContextMenuGroup>
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
                <VirtualTableSpacerRow height={filePaddingBottom} colSpan={5} />
              </TableBody>
            </Table>
          )}
        </ScrollArea>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        <ContextMenuGroup>
          <ContextMenuItem
            disabled={!sourceUsable || isLoading}
            onClick={() => onCopyPathToClipboard([currentPath])}
          >
            <Copy size={14} weight="regular" aria-hidden="true" />
            {t('sshFilesTool.copyPath')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!sourceUsable || isLoading}
            onClick={() => onRequestCreateEntry('file')}
          >
            <FilePlus size={14} weight="regular" aria-hidden="true" />
            {t('sshFilesTool.createFile')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!sourceUsable || isLoading}
            onClick={() => onRequestCreateEntry('folder')}
          >
            <FolderSimplePlus size={14} weight="regular" aria-hidden="true" />
            {t('sshFilesTool.createFolder')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!sourceUsable || isLoading || favoritesSaving}
            onClick={() => onToggleFavorite()}
          >
            <Star
              size={14}
              weight={isCurrentPathFavorite ? 'fill' : 'regular'}
              aria-hidden="true"
            />
            {t(
              isCurrentPathFavorite
                ? 'sshFilesTool.removeFavoritePath'
                : 'sshFilesTool.addFavoritePath',
            )}
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem disabled={!sourceUsable || isLoading} onClick={onReloadCurrentView}>
            <ArrowClockwise size={14} weight="regular" aria-hidden="true" />
            {t('sshFilesTool.refresh')}
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
}
