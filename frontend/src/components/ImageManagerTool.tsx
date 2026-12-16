import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImageSource, Config as Settings } from '../../bindings/tinkerkit/models';
import { useWorkspaceTabTitle } from '../app/workspace-tab-title';
import { formatBackendError } from '../lib/backend-error';
import { createLastSourceMemory } from '../lib/last-source';
import ImageManagerDetailPage from './ImageManagerDetailPage';
import { ImageImportDialog } from './ImageImportDialog';
import { useSSHProfiles } from './SSHProfileManagerDialog';
import { ImageDeleteConfirmDialog } from './image-manager/ImageDeleteConfirmDialog';
import { ImageManagerFooter } from './image-manager/ImageManagerFooter';
import { ImageManagerToolbar } from './image-manager/ImageManagerToolbar';
import { ImageOperationDialog } from './image-manager/ImageOperationDialog';
import { ImageTableSection } from './image-manager/ImageTableSection';
import { SourceManagerDialog } from './image-manager/SourceManagerDialog';
import {
  asStringList,
  bindingSource,
  buildImageRows,
  imageCreatedAtMs,
  imageLabel,
  imageRowLabel,
  imageSizeBytes,
  isLocalSource,
  LOCAL_SOURCE,
  LOCAL_SOURCE_ID,
  resolveContentViewState,
  resolveSources,
  resolveSourceViewState,
  sourceMissingSSHProfile,
  sourceTabHostName,
  type ImageRow,
  type IndexedImage,
  type ManagedImageSource,
  type SortDirection,
  type SortKey,
} from './image-manager/model';
import { useImageManagerActions } from './image-manager/useImageManagerActions';
import { useImageManagerWatch } from './image-manager/useImageManagerWatch';
import { useImageTasks } from './image-manager/useImageTasks';
import {
  Reveal,
  ToolLayout,
  ToolLayoutContent,
  useFocusOnActivate,
  type PendingAction,
} from './shared';

// 本次运行内最近一次选中的来源：新建的镜像管理标签沿用同一个来源，含「本机」。
// 只活在内存里，不写 localStorage，也不跨重启恢复。
const imagesSourceMemory = createLastSourceMemory();

export default function ImageManagerTool({
  active,
  settings,
  onSettingsChange,
  pending,
  clearPending,
}: {
  active: boolean;
  settings: Settings;
  onSettingsChange: (patch: Pick<Settings, 'dockerCLIPath' | 'imageSources'>) => Promise<void>;
  pending: PendingAction | null;
  clearPending: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { profiles } = useSSHProfiles();
  const consumed = useRef<PendingAction | null>(null);
  const sources = useMemo(() => resolveSources(settings.imageSources), [settings.imageSources]);
  const cliPath = settings.dockerCLIPath ?? '';
  // 默认加载来源列表的首项；用户在本工具内选过、且该来源仍存在时保留该选择。
  // 新标签在挂载时取一次本工具上次选中的来源，之后不随其它标签的选择变化。
  const [pickedSourceId, setPickedSourceId] = useState<string | null>(
    () => imagesSourceMemory.current() || null,
  );
  const source = sources.find((item) => item.id === pickedSourceId) ?? sources[0] ?? LOCAL_SOURCE;
  const tabHostName = useMemo(() => sourceTabHostName(source, profiles), [source, profiles]);
  useWorkspaceTabTitle(tabHostName);
  const sourceProfileMissing = sourceMissingSSHProfile(source, profiles);
  const sourceConfigKey = JSON.stringify({
    source,
    profile:
      source.kind === 'ssh' ? profiles.find((item) => item.id === source.sshProfileID) : null,
  });

  const {
    connectionPending,
    watchCanceled,
    cancelWatch,
    restartWatch,
    loadError,
    status,
    watchSourceId,
    images,
    selected,
    setSelected,
    isUpdating,
    isInitialLoad,
    hasSnapshot,
    snapshotUpdatedAt,
    tasks,
    requestWatchReload,
    applyTasks,
  } = useImageManagerWatch({ active, source, sourceProfileMissing, sourceConfigKey, cliPath });

  const [manageOpen, setManageOpen] = useState(false);
  const [savingSources, setSavingSources] = useState(false);
  const [detailTarget, setDetailTarget] = useState<{
    sourceId: string;
    imageId: string;
  } | null>(null);
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useFocusOnActivate(active, () => {
    if (detailTarget) return true; // 详情页盖住列表时放弃，不要补
    const el = searchRef.current;
    if (!el) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return true;
    el.focus();
    return true;
  });
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const sourceIsChanging = !sourceProfileMissing && watchSourceId !== source.id;
  const isConnecting = !sourceProfileMissing && (connectionPending || sourceIsChanging);
  const displayedImages = sourceIsChanging ? [] : images;
  const refreshList = useCallback(() => {
    requestWatchReload();
  }, [requestWatchReload]);

  useEffect(() => {
    if (!pending || pending.tool !== 'image-manager' || consumed.current === pending) return;
    consumed.current = pending;
    clearPending();
    if (pending.action === 'refresh') {
      refreshList();
    }
  }, [clearPending, pending, refreshList]);

  const unnamed = t('imageManagerTool.unnamed');
  const indexedRows = useMemo<IndexedImage[]>(
    () =>
      buildImageRows(displayedImages).map((row) => ({
        row,
        searchId: row.image.id.toLocaleLowerCase(),
        // 同时匹配行名称与全部 tag，避免因展示顺序变化导致搜索结果闪烁。
        searchName: [imageLabel(row.image, ''), row.reference, ...asStringList(row.image.tags)]
          .join(' ')
          .toLocaleLowerCase(),
        sortName: imageRowLabel(row, '').toLocaleLowerCase(),
        sizeBytes: imageSizeBytes(row.image),
        createdAtMs: imageCreatedAtMs(row.image.createdAt),
      })),
    [displayedImages],
  );
  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const next = query
      ? indexedRows.filter(
          (item) => item.searchId.includes(query) || item.searchName.includes(query),
        )
      : [...indexedRows];
    const direction = sortDirection === 'asc' ? 1 : -1;
    next.sort((left, right) => {
      if (sortKey === 'createdAt') {
        if (left.createdAtMs === null || right.createdAtMs === null) {
          if (left.createdAtMs === right.createdAtMs) return 0;
          return left.createdAtMs === null ? 1 : -1;
        }
        return (left.createdAtMs - right.createdAtMs) * direction;
      }
      const comparison =
        sortKey === 'name'
          ? left.sortName.localeCompare(right.sortName, i18n.language, {
              sensitivity: 'base',
            })
          : left.sizeBytes - right.sizeBytes;
      return comparison * direction;
    });
    return next.map((item) => item.row);
  }, [i18n.language, indexedRows, search, sortDirection, sortKey]);
  const selectedCount = sourceIsChanging ? 0 : selected.size;
  const selectedRows = sourceIsChanging ? [] : filteredRows.filter((row) => selected.has(row.key));
  const allSelected = filteredRows.length > 0 && filteredRows.every((row) => selected.has(row.key));
  const someSelected = filteredRows.some((row) => selected.has(row.key)) && !allSelected;
  // 总大小按镜像去重（同一镜像的多个 tag 共享同一份磁盘占用），行数则按 tag 计。
  const filteredTotalBytes = useMemo(() => {
    const seen = new Set<string>();
    let total = 0;
    for (const row of filteredRows) {
      if (seen.has(row.image.id)) continue;
      seen.add(row.image.id);
      total += imageSizeBytes(row.image);
    }
    return total;
  }, [filteredRows]);

  const sourceViewState = sourceProfileMissing
    ? 'unavailable'
    : resolveSourceViewState(isConnecting, status, loadError, isUpdating, isInitialLoad);
  const contentError = sourceProfileMissing
    ? t('imageManagerTool.sshProfileMissingHint')
    : loadError || (status?.error ? formatBackendError(status.error) : '') || '';
  const contentViewState = resolveContentViewState(
    isConnecting,
    hasSnapshot,
    images.length,
    filteredRows.length,
    sourceViewState,
  );
  const sourceSupportsDockerMutations = source.kind !== 'registry';
  const isRegistrySource = source.kind === 'registry';
  const isSSHSource = source.kind === 'ssh';
  const currentPullPlatform = status?.localArchitecture ? `linux/${status.localArchitecture}` : '';
  const currentPullPlatformLabel = t('imageManagerTool.pullCurrentPlatform', {
    architecture: status?.localArchitecture || t('imageManagerTool.architectureUnknown'),
  });
  const sourceCanDelete = (source as ManagedImageSource).capabilities?.canDelete ?? true;

  useEffect(() => {
    const visibleKeys = new Set(filteredRows.map((row) => row.key));
    setSelected((current) => {
      const next = new Set([...current].filter((key) => visibleKeys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [filteredRows, setSelected]);

  const openManage = () => setManageOpen(true);

  const saveManagedSources = async (managed: ImageSource[]) => {
    const nextSources = managed.map((item) =>
      isLocalSource(item)
        ? bindingSource({
            ...LOCAL_SOURCE,
            id: LOCAL_SOURCE_ID,
            kind: 'local',
          } as ManagedImageSource)
        : bindingSource(item as ManagedImageSource),
    );
    const invalid = nextSources.find((item) =>
      item.kind === 'ssh'
        ? !item.sshProfileID.trim() || !profiles.some((profile) => profile.id === item.sshProfileID)
        : item.kind === 'registry'
          ? !item.registryURL.trim()
          : false,
    );
    if (invalid)
      throw new Error(
        t(
          invalid.kind === 'ssh'
            ? 'imageManagerTool.sshProfileRequired'
            : 'imageManagerTool.registryURLRequired',
        ),
      );
    setSavingSources(true);
    try {
      await onSettingsChange({ dockerCLIPath: cliPath, imageSources: nextSources });
    } finally {
      setSavingSources(false);
    }
  };

  const viewRow = (row: ImageRow) =>
    setDetailTarget({ sourceId: source.id, imageId: row.image.id });

  const actionBaseBlocked =
    sourceProfileMissing || isConnecting || sourceViewState === 'unavailable';
  const {
    pullStarting,
    importStarting,
    importPlan,
    setImportPlan,
    visibleTasks,
    activeTasks,
    taskProgress,
    runBatchExport,
    runExport,
    runPullRefs,
    runPull,
    runRegistryPull,
    runImport,
    submitImport,
  } = useImageTasks({
    active,
    sourceId: source.id,
    sourceConfigKey,
    actionBlocked: actionBaseBlocked,
    unnamed,
    selectedRows,
    tasks,
    applyTasks,
  });

  const {
    busy,
    confirm,
    setConfirm,
    deletePreview,
    operationDialog,
    setOperationDialog,
    operationError,
    setOperationError,
    renamePreview,
    renameReady,
    copyImageNames,
    copyImageIds,
    copyDigest,
    copyTag,
    operationRowsFor,
    openPushDialog,
    openRenameDialog,
    updateRenameForm,
    setRenameScope,
    openCopyTagDialog,
    openPullImageDialog,
    updatePullInput,
    updatePullRelay,
    resolvePullPlatforms,
    submitOperation,
    confirmAction,
    excludeConfirmTag,
  } = useImageManagerActions({
    active,
    source,
    sourceConfigKey,
    actionBlocked: actionBaseBlocked,
    sourceSupportsDockerMutations,
    isRegistrySource,
    isSSHSource,
    currentPullPlatform,
    unnamed,
    selected,
    selectedRows,
    setSelected,
    requestWatchReload,
    applyTasks,
    taskNotificationMode: settings.taskNotificationMode,
    pullStarting,
    runPullRefs,
    runRegistryPull,
  });

  const actionBlocked = actionBaseBlocked || busy !== null;
  const interactionBlocked = busy !== null;

  return (
    <Reveal index={0} fill active={active}>
      <div className="relative h-full min-h-0">
        <div
          className={
            detailTarget
              ? 'pointer-events-none invisible absolute inset-0 overflow-hidden'
              : 'h-full min-h-0'
          }
        >
          <ToolLayout>
            <ImageManagerToolbar
              sources={sources}
              source={source}
              profiles={profiles}
              sourceProfileMissing={sourceProfileMissing}
              onSourceChange={(value) => {
                imagesSourceMemory.remember(value);
                setPickedSourceId(value);
              }}
              onManageSources={openManage}
              search={search}
              searchRef={searchRef}
              onSearchChange={setSearch}
              actionBlocked={actionBlocked}
              pullStarting={pullStarting}
              importStarting={importStarting}
              busy={busy}
              isConnecting={sourceViewState === 'connecting'}
              onOpenPullDialog={openPullImageDialog}
              onRunImport={() => void runImport()}
              onCancelWatch={cancelWatch}
              onRefresh={refreshList}
            />
            <ToolLayoutContent className="flex min-h-0 flex-col">
              <ImageTableSection
                watchCanceled={watchCanceled}
                restartWatch={restartWatch}
                cancelWatch={cancelWatch}
                contentViewState={contentViewState}
                sourceViewState={sourceViewState}
                contentError={contentError}
                refreshList={refreshList}
                filteredRows={filteredRows}
                selected={selected}
                setSelected={setSelected}
                allSelected={allSelected}
                someSelected={someSelected}
                sortKey={sortKey}
                setSortKey={setSortKey}
                sortDirection={sortDirection}
                setSortDirection={setSortDirection}
                operationRowsFor={operationRowsFor}
                source={source}
                sourceSupportsDockerMutations={sourceSupportsDockerMutations}
                sourceCanDelete={sourceCanDelete}
                sourceConfigKey={sourceConfigKey}
                images={images}
                unnamed={unnamed}
                interactionBlocked={interactionBlocked}
                actionBlocked={actionBlocked}
                viewRow={viewRow}
                copyImageNames={copyImageNames}
                copyImageIds={copyImageIds}
                runExport={runExport}
                runBatchExport={runBatchExport}
                runPull={runPull}
                openPushDialog={openPushDialog}
                openRenameDialog={openRenameDialog}
                openCopyTagDialog={openCopyTagDialog}
                setConfirm={setConfirm}
              />
            </ToolLayoutContent>
            <ImageManagerFooter
              search={search}
              filteredCount={filteredRows.length}
              totalCount={indexedRows.length}
              filteredTotalBytes={filteredTotalBytes}
              selectedCount={selectedCount}
              hasSnapshot={hasSnapshot}
              snapshotUpdatedAt={snapshotUpdatedAt}
              contentError={contentError}
              activeTasksCount={activeTasks.length}
              visibleTasksCount={visibleTasks.length}
              taskProgress={taskProgress}
            />
            <ImageOperationDialog
              operationDialog={operationDialog}
              setOperationDialog={setOperationDialog}
              operationError={operationError}
              setOperationError={setOperationError}
              busy={busy}
              pullStarting={pullStarting}
              isSSHSource={isSSHSource}
              isRegistrySource={isRegistrySource}
              currentPullPlatform={currentPullPlatform}
              currentPullPlatformLabel={currentPullPlatformLabel}
              renamePreview={renamePreview}
              renameReady={renameReady}
              updateRenameForm={updateRenameForm}
              setRenameScope={setRenameScope}
              updatePullInput={updatePullInput}
              updatePullRelay={updatePullRelay}
              resolvePullPlatforms={resolvePullPlatforms}
              onSubmit={submitOperation}
            />
          </ToolLayout>
        </div>
        {detailTarget ? (
          <div className="absolute inset-0 min-h-0">
            <ImageManagerDetailPage
              active={active}
              imageId={detailTarget.imageId}
              sourceId={detailTarget.sourceId}
              onBack={() => setDetailTarget(null)}
            />
          </div>
        ) : null}
      </div>
      {importPlan && importPlan.sourceConfigKey === sourceConfigKey ? (
        <ImageImportDialog
          entries={importPlan.entries}
          onClose={() => setImportPlan(null)}
          onSubmit={submitImport}
        />
      ) : null}
      <SourceManagerDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        sources={sources}
        activeSourceId={source.id}
        profiles={profiles}
        savingSources={savingSources}
        saveManagedSources={saveManagedSources}
      />
      <ImageDeleteConfirmDialog
        confirm={confirm}
        setConfirm={setConfirm}
        busy={busy}
        sourceConfigKey={sourceConfigKey}
        deletePreview={deletePreview}
        unnamed={unnamed}
        onConfirm={confirmAction}
        onCopyDigest={copyDigest}
        onCopyTag={copyTag}
        onExcludeTag={excludeConfirmTag}
      />
    </Reveal>
  );
}
