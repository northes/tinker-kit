import { CancelError } from '@wailsio/runtime';
import { type Dispatch, type SetStateAction, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DeleteDockerImages,
  ImageBatchLimit,
  PushDockerImages,
  ResolveImagePullPlatforms,
  StartImageTagChanges,
} from '../../../bindings/tinkerkit/imageservice';
import type {
  DockerDeleteTarget,
  DockerImageBatchResult,
  ImageSource,
  ImageTaskSnapshot,
  Config as Settings,
} from '../../../bindings/tinkerkit/models';
import { formatBackendError } from '../../lib/backend-error';
import { sendSystemNotification } from '../../lib/task-notification-feedback';
import { openTaskCenter } from '../TaskCenter';
import { toast } from '../ui/toast';
import { runImageBatches } from './batch';
import { excludeImageDeleteTag, imageDeletePreview } from './delete-selection';
import {
  buildRenamePreview,
  clipboardList,
  copyableImageName,
  errorMessage,
  imageRowLabel,
  imageWithTag,
  isNamedImageRow,
  renameFormHasInput,
  suggestedPullTarget,
  type ConfirmState,
  type ImageOperationDialogState,
  type ImageRenameForm,
  type ImageRenameScope,
  type ImageRow,
} from './model';

let imageBatchLimitRequest: Promise<number> | null = null;

// 单次批量调用的条目上限由 Go 侧持有；读取失败时退回单次调用，不在前端重复这个数字。
function imageBatchLimit() {
  imageBatchLimitRequest ??= ImageBatchLimit().catch(() => Number.POSITIVE_INFINITY);
  return imageBatchLimitRequest;
}

// 仅记住本次运行中每个 SSH 来源的拉取位置，不进入持久化配置。
const sshPullRelayMemory = new Map<string, boolean>();

type PullOptions = {
  username: string;
  password: string;
  platform: string;
  relay: boolean;
};

type UseImageManagerActionsParams = {
  active: boolean;
  source: ImageSource;
  sourceConfigKey: string;
  actionBlocked: boolean;
  sourceSupportsDockerMutations: boolean;
  isRegistrySource: boolean;
  isSSHSource: boolean;
  currentPullPlatform: string;
  unnamed: string;
  selected: Set<string>;
  selectedRows: ImageRow[];
  setSelected: Dispatch<SetStateAction<Set<string>>>;
  requestWatchReload: () => void;
  applyTasks: (snapshot: ImageTaskSnapshot) => void;
  taskNotificationMode: Settings['taskNotificationMode'];
  pullStarting: boolean;
  runPullRefs: (requestedRefs: string[], options?: PullOptions) => Promise<void>;
  runRegistryPull: (
    reference: string,
    target: string,
    options: PullOptions,
  ) => Promise<{ ok: true } | { ok: false; error: string } | null>;
};

// 集中管理镜像推送、改名/复制 Tag、拉取配置、删除确认与剪贴板复制动作。
export function useImageManagerActions({
  active,
  source,
  sourceConfigKey,
  actionBlocked,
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
  taskNotificationMode,
  pullStarting,
  runPullRefs,
  runRegistryPull,
}: UseImageManagerActionsParams) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<'push' | 'tag' | 'delete' | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [operationDialog, setOperationDialog] = useState<ImageOperationDialogState>(null);
  const [operationError, setOperationError] = useState('');

  const deletePreview = useMemo(() => imageDeletePreview(confirm?.items ?? []), [confirm?.items]);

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
      mode: taskNotificationMode,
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

  const blocked = actionBlocked || busy !== null;

  const operationRowsFor = (row: ImageRow) => (selected.has(row.key) ? selectedRows : [row]);

  const openPushDialog = (rows: ImageRow[]) => {
    if (
      blocked ||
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
    if (blocked || rows.length === 0 || rows.some((row) => !isNamedImageRow(row))) {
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
    if (blocked || rows.length === 0 || rows.some((row) => !isNamedImageRow(row))) {
      return;
    }
    setOperationError('');
    setOperationDialog({ type: 'copy-tag', rows, sourceConfigKey, value: '' });
  };

  const openPullImageDialog = () => {
    if (blocked) return;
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
        setOperationError('');
        void runRegistryPull(value, operationDialog.target.trim(), options).then((outcome) => {
          if (!outcome) return;
          if (outcome.ok) {
            setOperationDialog(null);
          } else {
            setOperationError(outcome.error);
          }
        });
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
      const selectedNext = new Set(current);
      for (const key of next.removedKeys) selectedNext.delete(key);
      return selectedNext;
    });
    setConfirm(next.items.length > 0 ? { ...confirm, items: next.items } : null);
  };

  return {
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
  };
}
