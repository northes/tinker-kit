import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CancelFileTask,
  OperateRemoteFiles,
  ResolveRemoteFileTask,
  StartRemoteFileOperation,
} from '../../../bindings/tinkerkit/fileservice';
import type { FileTaskSnapshot } from '../../../bindings/tinkerkit/models';
import { toast } from '../ui/toast';
import {
  archiveStem,
  basename,
  errorMessage,
  normalizeRemotePath,
  remoteParent,
  type OperationConflictState,
  type OperationDialogState,
  type RemoteFileOperation,
  type RemoteOperationRunResult,
} from './model';

type UseSshFileOperationsOptions = {
  sourceID: string;
  sourceUsable: boolean;
  currentPath: string;
  showHidden: boolean;
  setSelected: (paths: string[]) => void;
  resetSearchState: () => void;
  loadDirectory: (
    sourceID: string,
    path: string,
    showHidden: boolean,
    force?: boolean,
  ) => Promise<void>;
  applyTaskSnapshot: (snapshot: FileTaskSnapshot) => void;
};

/**
 * 管理远程文件操作（复制、移动、重命名、压缩、解压、删除）的弹窗、执行与冲突解决。
 */
export function useSshFileOperations({
  sourceID,
  sourceUsable,
  currentPath,
  showHidden,
  setSelected,
  resetSearchState,
  loadDirectory,
  applyTaskSnapshot,
}: UseSshFileOperationsOptions) {
  const { t } = useTranslation();
  const [operationDialog, setOperationDialog] = useState<OperationDialogState>(null);
  const [operationConflict, setOperationConflict] = useState<OperationConflictState>(null);
  const [deletePaths, setDeletePaths] = useState<string[] | null>(null);
  const [operationError, setOperationError] = useState('');
  const [operationRunning, setOperationRunning] = useState(false);

  const handleTaskConflict = useCallback((conflict: OperationConflictState) => {
    setOperationError('');
    setOperationConflict(conflict);
  }, []);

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

  return {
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
  };
}
