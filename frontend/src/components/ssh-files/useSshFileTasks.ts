import { Events } from '@wailsio/runtime';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalculateRemoteSize, GetFileTasks } from '../../../bindings/tinkerkit/fileservice';
import type { FileTask } from '../../../bindings/tinkerkit/internal/sshfile/models';
import type { FileTaskSnapshot, RemoteFileEntry } from '../../../bindings/tinkerkit/models';
import { errorMessage, type OperationConflictState } from './model';

type UseSshFileTasksOptions = {
  active: boolean;
  sourceID: string;
  sourceUsable: boolean;
  currentPath: string;
  showHidden: boolean;
  hasActiveConflict: boolean;
  loadDirectory: (
    sourceID: string,
    path: string,
    showHidden: boolean,
    force?: boolean,
  ) => Promise<void>;
  resetSearchState: () => void;
  onConflictDetected: (conflict: OperationConflictState) => void;
  onError: (message: string) => void;
};

/**
 * 订阅并管理远程文件任务状态、目录大小统计以及任务完成/冲突联动刷新。
 */
export function useSshFileTasks({
  active,
  sourceID,
  sourceUsable,
  currentPath,
  showHidden,
  hasActiveConflict,
  loadDirectory,
  resetSearchState,
  onConflictDetected,
  onError,
}: UseSshFileTasksOptions) {
  const [tasks, setTasks] = useState<FileTask[]>([]);
  const [sizeValues, setSizeValues] = useState<Record<string, number>>({});
  const taskRevisionRef = useRef(0);
  const refreshedUploadTasks = useRef(new Set<string>());
  const refreshedOperationTasks = useRef(new Set<string>());
  const handledConflictTasks = useRef(new Set<string>());

  const applyTaskSnapshot = useCallback((snapshot: FileTaskSnapshot) => {
    if (snapshot.revision < taskRevisionRef.current) return;
    taskRevisionRef.current = snapshot.revision;
    const nextTasks = snapshot.tasks ?? [];
    setTasks(nextTasks);
    setSizeValues((current) => {
      const next = { ...current };
      for (const task of nextTasks) {
        if (task.type === 'size' && task.status === 'success' && task.target) {
          next[task.target] = task.completed;
        }
      }
      return next;
    });
  }, []);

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
    for (const task of tasks) {
      if (task.status !== 'conflict') {
        handledConflictTasks.current.delete(task.id);
      }
    }
    if (!active || !sourceUsable || hasActiveConflict) return;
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
    onConflictDetected({
      taskID: conflictTask.id,
      operation: conflictTask.type === 'copy' ? 'copy' : 'move',
      paths: conflictTask.paths ?? [],
      target: conflictTask.target ?? '/',
      value: conflictTask.target ?? '/',
      conflicts: conflictTask.conflicts ?? [],
    });
  }, [active, hasActiveConflict, onConflictDetected, sourceID, sourceUsable, tasks]);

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
    tasks,
  ]);

  const calculateSize = useCallback(
    async (entry: RemoteFileEntry) => {
      if (!sourceUsable) return;
      try {
        const snapshot = await CalculateRemoteSize(sourceID, entry.path);
        applyTaskSnapshot(snapshot);
      } catch (reason) {
        onError(errorMessage(reason));
      }
    },
    [applyTaskSnapshot, onError, sourceID, sourceUsable],
  );

  const activeTasks = useMemo(
    () =>
      tasks.filter(
        (task) => task.status === 'queued' || task.status === 'running' || task.status === 'scanning',
      ),
    [tasks],
  );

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

  return {
    tasks,
    activeTasks,
    sizeValues,
    calculatingSizePaths,
    applyTaskSnapshot,
    calculateSize,
  };
}
