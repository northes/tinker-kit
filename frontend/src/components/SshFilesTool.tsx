import {
  ArrowClockwise,
  CaretDown,
  CaretRight,
  Check,
  Funnel,
  ListDashes,
  Star,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { Events } from '@wailsio/runtime';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWorkspaceTabTitle } from '../app/workspace-tab-title';
import type { DiffCompareSourceReporter } from '../lib/diff-compare-source';
import type { RemoteTextEditorContent } from './RemoteTextEditorDialog';
import { ScrollableText } from './ScrollableText';
import {
  CalculateRemoteSize,
  CancelFileTask,
  CreateRemoteDirectory,
  CreateRemoteTextFile,
  GetFileTasks,
  GetRemoteFileEntry,
  OperateRemoteFiles,
  ResolveRemoteFileTask,
  SaveFileSources,
  StartFileDownload,
  StartRemoteFileOperation,
} from '../../bindings/tinkerkit/fileservice';
import type { FileTaskSnapshot, RemoteFileEntry } from '../../bindings/tinkerkit/models';
import type { FileTask } from '../../bindings/tinkerkit/internal/sshfile/models';
import { ConfirmDialog } from './ConfirmDialog';
import { useFileDrop } from './fileDrop';
import {
  ToolActionButton,
  ToolHeaderField,
  ToolLayout,
  ToolLayoutContent,
  ToolLayoutFooter,
  ToolLayoutToolbar,
  ToolSearchField,
  toolHeaderControlClassName,
} from './shared';
import {
  archiveStem,
  basename,
  directoryListingKey,
  errorMessage,
  fileSourceTabHostName,
  isEditableTextFile,
  isPreviewableImageFile,
  isRemotePathNotFound,
  normalizeRemotePath,
  remoteParent,
  timestampMillis,
  type FileSortKey,
  type ManagedFileSource,
  type OperationConflictState,
  type OperationDialogState,
  type RemoteFileOperation,
  type RemoteOperationRunResult,
  type SortDirection,
} from './ssh-files/model';
import { TaskProgressMeter } from './ssh-files/TaskProgressMeter';
import { CreateEntryDialog, type CreateEntryKind } from './ssh-files/CreateEntryDialog';
import { FileListBrowser } from './ssh-files/FileListBrowser';
import {
  DeleteConfirmDialog,
  OperationConflictDialog,
} from './ssh-files/FileOperationConfirmDialogs';
import { FileOperationDialog } from './ssh-files/FileOperationDialog';
import { FileSourceManagerDialog } from './ssh-files/FileSourceManagerDialog';
import { RemoteImagePreviewShell } from './ssh-files/RemoteImagePreviewShell';
import { UploadDialog } from './ssh-files/UploadDialog';
import { useRemoteFileBrowser } from './ssh-files/useRemoteFileBrowser';
import { useSSHProfiles } from './SSHProfileManagerDialog';
import { SourceCombobox } from './SourceCombobox';
import { openTaskCenter } from './TaskCenter';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Input } from './ui/input';
import { ScrollArea } from './ui/scroll-area';
import { Spinner } from './ui/spinner';
import { Switch } from './ui/switch';
import { toast } from './ui/toast';

const RemoteTextEditorDialog = lazy(async () => ({
  default: (await import('./RemoteTextEditorDialog')).RemoteTextEditorDialog,
}));
const RemoteImagePreviewDialog = lazy(async () => ({
  default: (await import('./RemoteImagePreviewDialog')).RemoteImagePreviewDialog,
}));

type Props = {
  active: boolean;
  onCompareSourceChange: DiffCompareSourceReporter;
  locate?: { id: number; sourceID: string; path: string } | null;
};
type TextProbeFallback = 'download' | 'favorite';

type EditingFile = Pick<RemoteFileEntry, 'path' | 'name'> & {
  probe?: { fallback: TextProbeFallback; viewKey: string };
};
type PreviewableImage = Pick<RemoteFileEntry, 'path' | 'name' | 'size'>;
type PreviewingImage = PreviewableImage & { viewKey: string };

type CreateEntryTarget = {
  kind: CreateEntryKind;
  sourceID: string;
  parentPath: string;
  showHidden: boolean;
  viewKey: string;
  cacheScope: string;
};

export default function SshFilesTool({ active, locate = null, onCompareSourceChange }: Props) {
  const { t, i18n } = useTranslation();
  const sourceLabelId = useId();
  const { profiles } = useSSHProfiles();
  const [sortKey, setSortKey] = useState<FileSortKey>('name');
  const [searchSort, setSearchSort] = useState<{
    revision: number;
    key: FileSortKey;
    direction: SortDirection;
  } | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [sizeValues, setSizeValues] = useState<Record<string, number>>({});
  const [tasks, setTasks] = useState<FileTask[]>([]);
  const [manageOpen, setManageOpen] = useState(false);
  const [savingManage, setSavingManage] = useState(false);
  const [uploadPaths, setUploadPaths] = useState<string[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadTarget, setUploadTarget] = useState('/');
  const [operationDialog, setOperationDialog] = useState<OperationDialogState>(null);
  const [operationConflict, setOperationConflict] = useState<OperationConflictState>(null);
  const [deletePaths, setDeletePaths] = useState<string[] | null>(null);
  const [operationError, setOperationError] = useState('');
  const [operationRunning, setOperationRunning] = useState(false);
  const [editingFile, setEditingFile] = useState<EditingFile | null>(null);
  const [previewingImage, setPreviewingImage] = useState<PreviewingImage | null>(null);
  const editingFileName = editingFile?.name ?? '';
  const reportEditorContent = useCallback(
    (content: RemoteTextEditorContent | null) => {
      onCompareSourceChange({
        toolId: 'ssh-files',
        text: content?.text ?? '',
        editorOpen: content !== null,
        ready: content?.ready ?? false,
        fileName: editingFileName,
      });
    },
    [editingFileName, onCompareSourceChange],
  );
  const [createEntryTarget, setCreateEntryTarget] = useState<CreateEntryTarget | null>(null);
  const [favoritesSaving, setFavoritesSaving] = useState(false);
  const [pendingFavoriteRemoval, setPendingFavoriteRemoval] = useState<{
    sourceID: string;
    path: string;
  } | null>(null);
  const favoriteRequestRef = useRef<ReturnType<typeof GetRemoteFileEntry> | null>(null);

  const refreshedUploadTasks = useRef(new Set<string>());
  const refreshedOperationTasks = useRef(new Set<string>());
  const handledConflictTasks = useRef(new Set<string>());
  const handledLocateRef = useRef<number | null>(null);
  const taskRevisionRef = useRef(0);
  const {
    currentPath,
    sourceID,
    activeSourceProfileID,
    profileListingKey,
    reloadCurrentView,
    sourceUsable,
    loadingSources,
    sourcesLoaded,
    loading,
    searching,
    searchRevision,
    setError,
    resetSearchState,
    loadDirectory,
    showHidden,
    selected,
    entries,
    setSelected,
    source,
    favoritePaths,
    sources,
    setSources,
    missingFavoritePath,
    setMissingFavoritePath,
    navigate,
    searchActive,
    setEntries,
    setSourceID,
    searchMode,
    searchScope,
    setLoading,
    setPathEditing,
    setCurrentPath,
    setShowHidden,
    executeSearch,
    searchInput,
    setSearchInput,
    setSearchMode,
    setSearchScope,
    pathEditing,
    pathInput,
    setPathInput,
    breadcrumbs,
    isCurrentPathFavorite,
    cancelLoading,
    directoryLoadingPhase,
    loadingDirectoryPath,
    loadingCanceled,
    retryCanceledLoading,
    error,
    directoryCache,
  } = useRemoteFileBrowser({ active, profiles, manageOpen });
  // 来源还没加载完（source 为空）或配置已失效时不上报。
  useWorkspaceTabTitle(fileSourceTabHostName(source, profiles));
  const currentPathRef = useRef(currentPath);
  const pathEditInputWrapRef = useRef<HTMLDivElement>(null);
  const pathEditInputRef = useRef<HTMLInputElement>(null);
  const creationViewKeyRef = useRef('');
  creationViewKeyRef.current = directoryListingKey(
    sourceID,
    activeSourceProfileID,
    profileListingKey,
    currentPath,
    showHidden,
  );

  // 嗅探只在列表本身换掉（来源、目录、显示隐藏文件、配置）时作废；搜索刷新和后台任务刷新
  // 都不该静默吞掉用户已经点击的文件。
  const probeViewKey = creationViewKeyRef.current;
  if (editingFile?.probe && editingFile.probe.viewKey !== probeViewKey) {
    setEditingFile(null);
  }
  // 图片预览同样只在列表本身换掉时作废，搜索和后台刷新不该关掉正在看的图。
  if (previewingImage && previewingImage.viewKey !== probeViewKey) {
    setPreviewingImage(null);
  }

  const applyTaskSnapshot = useCallback((snapshot: FileTaskSnapshot) => {
    if (snapshot.revision < taskRevisionRef.current) return;
    taskRevisionRef.current = snapshot.revision;
    const nextTasks = snapshot.tasks ?? [];
    setTasks(nextTasks);
    setSizeValues((current) => {
      const next = { ...current };
      for (const task of nextTasks) {
        if (task.type === 'size' && task.status === 'success' && task.target)
          next[task.target] = task.completed;
      }
      return next;
    });
  }, []);

  const refreshAfterTextSave = () => {
    if (editingFile) {
      const parent = remoteParent(editingFile.path);
      const prefix = [sourceID, activeSourceProfileID, profileListingKey].join('\0') + '\0';
      for (const [key, listing] of directoryCache) {
        if (key.startsWith(prefix) && listing.path === parent) directoryCache.delete(key);
      }
    }
    reloadCurrentView();
  };

  useEffect(() => {
    currentPathRef.current = currentPath;
  }, [currentPath]);

  const beginPathEditing = useCallback(() => {
    if (!sourceUsable || loadingSources || loading || searching) return;
    setPathInput(currentPath);
    setPathEditing(true);
  }, [sourceUsable, loadingSources, loading, searching, currentPath, setPathInput, setPathEditing]);

  useEffect(() => {
    if (!pathEditing) return;
    // 监听 pointerdown 而不是 click：打开编辑的是 click，所以这里不会把自己那一下当成点外部。
    const handlePointerDown = (event: PointerEvent) => {
      const wrap = pathEditInputWrapRef.current;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (wrap?.contains(target)) return;
      setPathInput(currentPath);
      setPathEditing(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [pathEditing, currentPath, setPathInput, setPathEditing]);

  useEffect(() => {
    if (!pathEditing) return;
    // 编辑在 click 之后才打开，此时鼠标的聚焦默认动作已经过去，这里聚焦不会被抹掉。
    const input = pathEditInputRef.current;
    if (!input) return;
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, [pathEditing]);

  const handlePathBarClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (pathEditing) return;
      if (!sourceUsable || loadingSources || loading || searching) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      // 面包屑、工具栏按钮和浮层滚动态的滚动条都有自己的行为。
      if (target.closest('button, a, [role="menuitem"], [role="menu"], .os-scrollbar')) return;
      beginPathEditing();
    },
    [pathEditing, sourceUsable, loadingSources, loading, searching, beginPathEditing],
  );

  const openUploadDialog = useCallback((paths: string[], target: string) => {
    if (!paths.length) return;
    setUploadPaths(paths);
    setUploadTarget(target);
    setUploadOpen(true);
  }, []);

  const fileDrop = useFileDrop({
    id: 'ssh-files-drop-zone',
    enabled: active && sourceUsable && !loadingSources && !loading && !searching,
    pick: {
      Title: t('sshFilesTool.chooseUpload'),
      ButtonText: t('sshFilesTool.choose'),
      CanChooseFiles: true,
      CanChooseDirectories: true,
      AllowsMultipleSelection: true,
    },
    onPaths: (paths) => openUploadDialog(paths, currentPathRef.current),
    onError: (reason) => setError(errorMessage(reason)),
  });

  useEffect(() => {
    if (!active) return;
    void GetFileTasks()
      .then(applyTaskSnapshot)
      .catch(() => undefined);
    const offTasks = Events.On('ssh-files:tasks', (event) =>
      applyTaskSnapshot(event.data as FileTaskSnapshot),
    );
    return () => {
      offTasks();
    };
  }, [active, applyTaskSnapshot]);

  useEffect(() => {
    if (!active || !sourceUsable) return;
    for (const task of tasks) {
      if (
        task.type !== 'upload' ||
        task.status !== 'success' ||
        task.target !== currentPath ||
        refreshedUploadTasks.current.has(task.id)
      ) {
        continue;
      }
      refreshedUploadTasks.current.add(task.id);
      resetSearchState();
      void loadDirectory(sourceID, currentPath, showHidden, true);
    }
  }, [
    active,
    currentPath,
    loadDirectory,
    resetSearchState,
    showHidden,
    sourceID,
    sourceUsable,
    tasks,
  ]);

  useEffect(() => {
    if (
      !active ||
      !locate ||
      locate.id === handledLocateRef.current ||
      loadingSources ||
      !sourcesLoaded
    ) {
      return;
    }
    handledLocateRef.current = locate.id;
    // 来源已被删掉时不要落到当前机器的同名路径上。
    if (!sources.some((item) => item.id === locate.sourceID)) return;
    if (locate.sourceID !== sourceID) setSourceID(locate.sourceID);
    navigate(locate.path, 'normal', { force: true });
  }, [active, locate, loadingSources, navigate, sourceID, sources, sourcesLoaded]);

  useEffect(() => {
    for (const task of tasks) {
      if (task.status !== 'conflict') {
        handledConflictTasks.current.delete(task.id);
      }
    }
    if (!active || !sourceUsable || operationConflict) return;
    const conflictTask = tasks.find(
      (task) =>
        task.sourceID === sourceID &&
        (task.type === 'copy' || task.type === 'move') &&
        task.status === 'conflict' &&
        task.paths?.length &&
        task.conflicts?.length &&
        !handledConflictTasks.current.has(task.id),
    );
    if (!conflictTask) return;
    handledConflictTasks.current.add(conflictTask.id);
    setOperationError('');
    setOperationConflict({
      taskID: conflictTask.id,
      operation: conflictTask.type === 'copy' ? 'copy' : 'move',
      paths: conflictTask.paths ?? [],
      target: conflictTask.target ?? '/',
      value: conflictTask.target ?? '/',
      conflicts: conflictTask.conflicts ?? [],
    });
  }, [active, operationConflict, sourceID, sourceUsable, tasks]);

  useEffect(() => {
    if (!active || !sourceUsable) return;
    for (const task of tasks) {
      if (
        task.sourceID !== sourceID ||
        task.status !== 'success' ||
        !['copy', 'move', 'extract', 'compress'].includes(task.type) ||
        refreshedOperationTasks.current.has(task.id)
      ) {
        continue;
      }
      refreshedOperationTasks.current.add(task.id);
      resetSearchState();
      void loadDirectory(sourceID, currentPath, showHidden, true);
    }
  }, [
    active,
    currentPath,
    loadDirectory,
    resetSearchState,
    showHidden,
    sourceID,
    sourceUsable,
    t,
    tasks,
  ]);

  const copyPathToClipboard = async (pathValues: string[]) => {
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(pathValues.join('\n'));
      toast.add({ title: t('sshFilesTool.pathCopied'), type: 'success' });
    } catch {
      toast.add({ title: t('sshFilesTool.copyPathFailed'), type: 'error' });
    }
  };

  useEffect(
    () => () => {
      favoriteRequestRef.current?.cancel();
      favoriteRequestRef.current = null;
    },
    [sourceID, activeSourceProfileID, profileListingKey],
  );

  const openTextEditor = (entry: RemoteFileEntry, fallback?: TextProbeFallback) => {
    if (editingFile?.path === entry.path) {
      // 同一文件已经在编辑器里：普通点击保持现状（读取 effect 依赖没变，重新挂嗅探会卡在空弹窗）。
      // 显式打开则把在途嗅探升级为显式打开，直接显示编辑器与它自己的错误。
      if (editingFile.probe && fallback === undefined) {
        setEditingFile({ ...editingFile, probe: undefined });
      }
      return;
    }
    // 列表或右键打开一律优先于尚未返回的收藏预查询，避免晚到的收藏结果顶掉刚打开的文件。
    favoriteRequestRef.current?.cancel();
    favoriteRequestRef.current = null;
    setEditingFile({
      path: entry.path,
      name: entry.name,
      probe:
        fallback && !isEditableTextFile(entry.path)
          ? { fallback, viewKey: probeViewKey }
          : undefined,
    });
  };

  const openImagePreview = (entry: PreviewableImage) => {
    if (previewingImage?.path === entry.path) return;
    favoriteRequestRef.current?.cancel();
    favoriteRequestRef.current = null;
    setPreviewingImage({
      path: entry.path,
      name: entry.name,
      size: entry.size,
      viewKey: creationViewKeyRef.current,
    });
  };

  const openFavorite = async (path: string) => {
    if (!sourceUsable) return;
    favoriteRequestRef.current?.cancel();
    const request = GetRemoteFileEntry(sourceID, path);
    favoriteRequestRef.current = request;
    try {
      const entry = await request;
      if (favoriteRequestRef.current !== request) return;
      if (entry.isDir) navigate(path, 'favorite');
      else if (!entry.isSymlink && isPreviewableImageFile(entry.path)) openImagePreview(entry);
      else if (!entry.isSymlink) openTextEditor(entry, 'favorite');
      else toast.add({ title: t('sshFilesTool.favoriteFileNotEditable'), type: 'error' });
    } catch (reason) {
      if (favoriteRequestRef.current !== request) return;
      if (isRemotePathNotFound(reason)) {
        setMissingFavoritePath({ sourceID, path, previousPath: currentPath });
      } else {
        toast.add({
          title: t('sshFilesTool.favoriteOpenFailed'),
          description: errorMessage(reason),
          type: 'error',
        });
      }
    } finally {
      if (favoriteRequestRef.current === request) favoriteRequestRef.current = null;
    }
  };

  const toggleFavorite = async (pathValue = currentPath, isFile = false) => {
    if (!sourceUsable || !source || favoritesSaving) return;
    const normalizedPath = normalizeRemotePath(pathValue);
    const isFavorite = favoritePaths.includes(normalizedPath);
    const isCurrentPath = normalizedPath === currentPath;
    const nextFavoritePaths = isFavorite
      ? favoritePaths.filter((favoritePath) => favoritePath !== normalizedPath)
      : [...favoritePaths, normalizedPath];
    const nextSources = sources.map((item) =>
      item.id === sourceID ? { ...item, favoritePaths: nextFavoritePaths } : item,
    );
    setFavoritesSaving(true);
    try {
      await SaveFileSources(nextSources);
      setSources(nextSources);
      toast.add({
        title: t(
          isFile
            ? isFavorite
              ? 'sshFilesTool.favoriteFileRemoved'
              : 'sshFilesTool.favoriteFileAdded'
            : isCurrentPath
              ? isFavorite
                ? 'sshFilesTool.favoriteRemoved'
                : 'sshFilesTool.favoriteAdded'
              : isFavorite
                ? 'sshFilesTool.favoritePathRemoved'
                : 'sshFilesTool.favoritePathAdded',
        ),
        type: 'success',
      });
    } catch (reason) {
      toast.add({
        title: t('sshFilesTool.favoriteSaveFailed'),
        description: errorMessage(reason),
        type: 'error',
      });
    } finally {
      setFavoritesSaving(false);
    }
  };

  const removeFavoritePath = async (
    pending: { sourceID: string; path: string; previousPath?: string } | null,
  ) => {
    if (!pending || favoritesSaving) return;
    const targetSource = sources.find((item) => item.id === pending.sourceID);
    if (!targetSource) {
      setMissingFavoritePath(null);
      setPendingFavoriteRemoval(null);
      return;
    }
    const currentFavoritePaths = targetSource.favoritePaths ?? [];
    const nextFavoritePaths = currentFavoritePaths.filter(
      (pathValue) => pathValue !== pending.path,
    );
    if (nextFavoritePaths.length === currentFavoritePaths.length) {
      setMissingFavoritePath(null);
      setPendingFavoriteRemoval(null);
      return;
    }
    const nextSources = sources.map((item) =>
      item.id === pending.sourceID ? { ...item, favoritePaths: nextFavoritePaths } : item,
    );
    setFavoritesSaving(true);
    try {
      await SaveFileSources(nextSources);
      setSources(nextSources);
      setMissingFavoritePath(null);
      setPendingFavoriteRemoval(null);
      if (
        sourceID === pending.sourceID &&
        pending.previousPath !== undefined &&
        pending.previousPath !== pending.path
      ) {
        navigate(pending.previousPath);
      }
      toast.add({ title: t('sshFilesTool.favoritePathRemoved'), type: 'success' });
    } catch (reason) {
      toast.add({
        title: t('sshFilesTool.favoritePathRemoveFailed'),
        description: errorMessage(reason),
        type: 'error',
      });
    } finally {
      setFavoritesSaving(false);
    }
  };

  const requestCreateEntry = (kind: CreateEntryKind) => {
    if (!sourceUsable || isLoading) return;
    setCreateEntryTarget({
      kind,
      sourceID,
      parentPath: currentPath,
      showHidden,
      viewKey: creationViewKeyRef.current,
      cacheScope: [sourceID, activeSourceProfileID, profileListingKey].join('\0') + '\0',
    });
  };

  const executeCreateEntry = async (name: string) => {
    const target = createEntryTarget;
    if (!target || !sourceUsable || target.viewKey !== creationViewKeyRef.current) {
      throw new Error(t('sshFilesTool.createContextChanged'));
    }
    const remotePath = normalizeRemotePath(`${target.parentPath}/${name}`);
    if (target.kind === 'file') await CreateRemoteTextFile(target.sourceID, remotePath);
    else await CreateRemoteDirectory(target.sourceID, remotePath);

    // 失效原始目录的所有可见性缓存，异步完成后不能将用户带回旧来源或旧目录。
    for (const [key, listing] of directoryCache) {
      if (key.startsWith(target.cacheScope) && listing.path === target.parentPath) {
        directoryCache.delete(key);
      }
    }
    if (target.viewKey === creationViewKeyRef.current) {
      resetSearchState();
      await loadDirectory(target.sourceID, target.parentPath, target.showHidden, true);
    }
    toast.add({
      title: t(target.kind === 'file' ? 'sshFilesTool.fileCreated' : 'sshFilesTool.folderCreated'),
      type: 'success',
    });
  };

  const requestFileOperation = (operation: RemoteFileOperation, paths: string[]) => {
    if (!sourceUsable) return;
    const normalizedPaths = Array.from(new Set(paths.map(normalizeRemotePath)));
    if (!normalizedPaths.length) return;
    if (operation === 'rename') {
      normalizedPaths.sort((left, right) => right.split('/').length - left.split('/').length);
    }
    setOperationError('');
    if (operation === 'delete') {
      setDeletePaths(normalizedPaths);
      return;
    }
    const value =
      operation === 'rename'
        ? basename(normalizedPaths[0])
        : operation === 'compress'
          ? normalizeRemotePath(
              `${currentPath}/${normalizedPaths.length === 1 ? `${basename(normalizedPaths[0])}.tar.gz` : 'archive.tar.gz'}`,
            )
          : operation === 'extract'
            ? normalizedPaths.length === 1
              ? normalizeRemotePath(
                  `${remoteParent(normalizedPaths[0])}/${archiveStem(normalizedPaths[0])}`,
                )
              : currentPath
            : currentPath;
    setOperationDialog({
      operation,
      paths: normalizedPaths,
      value,
      renameForm:
        operation === 'rename'
          ? {
              mode: normalizedPaths.length === 1 ? 'custom' : 'prefix',
              value: normalizedPaths.length === 1 ? basename(normalizedPaths[0]) : '',
              find: '',
              replacement: '',
            }
          : undefined,
    });
  };

  const runRemoteOperation = async (
    operation: RemoteFileOperation,
    paths: string[],
    target: string,
    conflictPolicy = '',
  ): Promise<RemoteOperationRunResult> => {
    if (!sourceUsable || operationRunning) return { status: 'failed' };
    setOperationRunning(true);
    setOperationError('');
    try {
      if (['copy', 'move', 'extract', 'compress'].includes(operation)) {
        const snapshot = await StartRemoteFileOperation(
          sourceID,
          operation,
          paths,
          target,
          conflictPolicy,
        );
        applyTaskSnapshot(snapshot);
        setSelected([]);
        return { status: 'started' };
      }
      const result = await OperateRemoteFiles(sourceID, operation, paths, target, conflictPolicy);
      if (result?.conflicts?.length) {
        return { status: 'conflict', paths: result.conflicts };
      }
      resetSearchState();
      setSelected([]);
      await loadDirectory(sourceID, currentPath, showHidden, true);
      toast.add({
        title: t('sshFilesTool.operationSucceeded', {
          operation: t(`sshFilesTool.${operation}`),
        }),
        type: 'success',
      });
      return { status: 'completed' };
    } catch (reason) {
      setOperationError(errorMessage(reason));
      return { status: 'failed' };
    } finally {
      setOperationRunning(false);
    }
  };

  const restoreOperationDialog = () => {
    if (!operationConflict) return;
    const current = operationConflict;
    setOperationConflict(null);
    setOperationError('');
    setOperationDialog({
      operation: current.operation,
      paths: current.paths,
      value: current.value,
    });
  };

  const cancelOperationConflict = () => {
    if (!operationConflict) return;
    void CancelFileTask(operationConflict.taskID).catch((reason) => {
      setOperationError(errorMessage(reason));
    });
    restoreOperationDialog();
  };

  const resolveOperationConflict = async (conflictPolicy: 'overwrite' | 'keep-both') => {
    if (!operationConflict || operationRunning) return;
    const current = operationConflict;
    setOperationRunning(true);
    setOperationError('');
    try {
      const snapshot = await ResolveRemoteFileTask(current.taskID, conflictPolicy);
      applyTaskSnapshot(snapshot);
      setSelected([]);
      setOperationConflict(null);
    } catch (reason) {
      setOperationError(errorMessage(reason));
    } finally {
      setOperationRunning(false);
    }
  };

  const executeDelete = async () => {
    if (!deletePaths || operationRunning) return;
    const result = await runRemoteOperation('delete', deletePaths, '');
    if (result.status === 'completed') {
      setDeletePaths(null);
    }
  };

  const downloadSelected = async (paths: string[], options?: { keepSelection?: boolean }) => {
    if (!sourceUsable) return;
    try {
      const snapshot = await StartFileDownload(sourceID, paths);
      applyTaskSnapshot(snapshot);
      // 嗅探回退下载是用户单击后异步到达的，不能顺手清掉他这期间勾选的其它文件。
      if (!options?.keepSelection) setSelected([]);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const finishTextProbe = (errorKey: string | null) => {
    if (!editingFile?.probe) return false;
    if (
      errorKey === 'errors.sshFile.textInvalidEncoding' ||
      errorKey === 'errors.sshFile.textTooLarge' ||
      errorKey === 'errors.sshFile.textNotRegular'
    ) {
      setEditingFile(null);
      if (editingFile.probe.fallback === 'download')
        void downloadSelected([editingFile.path], { keepSelection: true });
      else toast.add({ title: t('sshFilesTool.favoriteFileNotEditable'), type: 'error' });
      return true;
    }
    setEditingFile({ ...editingFile, probe: undefined });
    return false;
  };

  const saveManagedSources = async (next: ManagedFileSource[]) => {
    setSavingManage(true);
    try {
      await SaveFileSources(next);
      setSources(next);
      setSourceID((current) =>
        next.some((item) => item.id === current) ? current : (next[0]?.id ?? ''),
      );
    } finally {
      setSavingManage(false);
    }
  };

  const calculateSize = async (entry: RemoteFileEntry) => {
    if (!sourceUsable) return;
    try {
      const snapshot = await CalculateRemoteSize(sourceID, entry.path);
      applyTaskSnapshot(snapshot);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const activeTasks = tasks.filter(
    (task) => task.status === 'queued' || task.status === 'running' || task.status === 'scanning',
  );
  const activeSearchSort = searchSort?.revision === searchRevision ? searchSort : null;
  const activeSortKey = searchActive ? (searching ? null : activeSearchSort?.key) : sortKey;
  const activeSortDirection = searchActive ? (activeSearchSort?.direction ?? 'asc') : sortDirection;
  const sortedEntries = useMemo(() => {
    // 搜索默认保持发现顺序，新结果始终追加；完成后才允许用户主动排序。
    if (!activeSortKey) return entries;
    const direction = activeSortDirection === 'asc' ? 1 : -1;
    return [...entries].sort((left, right) => {
      if (left.isDir !== right.isDir) return left.isDir ? -1 : 1;

      if (activeSortKey === 'name') {
        return (
          left.name.localeCompare(right.name, i18n.language, {
            sensitivity: 'base',
            numeric: true,
          }) * direction
        );
      }

      const leftValue =
        activeSortKey === 'size'
          ? left.isDir
            ? (sizeValues[left.path] ?? null)
            : left.size
          : timestampMillis(activeSortKey === 'modifiedAt' ? left.modifiedAt : left.createdAt);
      const rightValue =
        activeSortKey === 'size'
          ? right.isDir
            ? (sizeValues[right.path] ?? null)
            : right.size
          : timestampMillis(activeSortKey === 'modifiedAt' ? right.modifiedAt : right.createdAt);

      if (leftValue === null || rightValue === null) {
        if (leftValue === rightValue) return 0;
        return leftValue === null ? 1 : -1;
      }
      return (leftValue - rightValue) * direction;
    });
  }, [activeSortDirection, activeSortKey, entries, i18n.language, sizeValues]);
  const calculatingSizePaths = useMemo(
    () =>
      new Set(
        tasks
          .filter(
            (task) =>
              task.type === 'size' &&
              ['queued', 'running', 'scanning'].includes(task.status) &&
              task.target,
          )
          .map((task) => task.target as string),
      ),
    [tasks],
  );
  const isLoading = loadingSources || loading || searching;
  const hasSearchResults = searchActive && entries.length > 0;
  const searchModeLabel = t(
    searchMode === 'name' ? 'sshFilesTool.searchByName' : 'sshFilesTool.searchByContent',
  );
  const searchScopeLabel = t(
    searchScope === 'current'
      ? 'sshFilesTool.searchCurrentDirectory'
      : 'sshFilesTool.searchFromCurrentDirectory',
  );
  const changeSort = (nextKey: FileSortKey) => {
    const direction = activeSortKey === nextKey && activeSortDirection === 'asc' ? 'desc' : 'asc';
    if (searchActive) {
      setSearchSort({ revision: searchRevision, key: nextKey, direction });
    } else {
      setSortKey(nextKey);
      setSortDirection(direction);
    }
  };

  return (
    <ToolLayout className="relative">
      <ToolLayoutToolbar
        left={
          <div className="flex min-w-0 flex-wrap items-end gap-3 max-[700px]:w-full">
            <ToolHeaderField
              label={t('sshFilesTool.source')}
              labelId={sourceLabelId}
              className="max-[700px]:w-full"
            >
              <SourceCombobox
                label={t('sshFilesTool.source')}
                labelId={sourceLabelId}
                className={toolHeaderControlClassName}
                placeholder={t('sshFilesTool.noSource')}
                disabled={isLoading}
                items={sources.map((item) => ({ value: item.id, label: item.name }))}
                value={sourceID || null}
                onValueChange={(value) => {
                  resetSearchState();
                  setEntries([]);
                  setSelected([]);
                  setError('');
                  setLoading(true);
                  setPathEditing(false);
                  setSourceID(value);
                  setCurrentPath('');
                }}
                manage={{ label: t('sshFilesTool.manage'), onClick: () => setManageOpen(true) }}
              />
              {source && !sourceUsable ? (
                <Badge variant="destructive">{t('sshFilesTool.sshProfileMissing')}</Badge>
              ) : null}
            </ToolHeaderField>
            <label className="flex items-center gap-2 pb-1.5 text-xs text-muted-foreground">
              <Switch
                size="sm"
                checked={showHidden}
                disabled={isLoading}
                onCheckedChange={(checked) => {
                  if (searchActive) resetSearchState();
                  setShowHidden(checked);
                }}
              />
              {t('sshFilesTool.showHidden')}
            </label>
          </div>
        }
        right={
          <div className="flex min-w-0 flex-wrap items-center gap-2 max-[700px]:w-full max-[700px]:justify-end">
            <ToolSearchField
              className={`${toolHeaderControlClassName} max-[700px]:order-last`}
              value={searchInput}
              onValueChange={setSearchInput}
              onSubmit={() => void executeSearch()}
              disabled={!sourceUsable || isLoading}
              placeholder={t('sshFilesTool.searchPlaceholder')}
              ariaLabel={t('sshFilesTool.search')}
              trailingAddon={
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="text-muted-foreground"
                        disabled={!sourceUsable || isLoading}
                        aria-label={t('sshFilesTool.searchOptions')}
                        title={t('sshFilesTool.searchOptionsSummary', {
                          mode: searchModeLabel,
                          scope: searchScopeLabel,
                        })}
                      />
                    }
                  >
                    <Funnel weight="regular" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{t('sshFilesTool.searchMode')}</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={searchMode}
                        onValueChange={(value) => setSearchMode(value as 'name' | 'content')}
                      >
                        <DropdownMenuRadioItem value="name">
                          {t('sshFilesTool.searchByName')}
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="content">
                          {t('sshFilesTool.searchByContent')}
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{t('sshFilesTool.searchScope')}</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={searchScope}
                        onValueChange={(value) => setSearchScope(value as 'current' | 'recursive')}
                      >
                        <DropdownMenuRadioItem value="current">
                          {t('sshFilesTool.searchCurrentDirectory')}
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="recursive">
                          {t('sshFilesTool.searchFromCurrentDirectory')}
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
            <ToolActionButton
              variant="primary"
              icon={UploadSimple}
              label={t('sshFilesTool.upload')}
              disabled={!sourceUsable || isLoading}
              onPress={() => void fileDrop.pick()}
            />
          </div>
        }
      />
      <ToolLayoutContent className="flex min-h-0 flex-col gap-3">
        <div
          className={`flex min-h-10 min-w-0 shrink-0 items-center gap-1 rounded-md bg-muted/20 px-2 text-xs ${!pathEditing && sourceUsable && !isLoading ? 'cursor-text' : ''}`}
          aria-label={t('sshFilesTool.path')}
          onClick={handlePathBarClick}
        >
          {searchActive ? (
            <Badge variant="secondary" className="flex-none">
              {t('sshFilesTool.searchResults')}
            </Badge>
          ) : null}
          {pathEditing ? (
            <form
              className="flex min-w-0 flex-1 items-center"
              onSubmit={(event) => {
                event.preventDefault();
                navigate(pathInput);
              }}
            >
              <div ref={pathEditInputWrapRef} className="relative min-w-0 flex-1">
                <Input
                  ref={pathEditInputRef}
                  value={pathInput}
                  onChange={(event) => setPathInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Escape') return;
                    event.preventDefault();
                    setPathInput(currentPath);
                    setPathEditing(false);
                  }}
                  disabled={!sourceUsable || isLoading}
                  aria-label={t('sshFilesTool.pathInput')}
                  className="h-7 w-full min-w-0 border-0 bg-transparent px-1 pr-14 font-mono text-xs shadow-none focus-visible:ring-0"
                />
                <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                  <Button
                    type="submit"
                    variant="ghost"
                    size="icon-sm"
                    className="h-6 w-6 rounded"
                    disabled={!sourceUsable || isLoading}
                    aria-label={t('sshFilesTool.navigatePath')}
                  >
                    <Check weight="regular" size={14} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="h-6 w-6 rounded"
                    disabled={isLoading}
                    aria-label={t('common.cancel')}
                    onClick={() => {
                      setPathInput(currentPath);
                      setPathEditing(false);
                    }}
                  >
                    <X weight="regular" size={14} />
                  </Button>
                </div>
              </div>
            </form>
          ) : (
            <>
              <ScrollArea
                className="min-w-0 flex-1 py-1"
                options={{ overflow: { x: 'scroll', y: 'hidden' } }}
              >
                <div className="flex min-h-7 w-full items-center gap-0.5">
                  {breadcrumbs.map((crumb, index) => (
                    <span key={crumb.path} className="flex items-center whitespace-nowrap">
                      <button
                        type="button"
                        className={`cursor-pointer rounded px-1.5 py-1 hover:bg-accent hover:text-foreground ${index === breadcrumbs.length - 1 ? 'font-medium text-foreground' : 'text-muted-foreground'} outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`}
                        disabled={!sourceUsable || isLoading}
                        aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}
                        onClick={() => navigate(crumb.path)}
                      >
                        {crumb.label}
                      </button>
                      {index < breadcrumbs.length - 1 ? (
                        <CaretRight
                          size={12}
                          className="mx-0.5 shrink-0 text-muted-foreground/50"
                        />
                      ) : null}
                    </span>
                  ))}
                </div>
              </ScrollArea>
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant={isCurrentPathFavorite ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 flex-none cursor-pointer px-2 text-[11px]"
                  disabled={!sourceUsable || isLoading || favoritesSaving}
                  aria-label={t('sshFilesTool.favorites')}
                />
              }
            >
              {favoritesSaving ? (
                <Spinner className="size-3" />
              ) : (
                <Star
                  size={14}
                  weight={isCurrentPathFavorite ? 'fill' : 'regular'}
                  aria-hidden="true"
                />
              )}
              <span>{t('sshFilesTool.favorites')}</span>
              <CaretDown weight="regular" data-icon="inline-end" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-32px)]">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('sshFilesTool.favorites')}</DropdownMenuLabel>
                {favoritePaths.length ? (
                  favoritePaths.map((favoritePath) => (
                    <div
                      key={favoritePath}
                      className="group/favorite relative rounded-md hover:bg-accent hover:text-accent-foreground focus-within:bg-accent focus-within:text-accent-foreground"
                    >
                      <DropdownMenuItem
                        className="pr-8"
                        onClick={() => void openFavorite(favoritePath)}
                      >
                        <Star size={14} weight="regular" aria-hidden="true" />
                        <ScrollableText text={favoritePath} />
                      </DropdownMenuItem>
                      <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center rounded-r-md bg-linear-to-r from-transparent via-popover to-popover pl-6 pr-1 opacity-0 group-hover/favorite:via-accent group-hover/favorite:to-accent group-hover/favorite:opacity-100 group-focus-within/favorite:via-accent group-focus-within/favorite:to-accent group-focus-within/favorite:opacity-100 [@media(pointer:coarse)]:opacity-100">
                        <DropdownMenuItem
                          render={<Button variant="ghost" size="icon-xs" />}
                          className="group/favorite-remove pointer-events-auto"
                          closeOnClick={false}
                          disabled={favoritesSaving}
                          aria-label={`${t('sshFilesTool.removeFavoritePath')} ${favoritePath}`}
                          title={t('sshFilesTool.removeFavoritePath')}
                          onClick={() =>
                            setPendingFavoriteRemoval({ sourceID, path: favoritePath })
                          }
                        >
                          <Trash
                            weight="regular"
                            size={14}
                            className="opacity-60 group-hover/favorite-remove:opacity-80 group-focus-visible/favorite-remove:opacity-80"
                            aria-hidden="true"
                          />
                        </DropdownMenuItem>
                      </div>
                    </div>
                  ))
                ) : (
                  <DropdownMenuItem disabled>{t('sshFilesTool.noFavorites')}</DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7 flex-none cursor-pointer"
            disabled={!sourceUsable || isLoading}
            onClick={reloadCurrentView}
            aria-label={t('sshFilesTool.refresh')}
          >
            <ArrowClockwise weight="regular" size={14} />
          </Button>
        </div>
        <FileListBrowser
          entries={entries}
          sortedEntries={sortedEntries}
          selected={selected}
          setSelected={setSelected}
          sourceID={sourceID}
          sourceUsable={sourceUsable}
          currentPath={currentPath}
          searchActive={searchActive}
          searching={searching}
          loading={loading}
          loadingSources={loadingSources}
          isLoading={isLoading}
          hasSearchResults={hasSearchResults}
          directoryLoadingPhase={directoryLoadingPhase}
          loadingDirectoryPath={loadingDirectoryPath}
          loadingCanceled={loadingCanceled}
          error={error}
          activeSortKey={activeSortKey}
          activeSortDirection={activeSortDirection}
          sizeValues={sizeValues}
          calculatingSizePaths={calculatingSizePaths}
          favoritePaths={favoritePaths}
          isCurrentPathFavorite={isCurrentPathFavorite}
          favoritesSaving={favoritesSaving}
          operationRunning={operationRunning}
          probingPath={editingFile?.probe ? editingFile.path : null}
          fileDrop={fileDrop}
          onChangeSort={changeSort}
          onCancelLoading={cancelLoading}
          onRetryCanceledLoading={retryCanceledLoading}
          onOpenManage={() => setManageOpen(true)}
          onReloadCurrentView={reloadCurrentView}
          onNavigate={(path) => navigate(path)}
          onOpenImagePreview={openImagePreview}
          onOpenTextEditor={openTextEditor}
          onDownloadSelected={(paths) => void downloadSelected(paths)}
          onCalculateSize={(entry) => void calculateSize(entry)}
          onCopyPathToClipboard={(paths) => void copyPathToClipboard(paths)}
          onToggleFavorite={(path, isFile) => void toggleFavorite(path, isFile)}
          onRequestFileOperation={requestFileOperation}
          onRequestCreateEntry={requestCreateEntry}
        />
      </ToolLayoutContent>
      <ToolLayoutFooter>
        <div className="flex items-center justify-between gap-3 pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
            <span>
              {searchActive
                ? t('common.foundCount', { total: entries.length })
                : entries.length
                  ? t('common.itemCount', { total: entries.length })
                  : ''}
            </span>
            {activeTasks.length > 0 || tasks.length > 0 ? (
              <button
                type="button"
                className="inline-flex items-center gap-2 text-left text-muted-foreground hover:text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => openTaskCenter('ssh-files')}
                aria-label={t('sshFilesTool.tasksTitle')}
              >
                {activeTasks.length > 0 ? (
                  <>
                    {activeTasks.length === 1 ? (
                      <TaskProgressMeter key={activeTasks[0].id} task={activeTasks[0]} compact />
                    ) : (
                      <span
                        className="relative h-1.5 w-20 animate-pulse overflow-hidden rounded-full bg-muted motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    )}
                    <span>{t('sshFilesTool.activeTasks', { count: activeTasks.length })}</span>
                  </>
                ) : (
                  <ListDashes size={14} weight="regular" aria-hidden="true" />
                )}
              </button>
            ) : null}
          </div>
          {hasSearchResults && (searching || loadingCanceled === 'search' || error) ? (
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <span role={error ? 'alert' : 'status'} className="min-w-0 text-muted-foreground">
                {searching ? (
                  <span className="inline-flex items-center gap-2">
                    <Spinner className="size-3" />
                    {t('sshFilesTool.searching')}
                  </span>
                ) : error ? (
                  <span className="break-words text-destructive">
                    {t('sshFilesTool.searchIncomplete')} {error}
                  </span>
                ) : (
                  t('sshFilesTool.searchCanceled')
                )}
              </span>
              <ToolActionButton
                variant="secondary"
                solid
                icon={searching ? X : ArrowClockwise}
                label={t(searching ? 'common.cancel' : 'sshFilesTool.refresh')}
                onPress={searching ? cancelLoading : reloadCurrentView}
              />
            </div>
          ) : null}
        </div>
      </ToolLayoutFooter>

      <FileSourceManagerDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        sources={sources}
        profiles={profiles}
        sourceID={sourceID}
        saving={savingManage}
        onSaveSources={saveManagedSources}
      />
      <ConfirmDialog
        open={pendingFavoriteRemoval !== null}
        onOpenChange={(open) => {
          if (!open) setPendingFavoriteRemoval(null);
        }}
        title={t('sshFilesTool.removeFavoritePath')}
        description={t('sshFilesTool.removeFavoriteDescription', {
          path: pendingFavoriteRemoval?.path ?? '',
        })}
        confirmLabel={t('sshFilesTool.removeFavoritePath')}
        destructive
        busy={favoritesSaving}
        onConfirm={() => void removeFavoritePath(pendingFavoriteRemoval)}
      />
      <ConfirmDialog
        open={missingFavoritePath !== null}
        onOpenChange={(open) => {
          if (!open) setMissingFavoritePath(null);
        }}
        title={t('sshFilesTool.favoritePathMissingTitle')}
        description={t('sshFilesTool.favoritePathMissingDescription', {
          path: missingFavoritePath?.path ?? '',
        })}
        confirmLabel={t('sshFilesTool.removeFavoritePath')}
        destructive
        busy={favoritesSaving}
        onConfirm={() => void removeFavoritePath(missingFavoritePath)}
      />
      <UploadDialog
        open={uploadOpen}
        paths={uploadPaths}
        initialTarget={uploadTarget}
        sourceID={sourceID}
        sourceUsable={sourceUsable}
        onClose={() => setUploadOpen(false)}
        onStarted={applyTaskSnapshot}
      />

      {createEntryTarget ? (
        <CreateEntryDialog
          kind={createEntryTarget.kind}
          parentPath={createEntryTarget.parentPath}
          onCreate={executeCreateEntry}
          onClose={() => setCreateEntryTarget(null)}
        />
      ) : null}

      <FileOperationDialog
        operationDialog={operationDialog}
        setOperationDialog={setOperationDialog}
        operationError={operationError}
        setOperationError={setOperationError}
        operationRunning={operationRunning}
        setOperationRunning={setOperationRunning}
        sourceID={sourceID}
        sourceUsable={sourceUsable}
        activeSourceProfileID={activeSourceProfileID}
        profileListingKey={profileListingKey}
        currentPath={currentPath}
        showHidden={showHidden}
        loading={loading}
        searchActive={searchActive}
        entries={entries}
        setEntries={setEntries}
        directoryCache={directoryCache}
        setSelected={setSelected}
        resetSearchState={resetSearchState}
        loadDirectory={loadDirectory}
        runRemoteOperation={runRemoteOperation}
      />
      <OperationConflictDialog
        conflict={operationConflict}
        running={operationRunning}
        error={operationError}
        onCancel={cancelOperationConflict}
        onResolve={(policy) => void resolveOperationConflict(policy)}
      />
      <DeleteConfirmDialog
        paths={deletePaths}
        running={operationRunning}
        error={operationError}
        onClose={() => {
          setDeletePaths(null);
          setOperationError('');
        }}
        onConfirm={() => void executeDelete()}
      />
      {editingFile ? (
        <Suspense fallback={null}>
          <RemoteTextEditorDialog
            key={`${sourceID}:${editingFile.path}`}
            sourceID={sourceID}
            path={editingFile.path}
            name={editingFile.name}
            onProbeResult={editingFile.probe ? finishTextProbe : undefined}
            onClose={() => setEditingFile(null)}
            onSaved={refreshAfterTextSave}
            onContentChange={reportEditorContent}
          />
        </Suspense>
      ) : null}
      {previewingImage ? (
        <Suspense
          fallback={
            <RemoteImagePreviewShell
              path={previewingImage.path}
              name={previewingImage.name}
              onClose={() => setPreviewingImage(null)}
            />
          }
        >
          <RemoteImagePreviewDialog
            key={`${sourceID}:${previewingImage.path}`}
            sourceID={sourceID}
            path={previewingImage.path}
            name={previewingImage.name}
            size={previewingImage.size}
            onClose={() => setPreviewingImage(null)}
            onDownload={() =>
              void downloadSelected([previewingImage.path], { keepSelection: true })
            }
          />
        </Suspense>
      ) : null}
    </ToolLayout>
  );
}
