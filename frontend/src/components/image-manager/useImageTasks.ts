import { CancelError } from '@wailsio/runtime';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PrepareImageImports,
  StartImageExport,
  StartImageExports,
  StartImageImports,
  StartImagePulls,
  StartRegistryImagePulls,
} from '../../../bindings/tinkerkit/imageservice';
import type { ImageImportEntry, ImageTaskSnapshot } from '../../../bindings/tinkerkit/models';
import { imageTaskMeasure, taskMeasurePercent } from '../../lib/task-format';
import { openTaskCenter } from '../TaskCenter';
import { toast } from '../ui/toast';
import {
  errorMessage,
  IMAGE_TASK_RETENTION_MS,
  imageExportEstimateBytes,
  imageExportReference,
  type ImageRow,
} from './model';

type PullOptions = {
  username: string;
  password: string;
  platform: string;
  relay: boolean;
};

type UseImageTasksParams = {
  active: boolean;
  sourceId: string;
  sourceConfigKey: string;
  actionBlocked: boolean;
  unnamed: string;
  selectedRows: ImageRow[];
  tasks: NonNullable<ImageTaskSnapshot['tasks']>;
  applyTasks: (snapshot: ImageTaskSnapshot) => void;
};

// 统一编排镜像导出、拉取、导入以及后台任务进度状态。
export function useImageTasks({
  active,
  sourceId,
  sourceConfigKey,
  actionBlocked,
  unnamed,
  selectedRows,
  tasks,
  applyTasks,
}: UseImageTasksParams) {
  const { t } = useTranslation();
  const [batchExportStarting, setBatchExportStarting] = useState(false);
  const [pullStarting, setPullStarting] = useState(false);
  const [importStarting, setImportStarting] = useState(false);
  const [importPlan, setImportPlan] = useState<{
    sourceConfigKey: string;
    entries: ImageImportEntry[];
  } | null>(null);
  const importRequest = useRef<ReturnType<typeof PrepareImageImports> | null>(null);
  const [taskClock, setTaskClock] = useState(Date.now);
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
      const result = await StartImageExports(sourceId, imageIDs, estimatedSizes);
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
        sourceId,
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
    options: PullOptions = { username: '', password: '', platform: '', relay: false },
  ) => {
    const refs = [...new Set(requestedRefs.map((ref) => ref.trim()).filter(Boolean))];
    if (refs.length === 0 || pullStarting) return;
    setPullStarting(true);
    try {
      const result = await StartImagePulls(sourceId, refs, options);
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
    options: PullOptions,
  ): Promise<{ ok: true } | { ok: false; error: string } | null> => {
    if (pullStarting) return null;
    setPullStarting(true);
    const key = sourceConfigKey;
    try {
      const result = await StartRegistryImagePulls(
        sourceId,
        [{ source: reference, target }],
        options,
      );
      applyTasks(result.snapshot);
      return currentSourceConfigKey.current === key ? { ok: true } : null;
    } catch (reason) {
      return currentSourceConfigKey.current === key
        ? { ok: false, error: errorMessage(reason) }
        : null;
    } finally {
      setPullStarting(false);
    }
  };

  const runImport = async () => {
    if (actionBlocked || importStarting) return;
    setImportStarting(true);
    const key = sourceConfigKey;
    const request = PrepareImageImports(sourceId);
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
    const result = await StartImageImports(sourceId, entries);
    applyTasks(result.snapshot);
    if (currentSourceConfigKey.current === key) setImportPlan(null);
  };

  return {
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
  };
}
