import {
  ArrowsClockwise,
  CloudArrowDown,
  ListDashes,
  Package,
  X,
} from '@phosphor-icons/react';
import { CancelError } from '@wailsio/runtime';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DeleteDockerImages,
  ImageBatchLimit,
  PrepareImageImports,
  PushDockerImages,
  ResolveImagePullPlatforms,
  StartImageExport,
  StartImageExports,
  StartImageImports,
  StartImagePulls,
  StartImageTagChanges,
  StartRegistryImagePulls,
} from '../../bindings/tinkerkit/imageservice';
import type {
  DockerDeleteTarget,
  DockerImageBatchResult,
  ImageImportEntry,
  ImageSource,
  Config as Settings,
} from '../../bindings/tinkerkit/models';
import { useWorkspaceTabTitle } from '../app/workspace-tab-title';
import { formatBackendError } from '../lib/backend-error';
import { createLastSourceMemory } from '../lib/last-source';
import { imageTaskMeasure, taskMeasurePercent } from '../lib/task-format';
import { sendSystemNotification } from '../lib/task-notification-feedback';
import ImageManagerDetailPage from './ImageManagerDetailPage';
import { ImageDeleteConfirmDialog } from './image-manager/ImageDeleteConfirmDialog';
import { ImageOperationDialog } from './image-manager/ImageOperationDialog';
import { ImageSearchField } from './image-manager/ImageSearchField';
import { ImageTableSection } from './image-manager/ImageTableSection';
import { SourceManagerDialog } from './image-manager/SourceManagerDialog';
import { runImageBatches } from './image-manager/batch';
import { excludeImageDeleteTag, imageDeletePreview } from './image-manager/delete-selection';
import {
  asStringList,
  bindingSource,
  buildImageRows,
  buildRenamePreview,
  clipboardList,
  copyableImageName,
  errorMessage,
  formatBytes,
  formatCreatedAt,
  IMAGE_TASK_RETENTION_MS,
  imageCreatedAtMs,
  imageExportEstimateBytes,
  imageExportReference,
  imageLabel,
  imageRowLabel,
  imageSizeBytes,
  imageWithTag,
  isLocalSource,
  isNamedImageRow,
  LOCAL_SOURCE,
  LOCAL_SOURCE_ID,
  renameFormHasInput,
  resolveContentViewState,
  resolveSources,
  resolveSourceViewState,
  sourceDisplayName,
  sourceMissingSSHProfile,
  sourceTabHostName,
  suggestedPullTarget,
  type ConfirmState,
  type ImageOperationDialogState,
  type ImageRenameForm,
  type ImageRenameScope,
  type ImageRow,
  type IndexedImage,
  type ManagedImageSource,
  type SortDirection,
  type SortKey,
} from './image-manager/model';
import { useImageManagerWatch } from './image-manager/useImageManagerWatch';
import { ImageImportDialog } from './ImageImportDialog';
import {
  Reveal,
  ToolActionButton,
  ToolHeaderField,
  ToolLayout,
  ToolLayoutContent,
  ToolLayoutFooter,
  ToolLayoutToolbar,
  toolHeaderControlClassName,
  useFocusOnActivate,
  type PendingAction,
} from './shared';
import { useSSHProfiles } from './SSHProfileManagerDialog';
import { SourceCombobox } from './SourceCombobox';
import { openTaskCenter } from './TaskCenter';
import { Badge } from './ui/badge';
import { Spinner } from './ui/spinner';
import { toast } from './ui/toast';

let imageBatchLimitRequest: Promise<number> | null = null;

// 单次批量调用的条目上限由 Go 侧持有；读取失败时退回单次调用，不在前端重复这个数字。
function imageBatchLimit() {
  imageBatchLimitRequest ??= ImageBatchLimit().catch(() => Number.POSITIVE_INFINITY);
  return imageBatchLimitRequest;
}

// 仅记住本次运行中每个 SSH 来源的拉取位置，不进入持久化配置。
const sshPullRelayMemory = new Map<string, boolean>();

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
  const sourceLabelId = useId();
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
  const [busy, setBusy] = useState<'push' | 'tag' | 'delete' | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [savingSources, setSavingSources] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [operationDialog, setOperationDialog] = useState<ImageOperationDialogState>(null);
  const [operationError, setOperationError] = useState('');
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
  const [batchExportStarting, setBatchExportStarting] = useState(false);
  const [pullStarting, setPullStarting] = useState(false);
  const [importStarting, setImportStarting] = useState(false);
  const [importPlan, setImportPlan] = useState<{
    sourceConfigKey: string;
    entries: ImageImportEntry[];
  } | null>(null);
  const importRequest = useRef<ReturnType<typeof PrepareImageImports> | null>(null);
  const [taskClock, setTaskClock] = useState(Date.now);
  const sourceIsChanging = !sourceProfileMissing && watchSourceId !== source.id;
  const isConnecting = !sourceProfileMissing && (connectionPending || sourceIsChanging);
  const displayedImages = sourceIsChanging ? [] : images;
  const currentSourceConfigKey = useRef(sourceConfigKey);
  useEffect(() => {
    currentSourceConfigKey.current = sourceConfigKey;
    importRequest.current?.cancel();
    importRequest.current = null;
    setImportStarting(false);
    setImportPlan(null);
    return () => {
      importRequest.current?.cancel();
    };
  }, [sourceConfigKey, active]);
  const refreshList = useCallback(() => {
    requestWatchReload();
  }, [requestWatchReload]);

  useEffect(() => {
    const now = Date.now();
    const expirations = tasks
      .filter((task) => task.status !== 'queued' && task.status !== 'running')
      .map((task) => Date.parse(task.updatedAt) + IMAGE_TASK_RETENTION_MS)
      .filter((expiresAt) => expiresAt > now);
    if (expirations.length === 0) return;
    const timer = window.setTimeout(() => setTaskClock(Date.now()), Math.min(...expirations) - now);
    return () => window.clearTimeout(timer);
  }, [tasks, taskClock]);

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
  const actionBlocked =
    sourceProfileMissing || isConnecting || busy !== null || sourceViewState === 'unavailable';
  const interactionBlocked = busy !== null;
  const sourceSupportsDockerMutations = source.kind !== 'registry';
  const isRegistrySource = source.kind === 'registry';
  const isSSHSource = source.kind === 'ssh';
  const currentPullPlatform = status?.localArchitecture ? `linux/${status.localArchitecture}` : '';
  const currentPullPlatformLabel = t('imageManagerTool.pullCurrentPlatform', {
    architecture: status?.localArchitecture || t('imageManagerTool.architectureUnknown'),
  });
  const sourceCanDelete = (source as ManagedImageSource).capabilities?.canDelete ?? true;
  const deletePreview = useMemo(() => imageDeletePreview(confirm?.items ?? []), [confirm?.items]);

  useEffect(() => {
    const visibleKeys = new Set(filteredRows.map((row) => row.key));
    setSelected((current) => {
      const next = new Set([...current].filter((key) => visibleKeys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [filteredRows]);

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

  const copyImageName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      toast.add({ title: t('imageManagerTool.copied') });
    } catch {
      toast.add({ title: t('imageManagerTool.copyNameFailed'), type: 'error' });
    }
  };

  const copyImageId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      toast.add({ title: t('imageManagerTool.idCopied') });
    } catch {
      toast.add({ title: t('imageManagerTool.copyIdFailed'), type: 'error' });
    }
  };

  const copyImageNames = (rows: ImageRow[]) => {
    const values = rows.map((item) => copyableImageName(source, imageRowLabel(item, unnamed)));
    void copyImageName(
      clipboardList(values, t('imageManagerTool.copyCount', { total: values.length })),
    );
  };

  const copyImageIds = (rows: ImageRow[]) => {
    const values = rows.map((item) => item.image.id);
    void copyImageId(
      clipboardList(values, t('imageManagerTool.copyCount', { total: values.length })),
    );
  };

  const copyDigest = async (digest: string) => {
    try {
      await navigator.clipboard.writeText(digest);
      toast.add({ title: t('imageManagerTool.digestCopied') });
    } catch {
      toast.add({ title: t('imageManagerTool.copyDigestFailed'), type: 'error' });
    }
  };

  const copyTag = async (tag: string) => {
    try {
      await navigator.clipboard.writeText(tag);
      toast.add({ title: t('imageManagerTool.tagCopied') });
    } catch {
      toast.add({ title: t('imageManagerTool.copyTagFailed'), type: 'error' });
    }
  };

  const notifyPushResult = (
    succeeded: string[],
    failures: DockerImageBatchResult['failed'],
    fallbackDetail?: string,
  ) => {
    const failedItems = failures ?? [];
    if (!succeeded.length && !failedItems.length && !fallbackDetail?.trim()) return;
    const partial = succeeded.length > 0 && failedItems.length > 0;
    const failed = failedItems.length > 0 || Boolean(fallbackDetail?.trim());
    const singleFailure = failedItems.length === 1 ? failedItems[0] : undefined;
    const detail = singleFailure
      ? t('imageManagerTool.operationFailureReason', {
          image: singleFailure.image,
          reason: formatBackendError(singleFailure.error),
        })
      : fallbackDetail?.trim();
    const body = partial
      ? t('imageManagerTool.notificationPartialBody', {
          succeeded: succeeded.length,
          failed: failedItems.length,
        })
      : detail
        ? t('imageManagerTool.notificationDetailBody', { detail })
        : failed
          ? t('imageManagerTool.notificationFailedBody', { total: failedItems.length })
          : succeeded.length === 1
            ? succeeded[0]
            : t('imageManagerTool.notificationSucceededBody', { total: succeeded.length });
    sendSystemNotification({
      mode: settings.taskNotificationMode,
      id: `image-push:${source.id}:${Date.now()}`,
      title: t(
        partial
          ? 'imageManagerTool.notificationPartial'
          : failed
            ? 'imageManagerTool.notificationFailed'
            : 'imageManagerTool.notificationSucceeded',
      ),
      body,
    });
  };

  const reportBatchResult = (result: DockerImageBatchResult, successKey: string) => {
    const succeeded = result.succeeded ?? [];
    const failures = result.failed ?? [];
    notifyPushResult(succeeded, failures);
    if (failures.length > 0) {
      toast.add({
        title: t('imageManagerTool.pushPartial', {
          succeeded: succeeded.length,
          failed: failures.length,
        }),
        description: failures
          .map((failure) =>
            t('imageManagerTool.operationFailureReason', {
              image: failure.image,
              reason: formatBackendError(failure.error),
            }),
          )
          .join('\n'),
        type: succeeded.length > 0 ? 'warning' : 'error',
      });
    } else {
      toast.add({ title: t(successKey) });
    }
    return { succeeded, failures };
  };

  const runPushChanges = async (changes: Array<{ source: string; target: string }>) => {
    setBusy('push');
    try {
      const limit = await imageBatchLimit();
      const results = await runImageBatches(changes, limit, (chunk) =>
        PushDockerImages(source.id, chunk),
      );
      const { succeeded, failures } = reportBatchResult(
        {
          succeeded: results.flatMap((result) => result.succeeded ?? []),
          failed: results.flatMap((result) => result.failed ?? []),
        },
        'imageManagerTool.pushed',
      );
      if (succeeded.length > 0 || changes.some((change) => change.source !== change.target)) {
        requestWatchReload();
      }
      if (failures.length === 0) setSelected(new Set());
    } catch (error) {
      const detail = errorMessage(error);
      toast.add({
        title: t('imageManagerTool.pushFailed'),
        description: detail || undefined,
        type: 'error',
      });
      if (!(error instanceof CancelError)) notifyPushResult([], [], detail);
    } finally {
      setBusy(null);
      setOperationDialog(null);
    }
  };

  const runTagChanges = async (
    changes: Array<{ source: string; target: string }>,
    removeSource: boolean,
  ) => {
    setBusy('tag');
    try {
      // Registry 换 Tag 需要网络读写且可能重推关联 Tag，统一作为后台任务执行并展示进度。
      const result = await StartImageTagChanges(source.id, changes, removeSource);
      if (result.started > 0) {
        applyTasks(result.snapshot);
        openTaskCenter('image-manager');
        setSelected(new Set());
      }
    } catch (error) {
      toast.add({
        title: t('imageManagerTool.tagChangeFailed'),
        description: errorMessage(error) || undefined,
        type: 'error',
      });
    } finally {
      setBusy(null);
      setOperationDialog(null);
    }
  };

  const operationRowsFor = (row: ImageRow) => (selected.has(row.key) ? selectedRows : [row]);

  const openPushDialog = (rows: ImageRow[]) => {
    if (
      actionBlocked ||
      !sourceSupportsDockerMutations ||
      rows.length === 0 ||
      rows.some((row) => !isNamedImageRow(row))
    ) {
      return;
    }
    setOperationError('');
    setOperationDialog({
      type: 'push',
      changes: rows.map((row) => ({ source: row.reference, target: row.reference })),
      sourceConfigKey,
      value: rows.length === 1 ? rows[0].reference : '',
    });
  };

  const openRenameDialog = (rows: ImageRow[]) => {
    if (actionBlocked || rows.length === 0 || rows.some((row) => !isNamedImageRow(row))) {
      return;
    }
    setOperationError('');
    // 单行沿用「直接输入完整名」的编辑体验，多行默认给出批量前缀；两者都可切换。
    // Registry 只支持同仓库换 Tag，单行默认直接输入 Tag，避免误改仓库。
    const single = rows.length === 1;
    setOperationDialog({
      type: 'rename',
      rows,
      sourceConfigKey,
      form: {
        scope: single && !isRegistrySource ? 'name' : 'tag',
        mode: single ? 'custom' : 'prefix',
        value: '',
        find: '',
        replacement: '',
      },
    });
  };

  const updateRenameForm = (patch: Partial<ImageRenameForm>) => {
    setOperationError('');
    setOperationDialog((current) =>
      current?.type === 'rename' ? { ...current, form: { ...current.form, ...patch } } : current,
    );
  };

  // 直接输入只在单行或作用对象为 Tag 时可用；切到完整镜像名时回退到前缀，避免批量共用同一完整名。
  const setRenameScope = (scope: ImageRenameScope) => {
    if (
      scope === 'name' &&
      operationDialog?.type === 'rename' &&
      operationDialog.rows.length > 1 &&
      operationDialog.form.mode === 'custom'
    ) {
      updateRenameForm({ scope, mode: 'prefix', value: '' });
      return;
    }
    updateRenameForm({ scope });
  };

  const openCopyTagDialog = (rows: ImageRow[]) => {
    if (actionBlocked || rows.length === 0 || rows.some((row) => !isNamedImageRow(row))) {
      return;
    }
    setOperationError('');
    setOperationDialog({ type: 'copy-tag', rows, sourceConfigKey, value: '' });
  };

  const openPullImageDialog = () => {
    if (actionBlocked) return;
    setOperationError('');
    setOperationDialog({
      type: 'pull-image',
      sourceConfigKey,
      value: '',
      target: '',
      username: '',
      password: '',
      platform: 'current',
      platforms: [],
      platformStatus: 'idle',
      platformError: '',
      relay: isSSHSource && (sshPullRelayMemory.get(source.id) ?? false),
    });
  };

  const pullPlatformRequest = useRef<ReturnType<typeof ResolveImagePullPlatforms> | null>(null);
  const pullRevision = useRef(0);
  const pullReference = operationDialog?.type === 'pull-image' ? operationDialog.value : null;
  const pullUsername = operationDialog?.type === 'pull-image' ? operationDialog.username : null;
  const pullPassword = operationDialog?.type === 'pull-image' ? operationDialog.password : null;
  useEffect(
    () => () => {
      pullRevision.current++;
      pullPlatformRequest.current?.cancel();
      pullPlatformRequest.current = null;
    },
    [pullReference, pullUsername, pullPassword, sourceConfigKey, active],
  );

  useEffect(() => {
    setOperationDialog((current) => (current?.type === 'pull-image' ? null : current));
  }, [sourceConfigKey, active]);

  const updatePullInput = (
    patch: Partial<Extract<ImageOperationDialogState, { type: 'pull-image' }>>,
  ) => {
    pullRevision.current++;
    pullPlatformRequest.current?.cancel();
    setOperationError('');
    setOperationDialog((current) =>
      current?.type === 'pull-image'
        ? {
            ...current,
            ...patch,
            target:
              isRegistrySource &&
              patch.value !== undefined &&
              (!current.target || current.target === suggestedPullTarget(current.value))
                ? suggestedPullTarget(patch.value)
                : current.target,
            platform: 'current',
            platforms: [],
            platformStatus: 'idle',
            platformError: '',
          }
        : current,
    );
  };
  // 切换「本机中转」会改变架构解析与拉取所在的主机，之前解析出的架构列表随之失效。
  const updatePullRelay = (relay: boolean) => {
    pullRevision.current++;
    pullPlatformRequest.current?.cancel();
    pullPlatformRequest.current = null;
    sshPullRelayMemory.set(source.id, relay);
    setOperationError('');
    setOperationDialog((current) =>
      current?.type === 'pull-image'
        ? {
            ...current,
            relay,
            platform: 'current',
            platforms: [],
            platformStatus: 'idle',
            platformError: '',
          }
        : current,
    );
  };
  const resolvePullPlatforms = async () => {
    if (operationDialog?.type !== 'pull-image' || !operationDialog.value.trim()) return;
    pullPlatformRequest.current?.cancel();
    const revision = ++pullRevision.current;
    const request = ResolveImagePullPlatforms(source.id, operationDialog.value.trim(), {
      username: operationDialog.username,
      password: operationDialog.password,
      platform: '',
      relay: operationDialog.relay,
    });
    pullPlatformRequest.current = request;
    setOperationDialog((current) =>
      current?.type === 'pull-image'
        ? {
            ...current,
            platform: 'current',
            platforms: [],
            platformStatus: 'loading',
            platformError: '',
          }
        : current,
    );
    try {
      const platforms = (await request) ?? [];
      if (revision !== pullRevision.current) return;
      setOperationDialog((current) =>
        current?.type === 'pull-image'
          ? { ...current, platforms, platformStatus: 'success' }
          : current,
      );
    } catch (error) {
      if (revision !== pullRevision.current || error instanceof CancelError) return;
      setOperationDialog((current) =>
        current?.type === 'pull-image'
          ? { ...current, platformStatus: 'error', platformError: errorMessage(error) }
          : current,
      );
    } finally {
      if (revision === pullRevision.current) pullPlatformRequest.current = null;
    }
  };

  const renamePreview = useMemo(
    () =>
      operationDialog?.type === 'rename' && renameFormHasInput(operationDialog.form)
        ? buildRenamePreview(operationDialog.rows, operationDialog.form, isRegistrySource)
        : [],
    [isRegistrySource, operationDialog],
  );
  const renameReady =
    renamePreview.length > 0 && renamePreview.every((item) => item.status === 'ok');

  const submitOperation = () => {
    if (!operationDialog || busy || pullStarting) return;
    if (operationDialog.sourceConfigKey !== sourceConfigKey) {
      toast.add({ title: t('imageManagerTool.sourceChangedRefresh'), type: 'warning' });
      setOperationDialog(null);
      return;
    }
    if (operationDialog.type === 'rename') {
      const { form, rows } = operationDialog;
      if (!renameFormHasInput(form)) {
        setOperationError(t('imageManagerTool.operationInputRequired'));
        return;
      }
      const preview = buildRenamePreview(rows, form, isRegistrySource);
      if (preview.some((item) => item.status !== 'ok')) {
        setOperationError(t('imageManagerTool.renamePreviewInvalid'));
        return;
      }
      void runTagChanges(
        preview.map((item) => ({ source: item.source, target: item.target })),
        true,
      );
      return;
    }
    const value = operationDialog.value.trim();
    if (operationDialog.type === 'push') {
      if (operationDialog.changes.length === 1) {
        if (!value) {
          setOperationError(t('imageManagerTool.operationInputRequired'));
          return;
        }
        if (value === operationDialog.changes[0].source) {
          void runPushChanges(operationDialog.changes);
        } else {
          void runPushChanges([{ source: operationDialog.changes[0].source, target: value }]);
        }
        return;
      }
      void runPushChanges(operationDialog.changes);
      return;
    }
    if (operationDialog.type === 'pull-image') {
      const options = {
        ...operationDialog,
        platform:
          operationDialog.platform === 'current' ? currentPullPlatform : operationDialog.platform,
      };
      if (operationDialog.platform === 'current' && !currentPullPlatform) return;
      if (!value) {
        setOperationError(t('imageManagerTool.operationInputRequired'));
        return;
      }
      if (isRegistrySource) {
        if (!operationDialog.target.trim()) {
          setOperationError(t('imageManagerTool.operationInputRequired'));
          return;
        }
        void runRegistryPull(value, operationDialog.target.trim(), options);
      } else {
        setOperationDialog(null);
        setOperationError('');
        void runPullRefs([value], options);
      }
      return;
    }
    if (!value) {
      setOperationError(t('imageManagerTool.operationInputRequired'));
      return;
    }
    if (operationDialog.type !== 'copy-tag') return;
    const changes = operationDialog.rows.map((row) => ({
      source: row.reference,
      target: imageWithTag(row.reference, value),
    }));
    void runTagChanges(changes, false);
  };

  const runDelete = async (
    sourceID: string,
    targets: DockerDeleteTarget[],
    deleteManifest: boolean,
  ) => {
    setBusy('delete');
    try {
      const limit = await imageBatchLimit();
      const results = await runImageBatches(targets, limit, (chunk) =>
        DeleteDockerImages(sourceID, chunk, deleteManifest),
      );
      const deleted = results.reduce((total, result) => total + (result.deleted?.length ?? 0), 0);
      const failures = results.flatMap((result) => result.failed ?? []);
      const failed = failures.length;
      if (failed > 0) {
        toast.add({
          title: t('imageManagerTool.deletePartial', { deleted, failed }),
          description: failures
            .map((failure) =>
              t('imageManagerTool.deleteFailureReason', {
                image: failure.imageID,
                reason: formatBackendError(failure.error),
              }),
            )
            .join('\n'),
          type: 'warning',
        });
      } else {
        toast.add({ title: t('imageManagerTool.deleted') });
      }
      setSelected(new Set());
      requestWatchReload();
    } catch (error) {
      toast.add({
        title: t('imageManagerTool.deleteFailed'),
        description: errorMessage(error) || undefined,
        type: 'error',
      });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const confirmAction = () => {
    if (!confirm || busy) return;
    if (confirm.sourceConfigKey !== sourceConfigKey) {
      toast.add({ title: t('imageManagerTool.sourceChangedRefresh'), type: 'warning' });
      setConfirm(null);
    } else void runDelete(confirm.sourceId, deletePreview.targets, confirm.deleteManifest);
  };

  const excludeConfirmTag = (tag: string) => {
    if (!confirm || busy || confirm.sourceConfigKey !== sourceConfigKey) return;
    const next = excludeImageDeleteTag(confirm.items, tag);
    if (next.removedKeys.size === 0) return;
    setSelected((current) => {
      const selected = new Set(current);
      for (const key of next.removedKeys) selected.delete(key);
      return selected;
    });
    setConfirm(next.items.length > 0 ? { ...confirm, items: next.items } : null);
  };

  const taskCutoff = Date.now() - IMAGE_TASK_RETENTION_MS;
  const visibleTasks = tasks.filter(
    (task) =>
      task.status === 'queued' ||
      task.status === 'running' ||
      Date.parse(task.updatedAt) > taskCutoff,
  );
  const activeTasks = visibleTasks.filter(
    (task) => task.status === 'queued' || task.status === 'running',
  );
  const taskProgress =
    activeTasks.length === 1
      ? taskMeasurePercent(imageTaskMeasure(activeTasks[0]), activeTasks[0].status)
      : null;
  const runBatchExport = async (requestedRows: ImageRow[] = selectedRows) => {
    const imageIDs = requestedRows.map(
      (row) => row.reference || imageExportReference(row.image, unnamed),
    );
    const estimatedSizes = requestedRows.map((row) => imageExportEstimateBytes(row.image));
    if (imageIDs.length === 0 || batchExportStarting) return;
    setBatchExportStarting(true);
    try {
      const result = await StartImageExports(source.id, imageIDs, estimatedSizes);
      if (result.started > 0) {
        applyTasks(result.snapshot);
        openTaskCenter('image-manager');
      }
    } catch (error) {
      toast.add({
        title: t('imageManagerTool.exportFailed'),
        description: errorMessage(error) || undefined,
        type: 'error',
      });
    } finally {
      setBatchExportStarting(false);
    }
  };
  const runExport = async (row: ImageRow) => {
    try {
      const result = await StartImageExport(
        source.id,
        row.reference || imageExportReference(row.image, unnamed),
        imageExportEstimateBytes(row.image),
      );
      if (result.started > 0) {
        applyTasks(result.snapshot);
        openTaskCenter('image-manager');
      }
    } catch (error) {
      toast.add({
        title: t('imageManagerTool.exportFailed'),
        description: errorMessage(error) || undefined,
        type: 'error',
      });
    }
  };
  const runPullRefs = async (
    requestedRefs: string[],
    options = { username: '', password: '', platform: '', relay: false },
  ) => {
    const refs = [...new Set(requestedRefs.map((ref) => ref.trim()).filter(Boolean))];
    if (refs.length === 0 || pullStarting) return;
    setPullStarting(true);
    try {
      const result = await StartImagePulls(source.id, refs, options);
      if (result.started > 0) {
        // 只放入后台任务队列，不弹出任务面板；进度由底栏的后台任务入口展示。
        // 拉取在后台异步执行，开始时就刷新只会拿到旧结果；完成后由 Go 侧重扫并推送 diff。
        applyTasks(result.snapshot);
      }
    } catch (error) {
      toast.add({
        title: t('imageManagerTool.pullFailed'),
        description: errorMessage(error) || undefined,
        type: 'error',
      });
    } finally {
      setPullStarting(false);
    }
  };
  const runPull = (requestedRows: ImageRow[]) =>
    runPullRefs(requestedRows.map((row) => row.reference));
  const runRegistryPull = async (
    reference: string,
    target: string,
    options: { username: string; password: string; platform: string; relay: boolean },
  ) => {
    if (pullStarting) return;
    setPullStarting(true);
    setOperationError('');
    const key = sourceConfigKey;
    try {
      const result = await StartRegistryImagePulls(
        source.id,
        [{ source: reference, target }],
        options,
      );
      applyTasks(result.snapshot);
      if (currentSourceConfigKey.current === key) setOperationDialog(null);
    } catch (reason) {
      if (currentSourceConfigKey.current === key) setOperationError(errorMessage(reason));
    } finally {
      setPullStarting(false);
    }
  };
  const runImport = async () => {
    if (actionBlocked || importStarting) return;
    setImportStarting(true);
    const key = sourceConfigKey;
    const request = PrepareImageImports(source.id);
    importRequest.current = request;
    try {
      const entries = (await request) ?? [];
      if (currentSourceConfigKey.current === key && entries.length > 0) {
        setImportPlan({ sourceConfigKey: key, entries });
      }
    } catch (reason) {
      if (!(reason instanceof CancelError) && currentSourceConfigKey.current === key) {
        toast.add({
          title: t('imageManagerTool.importFailed'),
          description: errorMessage(reason),
          type: 'error',
        });
      }
    } finally {
      if (importRequest.current === request) {
        importRequest.current = null;
        setImportStarting(false);
      }
    }
  };
  const submitImport = async (entries: ImageImportEntry[]) => {
    if (!importPlan || importPlan.sourceConfigKey !== sourceConfigKey) {
      throw new Error(t('imageManagerTool.sourceChangedRefresh'));
    }
    const key = sourceConfigKey;
    const result = await StartImageImports(source.id, entries);
    applyTasks(result.snapshot);
    if (currentSourceConfigKey.current === key) setImportPlan(null);
  };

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
        <ToolLayoutToolbar
          left={
            <div className="flex min-w-0 flex-wrap items-end gap-4 max-[700px]:w-full">
              <ToolHeaderField
                label={t('imageManagerTool.source')}
                labelId={sourceLabelId}
                className="max-[700px]:w-full"
              >
                <SourceCombobox
                  label={t('imageManagerTool.source')}
                  labelId={sourceLabelId}
                  className={toolHeaderControlClassName}
                  items={sources.map((item) => ({
                    value: item.id,
                    label: sourceDisplayName(item, t, profiles),
                  }))}
                  value={source.id}
                  onValueChange={(value) => {
                    if (value) {
                      imagesSourceMemory.remember(value);
                      setPickedSourceId(value);
                    }
                  }}
                  manage={{ label: t('imageManagerTool.manageSources'), onClick: openManage }}
                />
                {sourceProfileMissing ? (
                  <Badge variant="destructive">{t('imageManagerTool.sshProfileMissing')}</Badge>
                ) : null}
              </ToolHeaderField>
              <ImageSearchField
                id="image-manager-search"
                inputRef={searchRef}
                label={t('imageManagerTool.search')}
                value={search}
                onSearch={setSearch}
                placeholder={t('imageManagerTool.searchPlaceholder')}
              />
            </div>
          }
          right={
            <div className="flex min-w-0 flex-wrap items-center gap-2 max-[700px]:w-full max-[700px]:justify-end">
              <ToolActionButton
                variant="secondary"
                icon={CloudArrowDown}
                label={t('imageManagerTool.pull')}
                disabled={actionBlocked || pullStarting}
                onPress={openPullImageDialog}
              />
              <ToolActionButton
                variant="secondary"
                label={t('imageManagerTool.importTar')}
                leading={
                  importStarting ? (
                    <Spinner className="size-3.5" />
                  ) : (
                    <Package className="size-3.5" weight="regular" aria-hidden />
                  )
                }
                disabled={actionBlocked || importStarting}
                onPress={() => void runImport()}
              />
              {sourceViewState === 'connecting' ? (
                <ToolActionButton
                  variant="secondary"
                  solid
                  icon={X}
                  label={t('common.cancel')}
                  onPress={cancelWatch}
                />
              ) : (
                <ToolActionButton
                  variant="secondary"
                  solid
                  label={t('imageManagerTool.refresh')}
                  leading={<ArrowsClockwise className="size-3.5" weight="regular" aria-hidden />}
                  disabled={busy !== null || sourceProfileMissing}
                  onPress={() => {
                    refreshList();
                  }}
                />
              )}
            </div>
          }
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
        <ToolLayoutFooter>
          <div className="flex items-center justify-between gap-3 pt-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
              {search.trim() ? (
                <span>{t('common.foundCount', { total: filteredRows.length })}</span>
              ) : indexedRows.length > 0 ? (
                <span>{t('common.itemCount', { total: filteredRows.length })}</span>
              ) : null}
              <span>
                {t('imageManagerTool.filteredSize', {
                  size:
                    formatBytes(filteredTotalBytes, i18n.language) ||
                    t('imageManagerTool.emptyValue'),
                })}
              </span>
              {selectedCount > 0 ? (
                <span>{t('imageManagerTool.selectedCount', { count: selectedCount })}</span>
              ) : null}
              {hasSnapshot ? (
                <span title={snapshotUpdatedAt || undefined}>
                  {snapshotUpdatedAt
                    ? t('imageManagerTool.snapshotUpdatedAt', {
                        time: formatCreatedAt(snapshotUpdatedAt, i18n.language),
                      })
                    : t('imageManagerTool.snapshotCached')}
                </span>
              ) : null}
              {hasSnapshot && contentError ? (
                <span className="text-destructive">{contentError}</span>
              ) : null}
              {activeTasks.length > 0 || visibleTasks.length > 0 ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-2 text-left text-muted-foreground hover:text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  onClick={() => openTaskCenter('image-manager')}
                  aria-label={t('imageManagerTool.backgroundTasks')}
                >
                  {activeTasks.length > 0 ? (
                    <>
                      <span
                        className={`relative h-1.5 w-20 overflow-hidden rounded-full bg-muted ${taskProgress === null ? 'animate-pulse motion-reduce:animate-none' : ''}`}
                        aria-hidden="true"
                      >
                        <span
                          className="absolute inset-y-0 left-0 rounded-full bg-primary"
                          style={{ width: `${taskProgress ?? 0}%` }}
                        />
                      </span>
                      <span>
                        {t('imageManagerTool.backgroundTasksCount', { count: activeTasks.length })}
                      </span>
                    </>
                  ) : (
                    <ListDashes size={14} weight="regular" aria-hidden="true" />
                  )}
                </button>
              ) : null}
            </div>
          </div>
        </ToolLayoutFooter>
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
