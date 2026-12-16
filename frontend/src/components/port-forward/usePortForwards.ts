import { arrayMove } from '@dnd-kit/sortable';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PortForward, PortSource } from '../../../bindings/tinkerkit/models';
import {
  GetColumnWidths,
  GetForwardSources,
  GetForwards,
  ReorderForwards,
  SaveColumnWidths,
  SaveForwardSources,
  StartForward,
  StopForward,
} from '../../../bindings/tinkerkit/portservice';
import { formatBackendError } from '../../lib/backend-error';
import { isLocalSource, sourceLabel } from '../../lib/local-source';
import { clampColumnWidth, resolveColumnWidths } from '../port-list-chrome';
import {
  FORWARD_COLUMNS,
  FORWARD_COLUMN_WIDTHS,
  FORWARD_HANDLE_COLUMN_WIDTH,
  forwardLabel,
  type ForwardSortKey,
  type SortState,
} from './forward-model';

// 管理端口转发列表的数据获取、轮询、筛选排序、列宽与拖拽重排等状态。
export function usePortForwards(active: boolean) {
  const { t, i18n } = useTranslation();
  const [sources, setSources] = useState<PortSource[]>([]);
  const [forwards, setForwards] = useState<PortForward[]>([]);
  const [forwardSearchDraft, setForwardSearchDraft] = useState('');
  const [forwardSearch, setForwardSearch] = useState('');
  const [directionFilter, setDirectionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  // 转发列表默认按持久化的定义顺序展示，新增的规则追加在末尾；列排序是临时视图。
  const [forwardSort, setForwardSort] = useState<SortState | null>(null);
  const [forwardLiveMessage, setForwardLiveMessage] = useState('');
  const [forwardColumnWidths, setForwardColumnWidths] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [busyForward, setBusyForward] = useState('');
  const [savingSources, setSavingSources] = useState(false);

  const refreshSources = useCallback(async () => {
    try {
      setSources((await GetForwardSources()) ?? []);
    } catch (cause) {
      setError(formatBackendError(cause));
    }
  }, []);

  useEffect(() => {
    if (active) void refreshSources();
  }, [active, refreshSources]);

  useEffect(() => {
    if (!active) return;
    const refresh = () => void refreshSources();
    window.addEventListener('tinkerkit:config-replaced', refresh);
    return () => window.removeEventListener('tinkerkit:config-replaced', refresh);
  }, [active, refreshSources]);

  const refreshForwards = useCallback(async () => {
    try {
      setForwards((await GetForwards()) ?? []);
    } catch (cause) {
      setError(formatBackendError(cause));
    }
  }, []);

  // 隐藏标签不轮询。关掉标签只卸载页面，不在这里停止隧道。
  useEffect(() => {
    if (!active) return;
    void refreshForwards();
    const timer = window.setInterval(() => void refreshForwards(), 1000);
    return () => window.clearInterval(timer);
  }, [active, refreshForwards]);

  useEffect(() => {
    let canceled = false;
    void (async () => {
      try {
        const stored = await GetColumnWidths();
        if (canceled || !stored) return;
        setForwardColumnWidths(stored.forwards ?? []);
      } catch (cause) {
        if (!canceled) setError(formatBackendError(cause));
      }
    })();
    return () => {
      canceled = true;
    };
  }, []);

  const startForward = async (forward: PortForward) => {
    if (busyForward) return;
    setBusyForward(forward.id);
    setError('');
    try {
      await StartForward(forward.id);
      await refreshForwards();
    } catch (cause) {
      setError(formatBackendError(cause));
    } finally {
      setBusyForward('');
    }
  };

  const stopForward = async (forward: PortForward) => {
    if (busyForward) return;
    setBusyForward(forward.id);
    setError('');
    try {
      await StopForward(forward.id);
      await refreshForwards();
    } catch (cause) {
      setError(formatBackendError(cause));
    } finally {
      setBusyForward('');
    }
  };

  const forwardSourceOptions = useMemo(
    () =>
      sources
        .filter((item) => item.kind === 'ssh' && !isLocalSource(item))
        .map((item) => ({ value: item.id, label: item.name })),
    [sources],
  );

  const collator = useMemo(
    () => new Intl.Collator(i18n.language, { numeric: true, sensitivity: 'base' }),
    [i18n.language],
  );

  const sourceNames = useMemo(
    () => new Map(sources.map((item) => [item.id, sourceLabel(item, t('portTool.localMachine'))])),
    [sources, t],
  );

  const sourceName = useCallback(
    (id: string) => sourceNames.get(id) ?? t('portTool.missingSource'),
    [sourceNames, t],
  );

  const forwardSourceIDs = useMemo(
    () =>
      Array.from(
        new Set([
          ...forwards.map((forward) => forward.sourceID),
          ...(sourceFilter === 'all' ? [] : [sourceFilter]),
        ]),
      ).sort((a, b) => collator.compare(sourceNames.get(a) ?? a, sourceNames.get(b) ?? b)),
    [forwards, sourceFilter, sourceNames, collator],
  );

  const forwardField = useCallback(
    (forward: PortForward, key: ForwardSortKey): string | number => {
      switch (key) {
        case 'forwardName':
          return forwardLabel(forward);
        case 'source':
          return sourceNames.get(forward.sourceID) ?? t('portTool.missingSource');
        case 'listen':
          return `${forward.listenHost}:${forward.listenPort}`;
        case 'target':
          return `${forward.targetHost}:${forward.targetPort}`;
        case 'direction':
          return t(`portTool.${forward.direction}Forward`);
        case 'status':
          return t(`portTool.${forward.status}`);
        case 'retries':
          return forward.retries;
      }
    },
    [sourceNames, t],
  );

  const visibleForwardData = useMemo(() => {
    const query = forwardSearch.toLocaleLowerCase(i18n.language);
    const result = forwards.filter(
      (forward) =>
        (directionFilter === 'all' || forward.direction === directionFilter) &&
        (statusFilter === 'all' || forward.status === statusFilter) &&
        (sourceFilter === 'all' || forward.sourceID === sourceFilter) &&
        (!query ||
          [...FORWARD_COLUMNS.map((key) => forwardField(forward, key)), forward.error ?? ''].some(
            (value) => String(value).toLocaleLowerCase(i18n.language).includes(query),
          )),
    );
    if (!forwardSort) return result;
    const { key, direction } = forwardSort;
    result.sort((a, b) => {
      const left = forwardField(a, key);
      const right = forwardField(b, key);
      const compared =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : collator.compare(String(left), String(right));
      return (direction === 'asc' ? compared : -compared) || collator.compare(a.id, b.id);
    });
    return result;
  }, [
    forwards,
    forwardSearch,
    directionFilter,
    statusFilter,
    sourceFilter,
    forwardSort,
    forwardField,
    collator,
    i18n.language,
  ]);

  const columnWidths = useMemo(
    () => resolveColumnWidths(FORWARD_COLUMNS, FORWARD_COLUMN_WIDTHS, forwardColumnWidths),
    [forwardColumnWidths],
  );

  const forwardTableMinWidth =
    FORWARD_HANDLE_COLUMN_WIDTH + columnWidths.reduce((total, width) => total + width, 0);

  const columnWidthsRef = useRef(forwardColumnWidths);
  useEffect(() => {
    columnWidthsRef.current = forwardColumnWidths;
  }, [forwardColumnWidths]);

  const saveColumnWidths = async () => {
    try {
      // 空的 ports 不会清掉占用页按主机保存的列宽。
      await SaveColumnWidths({ ports: {}, forwards: columnWidthsRef.current });
    } catch (cause) {
      setError(formatBackendError(cause));
    }
  };

  // 拖动只改本地宽度，松手或键盘抬起时一次性写回配置，避免每次移动都落库。
  const resizeForwardColumn = (index: number, width: number) => {
    setForwardColumnWidths((current) => {
      const next = resolveColumnWidths(FORWARD_COLUMNS, FORWARD_COLUMN_WIDTHS, current);
      next[index] = clampColumnWidth(width);
      return next;
    });
  };

  const changeForwardSort = (key: ForwardSortKey) =>
    setForwardSort((current) => ({
      key,
      direction: current?.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }));

  const announceForwardMove = (id: string, next: PortForward[]) => {
    const position = next.findIndex((forward) => forward.id === id);
    if (position < 0) return;
    const message = t('portTool.movedForward', {
      name: forwardLabel(next[position]),
      position: position + 1,
      total: next.length,
    });
    setForwardLiveMessage('');
    requestAnimationFrame(() => setForwardLiveMessage(message));
  };

  // 拖动和键盘排序都写回持久化的定义顺序，刷新后顺序保持一致。
  const reorderForward = async (activeID: string, overID: string) => {
    const from = forwards.findIndex((forward) => forward.id === activeID);
    const to = forwards.findIndex((forward) => forward.id === overID);
    if (from < 0 || to < 0 || from === to) return;
    const next = arrayMove(forwards, from, to);
    announceForwardMove(activeID, next);
    try {
      await ReorderForwards(next.map((forward) => forward.id));
      await refreshForwards();
    } catch (cause) {
      setError(formatBackendError(cause));
    }
  };

  const moveForwardBy = (id: string, delta: number) => {
    const index = visibleForwardData.findIndex((forward) => forward.id === id);
    const target = index < 0 ? undefined : visibleForwardData[index + delta];
    if (target) void reorderForward(id, target.id);
  };

  // 已提交搜索或任一筛选离开默认值时显示「找到 N 项」；否则只显示可见条数。
  const forwardQueryActive =
    forwardSearch.trim() !== '' ||
    directionFilter !== 'all' ||
    statusFilter !== 'all' ||
    sourceFilter !== 'all';

  const saveSources = async (next: PortSource[]) => {
    if (savingSources) return;
    setSavingSources(true);
    try {
      await SaveForwardSources(next);
      await refreshSources();
    } finally {
      setSavingSources(false);
    }
  };

  return {
    sources,
    forwards,
    visibleForwardData,
    forwardSourceOptions,
    forwardSourceIDs,
    sourceName,
    forwardSearchDraft,
    setForwardSearchDraft,
    forwardSearch,
    setForwardSearch,
    directionFilter,
    setDirectionFilter,
    statusFilter,
    setStatusFilter,
    sourceFilter,
    setSourceFilter,
    forwardSort,
    setForwardSort,
    changeForwardSort,
    forwardQueryActive,
    forwardLiveMessage,
    columnWidths,
    forwardTableMinWidth,
    resizeForwardColumn,
    saveColumnWidths,
    reorderForward,
    moveForwardBy,
    refreshForwards,
    busyForward,
    startForward,
    stopForward,
    savingSources,
    saveSources,
    error,
    setError,
  };
}
