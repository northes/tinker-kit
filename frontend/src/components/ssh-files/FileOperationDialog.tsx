import { CaretDown, CaretRight, Folder, XCircle } from '@phosphor-icons/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  CreateRemoteDirectory,
  ListRemoteFiles,
  OperateRemoteFiles,
} from '../../../bindings/tinkerkit/fileservice';
import type { RemoteFileEntry } from '../../../bindings/tinkerkit/models';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { ScrollArea } from '../ui/scroll-area';
import { Spinner } from '../ui/spinner';
import { toast } from '../ui/toast';
import {
  basename,
  buildRenamePreview,
  DIRECTORY_CACHE_TTL_MS,
  directoryListingKey,
  errorMessage,
  isArchivePath,
  normalizeRemotePath,
  remoteParent,
  usesDirectoryTree,
  type CachedDirectoryListing,
  type OperationDialogState,
  type RemoteFileOperation,
  type RemoteOperationRunResult,
} from './model';

export function FileOperationDialog({
  operationDialog,
  setOperationDialog,
  operationError,
  setOperationError,
  operationRunning,
  setOperationRunning,
  sourceID,
  sourceUsable,
  activeSourceProfileID,
  profileListingKey,
  currentPath,
  showHidden,
  loading,
  searchActive,
  entries,
  setEntries,
  directoryCache,
  setSelected,
  resetSearchState,
  loadDirectory,
  runRemoteOperation,
}: {
  operationDialog: OperationDialogState;
  setOperationDialog: Dispatch<SetStateAction<OperationDialogState>>;
  operationError: string;
  setOperationError: Dispatch<SetStateAction<string>>;
  operationRunning: boolean;
  setOperationRunning: Dispatch<SetStateAction<boolean>>;
  sourceID: string;
  sourceUsable: boolean;
  activeSourceProfileID: string;
  profileListingKey: string;
  currentPath: string;
  showHidden: boolean;
  loading: boolean;
  searchActive: boolean;
  entries: RemoteFileEntry[];
  setEntries: Dispatch<SetStateAction<RemoteFileEntry[]>>;
  directoryCache: Map<string, CachedDirectoryListing>;
  setSelected: Dispatch<SetStateAction<string[]>>;
  resetSearchState: () => void;
  loadDirectory: (
    sourceID: string,
    path: string,
    showHidden: boolean,
    force?: boolean,
  ) => Promise<void>;
  runRemoteOperation: (
    operation: RemoteFileOperation,
    paths: string[],
    target: string,
    conflictPolicy?: string,
  ) => Promise<RemoteOperationRunResult>;
}) {
  const { t } = useTranslation();
  const [treeExpanded, setTreeExpanded] = useState<string[]>([]);
  const [treeLoading, setTreeLoading] = useState<string[]>([]);
  const [treeErrors, setTreeErrors] = useState<Record<string, string>>({});
  const treeRequestRef = useRef(0);
  const treeViewportRef = useRef<HTMLElement | null>(null);
  const treeCurrentDirectoryRef = useRef<HTMLDivElement | null>(null);
  const treePositionPathRef = useRef('');
  const treeInitialFocusRef = useRef<HTMLButtonElement | null>(null);
  const treePositionPendingRef = useRef(false);
  const treeLoadingRef = useRef(treeLoading);
  treeLoadingRef.current = treeLoading;
  const [treeCreateFolderOpen, setTreeCreateFolderOpen] = useState(false);
  const [createFolderName, setCreateFolderName] = useState('');
  const [createFolderError, setCreateFolderError] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const renamePreview = useMemo(
    () =>
      operationDialog?.operation === 'rename' && operationDialog.renameForm
        ? buildRenamePreview(operationDialog.paths, operationDialog.renameForm, entries)
        : [],
    [entries, operationDialog],
  );
  const renameReady =
    renamePreview.length > 0 && renamePreview.every((item) => item.status === 'ok');

  const treeListing = useCallback(
    (path: string) => {
      const key = directoryListingKey(
        sourceID,
        activeSourceProfileID,
        profileListingKey,
        path,
        showHidden,
      );
      const cached = directoryCache.get(key);
      if (cached && Date.now() - cached.cachedAt < DIRECTORY_CACHE_TTL_MS) return cached.entries;
      if (path === currentPath && !loading && !searchActive) return entries;
      return undefined;
    },
    [
      activeSourceProfileID,
      currentPath,
      directoryCache,
      entries,
      loading,
      profileListingKey,
      searchActive,
      showHidden,
      sourceID,
    ],
  );

  const isKnownTreeDirectory = (path: string) =>
    path === '/' ||
    (path === currentPath && !searchActive) ||
    Array.from(directoryCache.values()).some(
      (listing) =>
        Date.now() - listing.cachedAt < DIRECTORY_CACHE_TTL_MS &&
        listing.entries.some((entry) => entry.path === path && entry.isDir),
    );

  const positionTreeAtCurrentDirectory = useCallback(() => {
    if (!treePositionPendingRef.current) return false;
    const viewport = treeViewportRef.current;
    const row = treeCurrentDirectoryRef.current;
    if (!viewport || !row || !viewport.isConnected || !row.isConnected || !viewport.clientHeight)
      return false;
    viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    return true;
  }, []);

  const receiveTreeViewport = useCallback(
    (viewport: HTMLElement | null) => {
      treeViewportRef.current = viewport;
      if (positionTreeAtCurrentDirectory() && treeLoadingRef.current.length === 0) {
        treePositionPendingRef.current = false;
      }
    },
    [positionTreeAtCurrentDirectory],
  );

  const loadTreeDirectory = useCallback(
    async (path: string, force = false) => {
      if (!force && treeListing(path)) return;
      const requestID = treeRequestRef.current;
      setTreeLoading((current) => [...current, path]);
      setTreeErrors((current) => ({ ...current, [path]: '' }));
      try {
        const result = await ListRemoteFiles(sourceID, path, showHidden, `tree-${requestID}-${path}`);
        if (requestID !== treeRequestRef.current) return;
        const resolved = normalizeRemotePath(result.path || path);
        const listing: CachedDirectoryListing = {
          cachedAt: Date.now(),
          requestID,
          path: resolved,
          entries: result.entries ?? [],
        };
        directoryCache.set(
          directoryListingKey(sourceID, activeSourceProfileID, profileListingKey, path, showHidden),
          listing,
        );
        if (resolved === currentPath && !searchActive) setEntries(listing.entries);
        directoryCache.set(
          directoryListingKey(
            sourceID,
            activeSourceProfileID,
            profileListingKey,
            resolved,
            showHidden,
          ),
          listing,
        );
      } catch (reason) {
        if (requestID === treeRequestRef.current)
          setTreeErrors((current) => ({ ...current, [path]: errorMessage(reason) }));
      } finally {
        if (requestID === treeRequestRef.current)
          setTreeLoading((current) => current.filter((item) => item !== path));
      }
    },
    [
      activeSourceProfileID,
      currentPath,
      directoryCache,
      profileListingKey,
      searchActive,
      setEntries,
      showHidden,
      sourceID,
      treeListing,
    ],
  );

  const dialogSessionKey = operationDialog
    ? `${operationDialog.operation}:${operationDialog.paths.join('\0')}`
    : null;
  const firstOperationPath = operationDialog?.paths[0] ?? '';
  const operationType = operationDialog?.operation;

  useEffect(() => {
    setTreeCreateFolderOpen(false);
    if (!dialogSessionKey || !usesDirectoryTree(operationType) || !firstOperationPath) return;
    const parent = remoteParent(firstOperationPath);
    treePositionPathRef.current = parent;
    const ancestors =
      parent === '/'
        ? ['/']
        : [
            '/',
            ...parent
              .split('/')
              .filter(Boolean)
              .map((_, index, parts) => `/${parts.slice(0, index + 1).join('/')}`),
          ];
    setTreeExpanded(ancestors);
    treePositionPendingRef.current = true;
    setTreeLoading([]);
    setTreeErrors({});
    treeRequestRef.current++;
    for (const ancestor of ancestors) {
      if (ancestor !== currentPath) void loadTreeDirectory(ancestor);
    }
    // 仅在弹窗打开或操作目标列表切换时初始化目录树；用户在树内选择目录（改变 value）不触发重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogSessionKey]);

  useLayoutEffect(() => {
    if (!usesDirectoryTree(operationDialog?.operation)) return;
    if (positionTreeAtCurrentDirectory() && treeLoadingRef.current.length === 0) {
      treePositionPendingRef.current = false;
    }
  }, [
    operationDialog?.operation,
    operationDialog?.paths,
    operationDialog?.value,
    treeLoading,
    positionTreeAtCurrentDirectory,
  ]);

  const expandTreeDirectory = (path: string) => {
    if (treeExpanded.includes(path)) {
      setTreeExpanded((current) =>
        current.filter((item) => item !== path && !item.startsWith(`${path}/`)),
      );
      return;
    }
    setTreeExpanded((current) => [...current, path]);
    void loadTreeDirectory(path);
  };

  const openTreeFolderCreator = () => {
    setCreateFolderName('');
    setCreateFolderError('');
    setTreeCreateFolderOpen(true);
  };

  const executeTreeFolderCreate = async () => {
    if (!operationDialog || !sourceUsable || creatingFolder) return;
    const name = createFolderName.trim();
    if (!name) {
      setCreateFolderError(t('sshFilesTool.folderNameRequired'));
      return;
    }
    if (name === '.' || name === '..' || /[\\/]/.test(name)) {
      setCreateFolderError(t('sshFilesTool.folderNameInvalid'));
      return;
    }
    const parent =
      operationDialog.operation === 'compress'
        ? remoteParent(operationDialog.value)
        : operationDialog.operation === 'extract' && !isKnownTreeDirectory(operationDialog.value)
          ? remoteParent(operationDialog.value)
          : normalizeRemotePath(operationDialog.value);
    const createdPath = normalizeRemotePath(`${parent}/${name}`);
    setCreatingFolder(true);
    setCreateFolderError('');
    try {
      await CreateRemoteDirectory(sourceID, createdPath);
      await loadTreeDirectory(parent, true);
      const ancestors =
        parent === '/'
          ? ['/']
          : [
              '/',
              ...parent
                .split('/')
                .filter(Boolean)
                .map((_, index, parts) => `/${parts.slice(0, index + 1).join('/')}`),
            ];
      treePositionPathRef.current = createdPath;
      treePositionPendingRef.current = true;
      setTreeExpanded((current) => Array.from(new Set([...current, ...ancestors])));
      setOperationDialog((current) =>
        current
          ? {
              ...current,
              value:
                current.operation === 'compress'
                  ? normalizeRemotePath(`${createdPath}/${basename(current.value)}`)
                  : createdPath,
            }
          : current,
      );
      setTreeCreateFolderOpen(false);
      setCreateFolderName('');
    } catch (reason) {
      setCreateFolderError(errorMessage(reason));
    } finally {
      setCreatingFolder(false);
    }
  };

  const executeOperationDialog = async () => {
    if (!operationDialog || operationRunning) return;
    const current = operationDialog;
    if (current.operation === 'rename') {
      if (!current.renameForm || !renameReady || !sourceUsable) {
        setOperationError(t('sshFilesTool.renamePreviewInvalid'));
        return;
      }
      setOperationRunning(true);
      setOperationError('');
      let completed = 0;
      try {
        for (const item of renamePreview) {
          await OperateRemoteFiles(sourceID, 'rename', [item.source], item.target, '');
          completed++;
        }
        setOperationDialog(null);
        setSelected([]);
        toast.add({
          title: t('sshFilesTool.operationSucceeded', { operation: t('sshFilesTool.rename') }),
          type: 'success',
        });
      } catch (reason) {
        setOperationDialog({ ...current, paths: current.paths.slice(completed) });
        setSelected((paths) =>
          paths.filter((path) => !current.paths.slice(0, completed).includes(path)),
        );
        setOperationError(
          completed
            ? t('sshFilesTool.renamePartialFailed', { completed, error: errorMessage(reason) })
            : errorMessage(reason),
        );
      } finally {
        if (completed) {
          resetSearchState();
          await loadDirectory(sourceID, currentPath, showHidden, true);
        }
        setOperationRunning(false);
      }
      return;
    }
    const value = current.value.trim();
    if (!value) {
      setOperationError(t('sshFilesTool.operationTargetRequired'));
      return;
    }
    const target = normalizeRemotePath(value);
    if (current.operation === 'compress' && !isArchivePath(target)) {
      setOperationError(t('sshFilesTool.archiveExtensionRequired'));
      return;
    }
    const result = await runRemoteOperation(current.operation, current.paths, target);
    if (result.status === 'completed' || result.status === 'started') {
      setOperationDialog(null);
    }
  };

  const renderTreeDirectory = (path: string, depth: number): ReactNode => {
    const expanded = treeExpanded.includes(path);
    const listing = expanded ? treeListing(path) : undefined;
    const directories =
      listing?.filter((entry) => entry.isDir).sort((a, b) => a.name.localeCompare(b.name)) ?? [];
    const currentParent = operationDialog?.paths.length
      ? remoteParent(operationDialog.paths[0])
      : '';
    const targetDirectory =
      operationDialog?.operation === 'compress'
        ? remoteParent(operationDialog.value)
        : operationDialog?.operation === 'extract' && !isKnownTreeDirectory(operationDialog.value)
          ? remoteParent(operationDialog.value)
          : operationDialog?.value;
    const nextAncestor = currentParent.startsWith(`${path === '/' ? '' : path}/`)
      ? `/${currentParent
          .split('/')
          .filter(Boolean)
          .slice(0, depth + 1)
          .join('/')}`
      : '';
    const children =
      nextAncestor &&
      nextAncestor !== path &&
      !directories.some((entry) => entry.path === nextAncestor)
        ? [nextAncestor, ...directories.map((entry) => entry.path)]
        : directories.map((entry) => entry.path);
    return (
      <div key={path}>
        <div
          ref={
            treePositionPendingRef.current && path === treePositionPathRef.current
              ? treeCurrentDirectoryRef
              : undefined
          }
          className="flex min-w-0 items-center gap-1"
          style={{ paddingLeft: depth * 16 }}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            disabled={operationRunning || creatingFolder}
            aria-label={t(
              expanded ? 'sshFilesTool.collapseDirectory' : 'sshFilesTool.expandDirectory',
              { name: path },
            )}
            aria-expanded={expanded}
            onClick={() => void expandTreeDirectory(path)}
          >
            {treeLoading.includes(path) ? (
              <Spinner />
            ) : expanded ? (
              <CaretDown weight="regular" size={14} />
            ) : (
              <CaretRight size={14} />
            )}
          </Button>
          <Button
            ref={path === currentParent ? treeInitialFocusRef : undefined}
            type="button"
            variant={targetDirectory === path ? 'secondary' : 'ghost'}
            className="h-7 min-w-0 flex-1 justify-start gap-2 px-2 text-xs"
            disabled={operationRunning || creatingFolder}
            onClick={() =>
              setOperationDialog((current) =>
                current
                  ? {
                      ...current,
                      value:
                        current.operation === 'compress'
                          ? normalizeRemotePath(`${path}/${basename(current.value)}`)
                          : path,
                    }
                  : current,
              )
            }
          >
            <Folder size={14} className="shrink-0" />
            <span className="truncate" title={path}>
              {path === '/' ? '/' : basename(path)}
            </span>
          </Button>
        </div>
        {expanded ? (
          <div>
            {treeErrors[path] ? (
              <p className="m-0 px-2 py-1 text-xs text-destructive" role="alert">
                {treeErrors[path]}
              </p>
            ) : null}
            {children.map((child) => renderTreeDirectory(child, depth + 1))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <Dialog
      open={operationDialog !== null}
      onOpenChange={(open) => {
        if (!open && !operationRunning && !creatingFolder) {
          setOperationDialog(null);
          setOperationError('');
          setTreeCreateFolderOpen(false);
        }
      }}
    >
      <DialogContent
        initialFocus={
          usesDirectoryTree(operationDialog?.operation) ? treeInitialFocusRef : undefined
        }
        className="flex w-[min(560px,calc(100vw-32px))] max-w-none flex-col gap-5 sm:max-w-none"
      >
        <DialogHeader>
          <DialogTitle className="text-base">
            {operationDialog?.operation === 'rename' && operationDialog.paths.length > 1
              ? t('sshFilesTool.batchRenameTitle')
              : operationDialog
                ? t(`sshFilesTool.${operationDialog.operation}Title`)
                : ''}
          </DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          id="ssh-file-operation-form"
          onSubmit={(event) => {
            event.preventDefault();
            void executeOperationDialog();
          }}
        >
          {usesDirectoryTree(operationDialog?.operation) ? (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>{t('sshFilesTool.directoryTree')}</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={operationRunning || creatingFolder}
                  onClick={() =>
                    treeCreateFolderOpen
                      ? setTreeCreateFolderOpen(false)
                      : openTreeFolderCreator()
                  }
                >
                  {t('sshFilesTool.createFolder')}
                </Button>
              </div>
              {treeCreateFolderOpen ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="ssh-tree-create-folder-name" className="sr-only">
                    {t('sshFilesTool.folderName')}
                  </Label>
                  <div className="flex min-w-0 gap-2">
                    <Input
                      id="ssh-tree-create-folder-name"
                      value={createFolderName}
                      placeholder={t('sshFilesTool.folderName')}
                      disabled={creatingFolder}
                      autoFocus
                      onChange={(event) => {
                        setCreateFolderName(event.target.value);
                        setCreateFolderError('');
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void executeTreeFolderCreate();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={creatingFolder}
                      onClick={() => void executeTreeFolderCreate()}
                    >
                      {creatingFolder ? <Spinner data-icon="inline-start" /> : null}
                      {t('sshFilesTool.createFolderAction')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={creatingFolder}
                      onClick={() => setTreeCreateFolderOpen(false)}
                    >
                      {t('common.cancel')}
                    </Button>
                  </div>
                  {createFolderError ? (
                    <p className="m-0 text-xs text-destructive" role="alert">
                      {t('sshFilesTool.folderCreateFailed')}: {createFolderError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <ScrollArea
                className="h-56 rounded-md border border-border p-2"
                options={{ overflow: { x: 'hidden' } }}
                onViewport={receiveTreeViewport}
              >
                {renderTreeDirectory('/', 0)}
              </ScrollArea>
            </div>
          ) : null}
          {operationDialog?.operation === 'rename' && operationDialog.renameForm ? (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label>{t('sshFilesTool.renameMode')}</Label>
                <div className="flex flex-wrap gap-1">
                  {(['prefix', 'suffix', 'replace', 'custom'] as const).map((mode) => (
                    <Button
                      key={mode}
                      type="button"
                      size="sm"
                      variant={operationDialog.renameForm?.mode === mode ? 'secondary' : 'ghost'}
                      disabled={operationRunning}
                      onClick={() => {
                        setOperationError('');
                        setOperationDialog((current) =>
                          current?.renameForm
                            ? {
                                ...current,
                                renameForm: {
                                  ...current.renameForm,
                                  mode,
                                  value: mode === 'custom' ? basename(current.paths[0]) : '',
                                },
                              }
                            : current,
                        );
                      }}
                    >
                      {t(`sshFilesTool.renameMode${mode[0].toUpperCase()}${mode.slice(1)}`)}
                    </Button>
                  ))}
                </div>
              </div>
              {operationDialog.renameForm.mode === 'replace' ? (
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="ssh-file-rename-find">{t('sshFilesTool.renameFind')}</Label>
                    <Input
                      id="ssh-file-rename-find"
                      value={operationDialog.renameForm.find}
                      disabled={operationRunning}
                      onChange={(event) => {
                        setOperationError('');
                        setOperationDialog((current) =>
                          current?.renameForm
                            ? {
                                ...current,
                                renameForm: { ...current.renameForm, find: event.target.value },
                              }
                            : current,
                        );
                      }}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="ssh-file-rename-replacement">
                      {t('sshFilesTool.renameReplacement')}
                    </Label>
                    <Input
                      id="ssh-file-rename-replacement"
                      value={operationDialog.renameForm.replacement}
                      disabled={operationRunning}
                      onChange={(event) => {
                        setOperationError('');
                        setOperationDialog((current) =>
                          current?.renameForm
                            ? {
                                ...current,
                                renameForm: {
                                  ...current.renameForm,
                                  replacement: event.target.value,
                                },
                              }
                            : current,
                        );
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div className="grid gap-1.5">
                  <Label htmlFor="ssh-file-rename-value">
                    {t(
                      operationDialog.renameForm.mode === 'custom'
                        ? 'sshFilesTool.newName'
                        : operationDialog.renameForm.mode === 'prefix'
                          ? 'sshFilesTool.renamePrefix'
                          : 'sshFilesTool.renameSuffix',
                    )}
                  </Label>
                  <Input
                    id="ssh-file-rename-value"
                    value={operationDialog.renameForm.value}
                    disabled={operationRunning}
                    onChange={(event) => {
                      setOperationError('');
                      setOperationDialog((current) =>
                        current?.renameForm
                          ? {
                              ...current,
                              renameForm: { ...current.renameForm, value: event.target.value },
                            }
                          : current,
                      );
                    }}
                  />
                </div>
              )}
              <div className="grid gap-1.5">
                <Label>{t('sshFilesTool.renamePreview')}</Label>
                <ScrollArea
                  className="max-h-40 rounded-md border border-border bg-muted/40 px-3 py-2"
                  options={{ overflow: { x: 'hidden' } }}
                >
                  <div className="grid gap-2">
                    {renamePreview.map((item) => (
                      <div key={item.source} className="grid gap-0.5 font-mono text-xs">
                        <span className="break-all text-muted-foreground">{item.source}</span>
                        <span
                          className={`break-all ${item.status === 'ok' ? 'text-foreground' : 'text-destructive'}`}
                        >
                          → {item.target}
                        </span>
                        {item.status !== 'ok' ? (
                          <span className="text-destructive">
                            {t(
                              `sshFilesTool.renameStatus${item.status[0].toUpperCase()}${item.status.slice(1)}`,
                            )}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            </div>
          ) : (
            <div className="grid gap-1.5">
              <Label
                htmlFor="ssh-file-operation-target"
                className="text-xs text-muted-foreground"
              >
                {operationDialog?.operation === 'compress'
                  ? t('sshFilesTool.archivePath')
                  : t('sshFilesTool.targetDirectory')}
              </Label>
              <Input
                id="ssh-file-operation-target"
                value={operationDialog?.value ?? ''}
                onChange={(event) =>
                  setOperationDialog((current) =>
                    current ? { ...current, value: event.target.value } : current,
                  )
                }
                className="font-mono text-xs"
                disabled={operationRunning}
              />
              <p className="m-0 text-xs leading-5 text-muted-foreground">
                {operationDialog?.operation === 'compress'
                  ? t('sshFilesTool.archivePathHint')
                  : t('sshFilesTool.targetDirectoryHint')}
              </p>
            </div>
          )}
          {operationError ? (
            <div
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              role="alert"
            >
              <XCircle className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">
                {t('sshFilesTool.operationFailed')}: {operationError}
              </span>
            </div>
          ) : null}
        </form>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={operationRunning || creatingFolder}
            onClick={() => setOperationDialog(null)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="ssh-file-operation-form"
            disabled={
              operationRunning ||
              creatingFolder ||
              operationDialog === null ||
              (operationDialog?.operation === 'rename' && !renameReady)
            }
          >
            {operationRunning ? <Spinner data-icon="inline-start" /> : null}
            {t('sshFilesTool.applyOperation')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
