import { Events } from '@wailsio/runtime';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LogFilterHistory } from '../../bindings/tinkerkit/configservice';
import type {
  LogMonitor,
  ServiceInventory,
  ServiceTarget,
} from '../../bindings/tinkerkit/models';
import type {
  DockerContainer,
  ServiceLogLine,
  ServiceResourceRef,
} from '../../bindings/tinkerkit/internal/servicemanager/models';
import {
  ClearLogBuffer,
  GetLogMonitors,
  GetServiceInventory,
  GetServiceTargets,
  QueryLogBuffer,
  RemoveLogMonitor,
  SaveServiceTargets,
  StartLogMonitors,
} from '../../bindings/tinkerkit/servicemanagerservice';
import { useWorkspaceTabTitle } from '../app/workspace-tab-title';
import { formatBackendError } from '../lib/backend-error';
import { createLastSourceMemory } from '../lib/last-source';
import { mergeServiceInventory } from '../lib/service-inventory';
import {
  composeGroupContainers,
  isLogLimitFailure,
  monitorResourceKey,
  PICKED_SELECTION,
  pickedMemberKey,
  resourceKey,
  resourceRefsFor,
  statusKey,
  targetTabHostName,
  VISIBLE_LOG_LIMIT,
  type LogEvent,
  type PickedMember,
  type Runtime,
  type Selection,
} from './service-manager/model';
import { PickedResourceList } from './service-manager/PickedResourceList';
import { ResourceList } from './service-manager/ResourceList';
import { ResourcePanel } from './service-manager/ResourcePanel';
import {
  ServiceActionDialogs,
  type PendingUnpick,
  type PickDialogState,
} from './service-manager/ServiceActionDialogs';
import { ServiceTargetDialog } from './service-manager/ServiceTargetDialog';
import { ServiceToolbar } from './service-manager/ServiceToolbar';
import { useServiceActions } from './service-manager/useServiceActions';
import { Reveal, ToolLayout, ToolLayoutContent, useFocusOnActivate } from './shared';
import { useSSHProfiles } from './SSHProfileManagerDialog';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable';
import { toast } from './ui/toast';

// 本次运行内最近一次选中的目标：新建的容器与服务标签沿用同一个目标，含「本机」。
// 只活在内存里，不写 localStorage，也不跨重启恢复。多选「已挑选」成员不纳入记忆。
const serviceTargetMemory = createLastSourceMemory();

export default function ServiceManagerTool({
  active,
  highlightLevels,
  setHighlightLevels,
  collapseLines,
  setCollapseLines,
  taskNotificationMode,
}: {
  active: boolean;
  highlightLevels: boolean;
  setHighlightLevels: (value: boolean) => void;
  collapseLines: number;
  setCollapseLines: (value: number) => void;
  taskNotificationMode?: string;
}) {
  const { t } = useTranslation();
  const targetLabelId = useId();
  const statusLabelId = useId();
  const { profiles, reload } = useSSHProfiles();
  const [targets, setTargets] = useState<ServiceTarget[]>([]);
  const [targetID, setTargetID] = useState('local');
  const targetIDRef = useRef(targetID);
  targetIDRef.current = targetID;
  const targetInitialized = useRef(false);
  const [inventory, setInventory] = useState<ServiceInventory | null>(null);
  const [detailRefreshVersion, setDetailRefreshVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadCanceled, setLoadCanceled] = useState(false);
  const [statusFilter, setStatusFilter] = useState<Set<string>>(new Set());
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  // 每个服务管理标签各有自己的搜索框，聚焦时只认本实例的 ref。
  useFocusOnActivate(active, () => {
    const el = searchRef.current;
    if (!el) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return true;
    el.focus();
    return true;
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [monitors, setMonitors] = useState<LogMonitor[]>([]);
  const [pickedMembers, setPickedMembers] = useState<PickedMember[]>([]);
  const [view, setView] = useState<'resource' | 'picked'>('resource');
  const [detailTab, setDetailTab] = useState('info');
  const [panelOrientation, setPanelOrientation] = useState<'horizontal' | 'vertical'>(() =>
    window.matchMedia('(max-width: 800px)').matches ? 'vertical' : 'horizontal',
  );
  const [pickedInventories, setPickedInventories] = useState<Record<string, ServiceInventory>>({});
  const [pickedErrors, setPickedErrors] = useState<Record<string, string>>({});
  const [pendingUnpick, setPendingUnpick] = useState<PendingUnpick | null>(null);
  const [unpicking, setUnpicking] = useState(false);
  const [logDraft, setLogDraft] = useState('');
  const [logQuery, setLogQuery] = useState('');
  const [filterHistory, setFilterHistory] = useState<string[]>([]);
  const historyQueue = useRef(Promise.resolve());
  const updateFilterHistory = (action: string, query = '') => {
    historyQueue.current = historyQueue.current.then(async () => {
      try {
        setFilterHistory((await LogFilterHistory(action, query)) ?? []);
      } catch (error) {
        toast.add({
          title: t('serviceManagerTool.historyFailed'),
          description: formatBackendError(error),
          type: 'error',
        });
      }
    });
    return historyQueue.current;
  };
  useEffect(() => {
    void updateFilterHistory('list');
  }, []);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [lines, setLines] = useState<ServiceLogLine[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [highlightPattern, setHighlightPattern] = useState('');
  const [highlightPatterns, setHighlightPatterns] = useState<Record<string, string | undefined>>(
    {},
  );
  const [manageOpen, setManageOpen] = useState(false);
  const [savingTargets, setSavingTargets] = useState(false);
  const [pickDialog, setPickDialog] = useState<PickDialogState | null>(null);
  const [pickSelection, setPickSelection] = useState<Set<string>>(new Set());
  const monitorLoadVersion = useRef(0);
  const inventoryRequests = useRef(new Map<string, ReturnType<typeof GetServiceInventory>>());
  const inventoryLoadVersion = useRef(0);
  const requestInventory = (id: string) => {
    const existing = inventoryRequests.current.get(id);
    if (existing) return existing;
    const request = GetServiceInventory(id);
    inventoryRequests.current.set(id, request);
    const cleanup = () => {
      if (inventoryRequests.current.get(id) === request) inventoryRequests.current.delete(id);
    };
    void request.then(cleanup, cleanup);
    return request;
  };
  // 与 SSH 文件管理一致：取消正在连接的清单请求，恢复由用户手动刷新触发。
  const cancelInventory = (id: string) => {
    const request = inventoryRequests.current.get(id);
    if (!request) return;
    inventoryRequests.current.delete(id);
    void request.cancel();
  };

  useEffect(() => {
    const requests = inventoryRequests.current;
    return () => {
      for (const request of requests.values()) {
        void request.cancel();
      }
      requests.clear();
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 800px)');
    const update = () => setPanelOrientation(media.matches ? 'vertical' : 'horizontal');
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  // 浏览位置与监控会话独立；首次加载先看本工具上次查看的目标（仍在列表里才行），
  // 否则默认选中列表中的第一个目标；之后保留当前目标，目标被移除时回退到第一个可用的目标。
  const syncTargets = (next: ServiceTarget[]) => {
    setTargets(next);
    const current = targetIDRef.current;
    if (targetInitialized.current && next.some((item) => item.id === current)) return;
    const fallback = next[0]?.id ?? 'local';
    const nextTarget = targetInitialized.current
      ? fallback
      : serviceTargetMemory.resolve(
          next.map((item) => item.id),
          fallback,
        );
    targetInitialized.current = true;
    if (nextTarget === current) return;
    cancelInventory(current);
    inventoryLoadVersion.current++;
    setSelection(null);
    setInventory(null);
    setTargetID(nextTarget);
  };

  const load = async (nextTarget = targetID, refreshDetails = false) => {
    const version = ++inventoryLoadVersion.current;
    setLoadCanceled(false);
    setLoading(true);
    try {
      const next = await requestInventory(nextTarget);
      if (targetIDRef.current !== nextTarget || version !== inventoryLoadVersion.current) return;
      setInventory((current) => mergeServiceInventory(current, next));
      if (refreshDetails) setDetailRefreshVersion((value) => value + 1);
    } catch (error) {
      if (targetIDRef.current !== nextTarget || version !== inventoryLoadVersion.current) return;
      toast.add({
        title: t('serviceManagerTool.refreshFailed'),
        description: formatBackendError(error),
        type: 'error',
      });
    } finally {
      if (targetIDRef.current === nextTarget && version === inventoryLoadVersion.current)
        setLoading(false);
    }
  };
  const cancelLoad = () => {
    if (!inventoryRequests.current.has(targetID)) return;
    cancelInventory(targetID);
    inventoryLoadVersion.current++;
    setLoading(false);
    setLoadCanceled(true);
  };
  const loadMonitors = async () => {
    const version = ++monitorLoadVersion.current;
    const items = (await GetLogMonitors('')) ?? [];
    if (version === monitorLoadVersion.current) setMonitors(items);
  };

  const {
    busy,
    pendingAction,
    setPendingAction,
    updateDialog,
    setUpdateDialog,
    act,
    performAction,
    confirmPendingAction,
    cancelAction,
  } = useServiceActions({
    targetID,
    view,
    taskNotificationMode,
    loadInventory: load,
    onPickedInventoryUpdated: (target, updated) => {
      setPickedInventories((current) => ({ ...current, [target]: updated }));
      setDetailRefreshVersion((value) => value + 1);
    },
    t,
  });

  const selectedTargetID =
    view === 'picked' && selection?.kind !== 'picked'
      ? (selection?.targetID ?? targetID)
      : targetID;
  const selectedInventory =
    selectedTargetID === targetID ? inventory : pickedInventories[selectedTargetID];
  const currentTargetMonitors = useMemo(
    () => monitors.filter((item) => item.targetID === selectedTargetID),
    [monitors, selectedTargetID],
  );
  const monitoredByResource = useMemo(
    () => new Map(monitors.map((item) => [`${item.targetID}|${monitorResourceKey(item)}`, item])),
    [monitors],
  );
  const pickedMemberKeys = useMemo(
    () => new Set(pickedMembers.map(pickedMemberKey)),
    [pickedMembers],
  );
  const pickedTargetIDs = useMemo(
    () => [...new Set(pickedMembers.map((member) => member.targetID))],
    [pickedMembers],
  );
  // 仅已挑选成员的日志监控；自动采集但未被挑选的资源不在其中。
  const memberMonitors = useMemo(
    () =>
      monitors.filter((item) =>
        pickedMemberKeys.has(`${item.targetID}|${resourceKey(item.resource)}`),
      ),
    [monitors, pickedMemberKeys],
  );
  // Compose 组选中时聚合其所有容器的监控；单资源沿用资源键匹配。
  const selectedMonitors = useMemo(() => {
    if (!selection) return [] as LogMonitor[];
    if (view === 'picked' && selection.kind === 'picked') return memberMonitors;
    if (view === 'picked' && selection.kind === 'host')
      return memberMonitors.filter((item) => item.targetID === selection.targetID);
    if (selection.kind === 'group') {
      const group = selectedInventory?.dockerGroups?.find(
        (item) => item.id === selection.resource.id,
      );
      const ids = new Set((group?.containers ?? []).map((item) => item.id));
      return currentTargetMonitors.filter(
        (item) => item.resource.runtime === 'docker' && ids.has(item.resource.id),
      );
    }
    const found = monitoredByResource.get(
      `${selection.targetID}|${resourceKey(selection.resource)}`,
    );
    return found ? [found] : [];
  }, [
    view,
    selection,
    monitors,
    selectedInventory,
    currentTargetMonitors,
    monitoredByResource,
    memberMonitors,
  ]);
  const activeMonitorIDs = useMemo(
    () => selectedMonitors.map((item) => item.id),
    [selectedMonitors],
  );
  const activeMonitorKey = activeMonitorIDs.join(',');
  // 选中 Compose 组时，信息页展示组内容器列表。
  const selectedGroupContainers = useMemo(() => {
    if (!selection || selection.kind !== 'group') return [] as DockerContainer[];
    const group = selectedInventory?.dockerGroups?.find(
      (item) => item.id === selection.resource.id,
    );
    return group?.containers ?? [];
  }, [selection, selectedInventory]);

  useEffect(() => {
    void GetServiceTargets()
      .then((items) => syncTargets(items ?? []))
      .catch(() => setTargets([]));
  }, [profiles]);
  useEffect(() => {
    setInventory(null);
    setLoadCanceled(false);
    void load(targetID);
    void loadMonitors();
  }, [targetID]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (!loadCanceled && !inventoryRequests.current.has(targetID)) void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [active, targetID, loadCanceled]);
  useEffect(() => {
    if (view !== 'picked') return;
    const hostIDs = pickedTargetIDs;
    if (!hostIDs.length) return;
    let cancelled = false;
    let running = false;
    const refresh = async () => {
      if (running) return;
      running = true;
      const results = await Promise.allSettled(hostIDs.map((id) => requestInventory(id)));
      running = false;
      if (cancelled) return;
      setPickedInventories((current) => {
        const next = { ...current };
        results.forEach((result, index) => {
          if (result.status === 'fulfilled')
            next[hostIDs[index]] = mergeServiceInventory(current[hostIDs[index]], result.value);
        });
        return next;
      });
      setPickedErrors((current) => {
        const next = { ...current };
        results.forEach((result, index) => {
          if (result.status === 'rejected')
            next[hostIDs[index]] = formatBackendError(result.reason);
          else delete next[hostIDs[index]];
        });
        return next;
      });
    };
    void refresh();
    if (!active)
      return () => {
        cancelled = true;
      };
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [view, active, pickedTargetIDs.join('|')]);
  useEffect(() => {
    let cancelled = false;
    let running = false;
    let dirty = false;
    let failed = false;
    let request: ReturnType<typeof QueryLogBuffer> | undefined;
    setLines([]);
    setTruncated(false);
    setHighlightPattern('');
    setHighlightPatterns({});
    const run = async () => {
      if (failed) return;
      dirty = true;
      if (running) return;
      running = true;
      try {
        while (dirty && !cancelled) {
          dirty = false;
          if (!activeMonitorIDs.length) {
            setLines([]);
            setTruncated(false);
            break;
          }
          request = QueryLogBuffer({
            monitorIDs: activeMonitorIDs,
            filter: { query: logQuery, regex, wholeWord, caseSensitive, streams: [] },
            limit: VISIBLE_LOG_LIMIT,
          });
          const snapshot = await request;
          if (!cancelled) {
            setLines(snapshot.lines ?? []);
            setTruncated(snapshot.truncated);
            setHighlightPattern(snapshot.highlightPattern);
            setHighlightPatterns(snapshot.highlightPatterns ?? {});
          }
        }
      } catch (error) {
        failed = true;
        if (!cancelled)
          toast.add({
            title: t('serviceManagerTool.filterFailed'),
            description: formatBackendError(error),
            type: 'error',
          });
      } finally {
        running = false;
      }
    };
    const off = Events.On('service-manager:logs', (event) => {
      const data = event.data as LogEvent;
      if (data?.lines?.some((line) => activeMonitorIDs.includes(line.monitorID))) void run();
    });
    const offState = Events.On('service-manager:log-state', () => {
      void loadMonitors();
      void run();
    });
    void run();
    return () => {
      cancelled = true;
      request?.cancel();
      off();
      offState();
    };
  }, [activeMonitorKey, logQuery, regex, caseSensitive, wholeWord]);

  const toolbarTarget = targets.find((target) => target.id === targetID);
  // 只跟工具栏当前目标，不用多选监控里的 selection。
  useWorkspaceTabTitle(targetTabHostName(toolbarTarget, profiles));

  const selectTarget = (next: string | null) => {
    if (!next || next === targetID) return;
    targetInitialized.current = true;
    serviceTargetMemory.remember(next);
    cancelInventory(targetID);
    inventoryLoadVersion.current++;
    setSelection(null);
    setInventory(null);
    // 搜索与日志过滤只属于当前目标，切换目标后回到未过滤状态。
    setSearchDraft('');
    setSearch('');
    setLogDraft('');
    setLogQuery('');
    setTargetID(next);
  };
  const openPicked = () => {
    setView('picked');
    setSelection(PICKED_SELECTION);
  };
  const showResources = () => {
    setView('resource');
    if (
      selection?.kind === 'picked' ||
      selection?.kind === 'host' ||
      selection?.targetID !== targetID
    ) {
      setSelection(null);
    }
  };
  const startMonitors = async (
    target: string,
    resources: ServiceResourceRef[],
    notify = true,
  ): Promise<LogMonitor[]> => {
    if (!resources.length) {
      if (notify) toast.add({ title: t('serviceManagerTool.monitorFailed'), type: 'error' });
      return [];
    }
    try {
      const created = (await StartLogMonitors({ targetID: target, resources })) ?? [];
      const failed = created.filter((item) => item.state === 'failed');
      if (notify && failed.length)
        toast.add({
          title: t('serviceManagerTool.monitorFailed'),
          description: failed.map((item) => formatBackendError(item.error)).join('\n'),
          type: 'error',
        });
      ++monitorLoadVersion.current;
      setMonitors((current) => {
        const all = new Map(current.map((item) => [item.id, item]));
        created.filter((item) => item.state !== 'failed').forEach((item) => all.set(item.id, item));
        return [...all.values()];
      });
      return created;
    } catch (error) {
      if (notify)
        toast.add({
          title: t('serviceManagerTool.monitorFailed'),
          description: formatBackendError(error),
          type: 'error',
        });
      return [];
    }
  };
  const togglePickContainer = (id: string, checked: boolean) =>
    setPickSelection((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  // 挑选只更新成员集合；日志监控由成员同步 effect 启动，已存在的直接复用。
  const addPickedMembers = (members: PickedMember[]) => {
    setPickedMembers((current) => {
      const all = new Map(current.map((member) => [pickedMemberKey(member), member]));
      members.forEach((member) => all.set(pickedMemberKey(member), member));
      return [...all.values()];
    });
  };
  const confirmPickSelection = () => {
    const dialog = pickDialog;
    if (!dialog) return;
    const refs = dialog.containers
      .filter((item) => pickSelection.has(item.id))
      .map(
        (item) =>
          ({
            runtime: 'docker',
            id: item.id,
            name: item.name,
            group: dialog.resource.name,
          }) as ServiceResourceRef,
      );
    setPickDialog(null);
    addPickedMembers(refs.map((resource) => ({ targetID: dialog.targetID, resource })));
  };
  // 自动启动所选资源/Compose 组的日志监控并保留在后台；达到并发上限时淘汰最久未查看的一路后重试。
  const autoMonitorsRef = useRef(new Map<string, number>());
  const autoSequenceRef = useRef(0);
  // 达到并发上限时，淘汰最久未查看、且不属于已挑选成员的自动采集监控，为新的监控让位。
  const evictAutoMonitor = async (exclude: Set<string>) => {
    const tracked = autoMonitorsRef.current;
    const oldest = [...tracked.keys()].find((id) => {
      const item = monitors.find((candidate) => candidate.id === id);
      if (!item) return false;
      const key = `${item.targetID}|${resourceKey(item.resource)}`;
      return (
        !exclude.has(key) &&
        !pickedMemberKeys.has(key) &&
        (item.state === 'monitoring' || item.state === 'stopping')
      );
    });
    if (!oldest) return false;
    tracked.delete(oldest);
    await RemoveLogMonitor(oldest).catch(() => undefined);
    return true;
  };
  const ensureSelectionMonitors = async (sel: Selection) => {
    const sourceInventory = sel.targetID === targetID ? inventory : pickedInventories[sel.targetID];
    const resources = resourceRefsFor(sel.resource, sourceInventory);
    if (!resources.length) return;
    const sequence = ++autoSequenceRef.current;
    const tracked = autoMonitorsRef.current;
    const monitorOf = (resource: ServiceResourceRef) =>
      monitoredByResource.get(`${sel.targetID}|${resourceKey(resource)}`);
    resources.forEach((resource) => {
      const existing = monitorOf(resource);
      // 浏览过的资源记为自动采集，可在达到并发上限时淘汰；已挑选成员另行保护。
      if (!existing) return;
      tracked.delete(existing.id);
      tracked.set(existing.id, sequence);
    });
    const missing = resources.filter((resource) => monitorOf(resource)?.state !== 'monitoring');
    if (!missing.length) return;
    let created = await startMonitors(sel.targetID, missing, false);
    if (created.some(isLogLimitFailure)) {
      const currentKeys = new Set(
        resources.map((resource) => `${sel.targetID}|${resourceKey(resource)}`),
      );
      if (await evictAutoMonitor(currentKeys))
        created = await startMonitors(sel.targetID, missing, false);
    }
    created
      .filter((item) => item.state !== 'failed')
      .forEach((item) => {
        tracked.delete(item.id);
        tracked.set(item.id, sequence);
      });
    const failed = created.filter((item) => item.state === 'failed');
    if (failed.length)
      toast.add({
        title: t('serviceManagerTool.monitorFailed'),
        description: failed.map((item) => formatBackendError(item.error)).join('\n'),
        type: 'error',
      });
  };
  // 浏览资源时自动开始采集日志，无需手动启动；选择变化即触发一次，不随监控列表刷新重复触发。
  useEffect(() => {
    if (!active || view !== 'resource' || !selection) return;
    if (selection.kind === 'picked' || selection.kind === 'host') return;
    void ensureSelectionMonitors(selection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, view, selection]);
  // 已挑选成员始终保留日志监控；与浏览自动采集复用同一路监控。
  useEffect(() => {
    if (!active) return;
    const byTarget = new Map<string, ServiceResourceRef[]>();
    pickedMembers.forEach((member) => {
      const list = byTarget.get(member.targetID) ?? [];
      list.push(member.resource);
      byTarget.set(member.targetID, list);
    });
    void (async () => {
      for (const [target, resources] of byTarget) {
        const memberKeys = new Set(
          resources.map((resource) => `${target}|${resourceKey(resource)}`),
        );
        let created = await startMonitors(target, resources, false);
        if (created.some(isLogLimitFailure) && (await evictAutoMonitor(memberKeys)))
          created = await startMonitors(target, resources, false);
        const failed = created.filter((item) => item.state === 'failed');
        if (failed.length)
          toast.add({
            title: t('serviceManagerTool.monitorFailed'),
            description: failed.map((item) => formatBackendError(item.error)).join('\n'),
            type: 'error',
          });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, pickedMembers]);
  const clear = async () => {
    await Promise.all(activeMonitorIDs.map((id) => ClearLogBuffer(id).catch(() => undefined)));
    setLines([]);
    setTruncated(false);
    await loadMonitors();
  };
  const changePick = (target: string, resource: ServiceResourceRef) => {
    const sourceInventory = target === targetID ? inventory : pickedInventories[target];
    const refs = resourceRefsFor(resource, sourceInventory);
    const keys = new Set(refs.map((ref) => `${target}|${resourceKey(ref)}`));
    const existing = pickedMembers.filter((member) => keys.has(pickedMemberKey(member)));
    if (existing.length) {
      setPendingUnpick({
        members: existing,
        name: resource.name || resource.id,
        all: false,
      });
      return;
    }
    // Compose 组多容器时先让用户选择要挑选的容器，默认全选。
    if (resource.runtime === 'docker-compose' && refs.length > 1) {
      setPickSelection(new Set(refs.map((ref) => ref.id)));
      setPickDialog({
        resource,
        targetID: target,
        containers: composeGroupContainers(resource, sourceInventory),
      });
      return;
    }
    addPickedMembers(refs.map((ref) => ({ targetID: target, resource: ref })));
  };
  const confirmUnpick = async () => {
    if (!pendingUnpick || unpicking) return;
    setUnpicking(true);
    const removed = pendingUnpick.members;
    const removedKeys = new Set(removed.map(pickedMemberKey));
    try {
      // 仅停止不再被自动采集复用的日志监控；浏览中的监控保留。
      const results = await Promise.allSettled(
        removed.map(async (member) => {
          const monitor = monitoredByResource.get(
            `${member.targetID}|${resourceKey(member.resource)}`,
          );
          if (!monitor || autoMonitorsRef.current.has(monitor.id)) return;
          await RemoveLogMonitor(monitor.id);
        }),
      );
      ++monitorLoadVersion.current;
      setPickedMembers((current) =>
        current.filter((member) => !removedKeys.has(pickedMemberKey(member))),
      );
      const failed = results.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected')
        toast.add({
          title: t('serviceManagerTool.unpickFailed'),
          description: formatBackendError(failed.reason),
          type: 'error',
        });
      if (view === 'picked') {
        if (pickedMembers.every((member) => removedKeys.has(pickedMemberKey(member))))
          showResources();
        else if (
          selection?.kind !== 'picked' &&
          selectedMonitors.length > 0 &&
          selectedMonitors.every((monitor) =>
            removedKeys.has(`${monitor.targetID}|${resourceKey(monitor.resource)}`),
          )
        ) {
          setSelection(PICKED_SELECTION);
        }
      }
      setPendingUnpick(null);
    } finally {
      setUnpicking(false);
    }
  };
  const selectedTargetMissing =
    toolbarTarget?.kind === 'ssh' &&
    !profiles.some((profile) => profile.id === toolbarTarget.sshProfileID);
  const openManage = () => {
    void reload().catch(() => undefined);
    setManageOpen(true);
  };
  const toggleStatus = (runtime: Runtime, status: string, checked: boolean) => {
    const key = statusKey(runtime, status);
    setStatusFilter((current) => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };
  const clearStatusFilter = () => setStatusFilter(new Set());
  const refreshActiveView = () => {
    void (
      view === 'picked'
        ? Promise.allSettled(
            pickedTargetIDs.map(async (id) => {
              try {
                const next = await GetServiceInventory(id);
                setPickedInventories((current) => ({ ...current, [id]: next }));
                setPickedErrors((current) => {
                  const nextErrors = { ...current };
                  delete nextErrors[id];
                  return nextErrors;
                });
              } catch (error) {
                setPickedErrors((current) => ({
                  ...current,
                  [id]: formatBackendError(error),
                }));
              }
            }),
          )
        : load(targetID, true)
    ).then(() => {
      if (view === 'picked') setDetailRefreshVersion((value) => value + 1);
    });
  };

  return (
    <Reveal active={active} fill>
      <ToolLayout>
        <ServiceToolbar
          targetLabelId={targetLabelId}
          statusLabelId={statusLabelId}
          targets={targets}
          targetID={targetID}
          onSelectTarget={selectTarget}
          onOpenManage={openManage}
          selectedTargetMissing={selectedTargetMissing}
          view={view}
          statusFilter={statusFilter}
          onToggleStatus={toggleStatus}
          onClearStatusFilter={clearStatusFilter}
          searchDraft={searchDraft}
          onSearchDraftChange={setSearchDraft}
          onSearchSubmit={(value) => setSearch(value.toLowerCase())}
          searchRef={searchRef}
          pickedCount={pickedMembers.length}
          onShowResources={showResources}
          onOpenPicked={openPicked}
          loading={loading}
          onCancelLoad={cancelLoad}
          onRefresh={refreshActiveView}
          busy={busy}
          onCancelAction={cancelAction}
          t={t}
        />
        <ToolLayoutContent className="relative min-h-0 border-t">
          <ResizablePanelGroup orientation={panelOrientation} className="min-h-0 min-w-0">
            <ResizablePanel
              id="resources"
              defaultSize={panelOrientation === 'horizontal' ? '38%' : '42%'}
              minSize={panelOrientation === 'horizontal' ? 230 : '20%'}
              collapsible
              collapsedSize={0}
              className="min-h-0 min-w-0"
            >
              {view === 'picked' ? (
                <PickedResourceList
                  pickedMembers={pickedMembers}
                  pickedTargetIDs={pickedTargetIDs}
                  pickedMemberKeys={pickedMemberKeys}
                  pickedInventories={pickedInventories}
                  pickedErrors={pickedErrors}
                  targets={targets}
                  statusFilter={statusFilter}
                  search={search}
                  selection={selection}
                  onSelect={(next) => setSelection(next)}
                  onAction={act}
                  onPickChange={changePick}
                  onUnpickAll={() => {
                    setPendingUnpick({
                      members: [...pickedMembers],
                      name: '',
                      all: true,
                    });
                  }}
                  busy={busy}
                  t={t}
                />
              ) : (
                <ResourceList
                  targetID={targetID}
                  inventory={inventory}
                  statuses={statusFilter}
                  search={search}
                  selection={selection}
                  onSelect={(next) => {
                    setSelection(next);
                  }}
                  pickedKeys={pickedMemberKeys}
                  onAction={act}
                  onPickChange={changePick}
                  busy={busy}
                  loadingCanceled={loadCanceled}
                  onRetryLoading={() => void load(targetID)}
                  onCancelLoading={cancelLoad}
                  t={t}
                />
              )}
            </ResizablePanel>
            <ResizableHandle withHandle aria-label={t('serviceManagerTool.resizeMainPanels')} />
            <ResizablePanel
              id="details"
              minSize={panelOrientation === 'horizontal' ? 300 : '30%'}
              className="min-h-0 min-w-0"
            >
              <section className="h-full min-h-0 overflow-hidden">
                {selection &&
                (view === 'resource' ||
                  selection.kind === 'picked' ||
                  selectedMonitors.length > 0) ? (
                  <ResourcePanel
                    selection={selection}
                    targetID={selectedTargetID}
                    metricsActive={active}
                    groupContainers={selectedGroupContainers}
                    refreshToken={detailRefreshVersion}
                    tab={detailTab}
                    onTabChange={setDetailTab}
                    monitorIDs={activeMonitorIDs}
                    lines={lines}
                    truncated={truncated}
                    logDraft={logDraft}
                    setLogDraft={setLogDraft}
                    applyFilter={(value = logDraft) => {
                      setLogDraft(value);
                      setLogQuery(value);
                      if (value.trim()) void updateFilterHistory('add', value);
                    }}
                    filterHistory={filterHistory}
                    deleteFilterHistory={(value) => void updateFilterHistory('delete', value)}
                    clearFilterHistory={() => void updateFilterHistory('clear')}
                    highlightPattern={highlightPattern}
                    highlightPatterns={highlightPatterns}
                    regex={regex}
                    wholeWord={wholeWord}
                    setWholeWord={setWholeWord}
                    highlightLevels={highlightLevels}
                    setHighlightLevels={setHighlightLevels}
                    collapseLines={collapseLines}
                    setCollapseLines={setCollapseLines}
                    setRegex={setRegex}
                    caseSensitive={caseSensitive}
                    setCaseSensitive={setCaseSensitive}
                    onClear={clear}
                    monitors={selectedMonitors}
                    targets={targets}
                    onSelectResource={(item) => {
                      setSelection({
                        targetID: item.targetID,
                        resource: item.resource,
                        kind:
                          item.resource.runtime === 'docker'
                            ? 'container'
                            : item.resource.runtime === 'pm2'
                              ? 'pm2'
                              : 'systemd',
                      });
                    }}
                    t={t}
                  />
                ) : (
                  <div className="grid h-full place-items-center text-sm text-muted-foreground">
                    {t('serviceManagerTool.selectHint')}
                  </div>
                )}
              </section>
            </ResizablePanel>
          </ResizablePanelGroup>
        </ToolLayoutContent>
      </ToolLayout>
      <ServiceTargetDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        targets={targets}
        activeTargetID={targetID}
        profiles={profiles}
        saving={savingTargets}
        onSave={async (nextTargets) => {
          setSavingTargets(true);
          try {
            await SaveServiceTargets(nextTargets);
            syncTargets((await GetServiceTargets()) ?? []);
          } finally {
            setSavingTargets(false);
          }
        }}
        t={t}
      />
      <ServiceActionDialogs
        pendingAction={pendingAction}
        onClosePendingAction={() => setPendingAction(null)}
        onConfirmPendingAction={() => void confirmPendingAction()}
        busy={busy}
        pendingUnpick={pendingUnpick}
        onClosePendingUnpick={() => setPendingUnpick(null)}
        onConfirmUnpick={() => void confirmUnpick()}
        unpicking={unpicking}
        updateDialog={updateDialog}
        onCloseUpdateDialog={() => setUpdateDialog(null)}
        onPerformUpdate={(target, resource, action) => void performAction(target, resource, action)}
        pickDialog={pickDialog}
        onClosePickDialog={() => setPickDialog(null)}
        pickSelection={pickSelection}
        onTogglePickContainer={togglePickContainer}
        onConfirmPickSelection={confirmPickSelection}
        t={t}
      />
    </Reveal>
  );
}
