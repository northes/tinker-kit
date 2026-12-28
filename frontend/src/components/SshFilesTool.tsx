import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Clipboard } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import {
  CreateRemoteDirectory,
  CreateRemoteTextFile,
  SaveFileSources,
  StartFileDownload,
} from '../../bindings/tinkerkit/fileservice';
import type { FileTaskSnapshot, RemoteFileEntry } from '../../bindings/tinkerkit/models';
import { useWorkspaceTabTitle } from '../app/workspace-tab-title';
import type { DiffCompareSourceReporter } from '../lib/diff-compare-source';
import { ConfirmDialog } from './ConfirmDialog';
import { useFileDrop } from './fileDrop';
import type { RemoteTextEditorContent } from './RemoteTextEditorDialog';
import { ToolLayout, ToolLayoutContent } from './shared';
import { CreateEntryDialog, type CreateEntryKind } from './ssh-files/CreateEntryDialog';
import { FileListBrowser } from './ssh-files/FileListBrowser';
import {
  DeleteConfirmDialog,
  OperationConflictDialog,
} from './ssh-files/FileOperationConfirmDialogs';
import { FileOperationDialog } from './ssh-files/FileOperationDialog';
import { FileSourceManagerDialog } from './ssh-files/FileSourceManagerDialog';
import {
  directoryListingKey,
  errorMessage,
  fileSourceTabHostName,
  isEditableTextFile,
  normalizeRemotePath,
  remoteParent,
  type ManagedFileSource,
} from './ssh-files/model';
import { RemoteImagePreviewShell } from './ssh-files/RemoteImagePreviewShell';
import { SshFilesFooter } from './ssh-files/SshFilesFooter';
import { SshFilesPathBar } from './ssh-files/SshFilesPathBar';
import { SshFilesToolbar } from './ssh-files/SshFilesToolbar';
import { UploadDialog } from './ssh-files/UploadDialog';
import { useRemoteFileBrowser } from './ssh-files/useRemoteFileBrowser';
import { useSshFileFavorites } from './ssh-files/useSshFileFavorites';
import { useSshFileOperations } from './ssh-files/useSshFileOperations';
import { useSshFileSort } from './ssh-files/useSshFileSort';
import { useSshFileTasks } from './ssh-files/useSshFileTasks';
import { useSSHProfiles } from './SSHProfileManagerDialog';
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
  const { profiles } = useSSHProfiles();
  const [manageOpen, setManageOpen] = useState(false);
  const [savingManage, setSavingManage] = useState(false);
  const [uploadPaths, setUploadPaths] = useState<string[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadTarget, setUploadTarget] = useState('/');
  const [editingFile, setEditingFile] = useState<EditingFile | null>(null);
  const [previewingImage, setPreviewingImage] = useState<PreviewingImage | null>(null);
  const [createEntryTarget, setCreateEntryTarget] = useState<CreateEntryTarget | null>(null);

  const handledLocateRef = useRef<number | null>(null);
  const applyTaskSnapshotRef = useRef<(snapshot: FileTaskSnapshot) => void>(() => undefined);
  const cancelFavoriteRequestRef = useRef<() => void>(() => undefined);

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
  const probeViewKey = directoryListingKey(
    sourceID,
    activeSourceProfileID,
    profileListingKey,
    currentPath,
    showHidden,
  );
  const creationViewKeyRef = useRef(probeViewKey);

  useEffect(() => {
    creationViewKeyRef.current = probeViewKey;
  }, [probeViewKey]);

  // 嗅探和图片预览只在列表本身换掉（来源、目录、显示隐藏文件、配置）时作废；
  // 搜索刷新和后台任务刷新不该静默吞掉用户已经点击的文件或关掉正在看的图。
  useEffect(() => {
    setEditingFile((current) =>
      current?.probe && current.probe.viewKey !== probeViewKey ? null : current,
    );
    setPreviewingImage((current) =>
      current && current.viewKey !== probeViewKey ? null : current,
    );
  }, [probeViewKey]);

  useEffect(() => {
    currentPathRef.current = currentPath;
  }, [currentPath]);

  const {
    operationDialog,
    setOperationDialog,
    operationConflict,
    deletePaths,
    setDeletePaths,
    operationError,
    setOperationError,
    operationRunning,
    setOperationRunning,
    handleTaskConflict,
    requestFileOperation,
    runRemoteOperation,
    cancelOperationConflict,
    resolveOperationConflict,
    executeDelete,
  } = useSshFileOperations({
    sourceID,
    sourceUsable,
    currentPath,
    showHidden,
    setSelected,
    resetSearchState,
    loadDirectory,
    applyTaskSnapshot: (snapshot) => applyTaskSnapshotRef.current(snapshot),
  });

  const {
    tasks,
    activeTasks,
    sizeValues,
    calculatingSizePaths,
    applyTaskSnapshot,
    calculateSize,
  } = useSshFileTasks({
    active,
    sourceID,
    sourceUsable,
    currentPath,
    showHidden,
    hasActiveConflict: operationConflict !== null,
    loadDirectory,
    resetSearchState,
    onConflictDetected: handleTaskConflict,
    onError: setError,
  });
  applyTaskSnapshotRef.current = applyTaskSnapshot;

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
  }, [active, locate, loadingSources, navigate, setSourceID, sourceID, sources, sourcesLoaded]);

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
    cancelFavoriteRequestRef.current();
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
    cancelFavoriteRequestRef.current();
    setPreviewingImage({
      path: entry.path,
      name: entry.name,
      size: entry.size,
      viewKey: creationViewKeyRef.current,
    });
  };

  const {
    favoritesSaving,
    pendingFavoriteRemoval,
    setPendingFavoriteRemoval,
    cancelFavoriteRequest,
    openFavorite,
    toggleFavorite,
    removeFavoritePath,
  } = useSshFileFavorites({
    sourceID,
    activeSourceProfileID,
    profileListingKey,
    sourceUsable,
    source,
    sources,
    setSources,
    currentPath,
    favoritePaths,
    navigate,
    setMissingFavoritePath,
    onOpenImagePreview: openImagePreview,
    onOpenTextEditor: openTextEditor,
  });
  cancelFavoriteRequestRef.current = cancelFavoriteRequest;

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

  const copyPathToClipboard = async (pathValues: string[]) => {
    try {
      await Clipboard.SetText(pathValues.join('\n'));
      toast.add({ title: t('sshFilesTool.pathCopied'), type: 'success' });
    } catch {
      toast.add({ title: t('sshFilesTool.copyPathFailed'), type: 'error' });
    }
  };

  const isLoading = loadingSources || loading || searching;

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
      if (editingFile.probe.fallback === 'download') {
        void downloadSelected([editingFile.path], { keepSelection: true });
      } else {
        toast.add({ title: t('sshFilesTool.favoriteFileNotEditable'), type: 'error' });
      }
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

  const { activeSortKey, activeSortDirection, sortedEntries, changeSort } = useSshFileSort({
    entries,
    sizeValues,
    searchActive,
    searching,
    searchRevision,
    language: i18n.language,
  });

  const hasSearchResults = searchActive && entries.length > 0;

  return (
    <ToolLayout className="relative">
      <SshFilesToolbar
        sources={sources}
        source={source}
        sourceID={sourceID}
        sourceUsable={sourceUsable}
        isLoading={isLoading}
        showHidden={showHidden}
        searchActive={searchActive}
        searchInput={searchInput}
        searchMode={searchMode}
        searchScope={searchScope}
        onSelectSource={(value) => {
          resetSearchState();
          setEntries([]);
          setSelected([]);
          setError('');
          setLoading(true);
          setPathEditing(false);
          setSourceID(value);
          setCurrentPath('');
        }}
        onOpenManage={() => setManageOpen(true)}
        onToggleShowHidden={(checked) => {
          if (searchActive) resetSearchState();
          setShowHidden(checked);
        }}
        onSearchInputChange={setSearchInput}
        onSubmitSearch={() => void executeSearch()}
        onSearchModeChange={setSearchMode}
        onSearchScopeChange={setSearchScope}
        onUploadClick={() => void fileDrop.pick()}
      />
      <ToolLayoutContent className="flex min-h-0 flex-col gap-3">
        <SshFilesPathBar
          sourceID={sourceID}
          sourceUsable={sourceUsable}
          isLoading={isLoading}
          searchActive={searchActive}
          currentPath={currentPath}
          pathEditing={pathEditing}
          pathInput={pathInput}
          breadcrumbs={breadcrumbs}
          favoritePaths={favoritePaths}
          isCurrentPathFavorite={isCurrentPathFavorite}
          favoritesSaving={favoritesSaving}
          setPathEditing={setPathEditing}
          setPathInput={setPathInput}
          onNavigate={(path) => navigate(path)}
          onOpenFavorite={(path) => void openFavorite(path)}
          onRequestRemoveFavorite={setPendingFavoriteRemoval}
          onReload={reloadCurrentView}
        />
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
      <SshFilesFooter
        searchActive={searchActive}
        entryCount={entries.length}
        hasSearchResults={hasSearchResults}
        searching={searching}
        loadingCanceled={loadingCanceled}
        error={error}
        tasks={tasks}
        activeTasks={activeTasks}
        onCancelLoading={cancelLoading}
        onReloadCurrentView={reloadCurrentView}
      />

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
