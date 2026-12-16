import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import type { PendingAction, ToolId } from '../components/shared';
import {
  getComparableDiffSource,
  isDiffCompareSourceAvailable,
  listDiffCompareSources,
  type DiffCompareSide,
  type DiffCompareSource,
  type DiffCompareSourceReporter,
} from '../lib/diff-compare-source';
import type { Page } from './definitions';
import { isToolId, routePath } from './navigation';
import { workspaceTabBaseName } from './WorkspaceTabBar';
import {
  activateTab,
  activeTab,
  closeOtherTabs,
  closeTab,
  closeTabs,
  convertBlankTabToTool,
  cycleTabs,
  openBlankTab,
  openOrFocusSettings,
  openPortForwardTab,
  openToolTab,
  parseTabCloseActivation,
  reorderWorkspaceTabs,
  setTabCustomTitle,
  startupWorkspace,
  toggleTabPin,
  workspaceTabLabel,
  type WorkspaceState,
} from './workspace-tabs';

type UseWorkspaceTabsOptions = {
  getTabCloseActivation: () => string | undefined;
  onTabsClosedRef?: MutableRefObject<(ids: readonly string[]) => void>;
};

/**
 * 管理运行期工作区标签、路由同步、待投递工具动作与标签级临时状态。
 */
export function useWorkspaceTabs({
  getTabCloseActivation,
  onTabsClosedRef,
}: UseWorkspaceTabsOptions) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const routerNavigate = useNavigate();
  const workspaceElRef = useRef<HTMLElement>(null);
  const [workspace, setWorkspace] = useState<WorkspaceState>(startupWorkspace);
  const [renameTabId, setRenameTabId] = useState<string | null>(null);
  // 工作区状态只有 commitWorkspace 一个写入口，ref 在提交时更新，
  // 同一次事件里的后续操作读到的是最新意图而不是上一帧的状态。
  const workspaceStateRef = useRef(workspace);
  const getTabCloseActivationRef = useRef(getTabCloseActivation);
  getTabCloseActivationRef.current = getTabCloseActivation;

  const [tabHostNames, setTabHostNames] = useState<Record<string, string>>({});
  // 同一标签 id 的上报回调必须稳定，否则工具里依赖它的 effect 会跟着父渲染反复触发。
  const tabHostReportersRef = useRef(new Map<string, (hostName: string | null) => void>());
  const reportTabHostName = useCallback((tabId: string, hostName: string | null) => {
    const host = hostName?.trim() ?? '';
    setTabHostNames((current) => {
      if (!host) {
        if (!(tabId in current)) return current;
        const next = { ...current };
        delete next[tabId];
        return next;
      }
      if (current[tabId] === host) return current;
      return { ...current, [tabId]: host };
    });
  }, []);
  const reporterForTab = useCallback(
    (tabId: string) => {
      const cached = tabHostReportersRef.current.get(tabId);
      if (cached) return cached;
      const reporter = (hostName: string | null) => {
        reportTabHostName(tabId, hostName);
      };
      tabHostReportersRef.current.set(tabId, reporter);
      return reporter;
    },
    [reportTabHostName],
  );

  const diffSourcesRef = useRef(new Map<string, DiffCompareSource>());
  const diffSourceReportersRef = useRef(new Map<string, DiffCompareSourceReporter>());
  const [diffSourceVersion, setDiffSourceVersion] = useState(0);
  const diffSourceReporterForTab = useCallback((tabId: string) => {
    const cached = diffSourceReportersRef.current.get(tabId);
    if (cached) return cached;
    const report: DiffCompareSourceReporter = (source) => {
      if (!workspaceStateRef.current.tabs.some((tab) => tab.id === tabId)) return;
      const previous = diffSourcesRef.current.get(tabId);
      diffSourcesRef.current.set(tabId, source);
      const available = isDiffCompareSourceAvailable(source);
      const fileNameChanged =
        source.toolId === 'ssh-files' &&
        previous?.toolId === 'ssh-files' &&
        source.fileName !== previous.fileName;
      // 文本随时可从 ref 读取，只有候选的可用性或文件名变化才刷新界面。
      if (available !== isDiffCompareSourceAvailable(previous) || (available && fileNameChanged)) {
        setDiffSourceVersion((version) => version + 1);
      }
    };
    diffSourceReportersRef.current.set(tabId, report);
    return report;
  }, []);

  // 这次运行里新开的工具标签。启动时的空白标签不算。
  const freshToolTabIdsRef = useRef(new Set<string>());
  const [delivered, setDelivered] = useState<{
    tabId: string;
    action: PendingAction;
  } | null>(null);
  const [sshLocate, setSshLocate] = useState<{
    tabId: string;
    locate: { id: number; sourceID: string; path: string };
  } | null>(null);
  const sshLocateIdRef = useRef(0);

  const forgetClosedTabData = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      for (const id of ids) {
        tabHostReportersRef.current.delete(id);
        diffSourceReportersRef.current.delete(id);
        diffSourcesRef.current.delete(id);
        freshToolTabIdsRef.current.delete(id);
      }
      onTabsClosedRef?.current(ids);
      setTabHostNames((current) => {
        let changed = false;
        const next = { ...current };
        for (const id of ids) {
          if (!(id in next)) continue;
          delete next[id];
          changed = true;
        }
        return changed ? next : current;
      });
    },
    [onTabsClosedRef],
  );

  const commitWorkspace = useCallback((next: WorkspaceState) => {
    workspaceStateRef.current = next;
    setWorkspace(next);
  }, []);

  const closeActivation = () => parseTabCloseActivation(getTabCloseActivationRef.current());

  const openBlankTabSession = useCallback(() => {
    commitWorkspace(openBlankTab(workspaceStateRef.current).state);
  }, [commitWorkspace]);

  // 空白标签里选工具就地变成该工具，不另开标签。端口转发已有标签时只激活那一个。
  const openTool = useCallback(
    (toolId: ToolId) => {
      const state = workspaceStateRef.current;
      if (toolId === 'port-forwards') {
        const opened = openPortForwardTab(state);
        if (opened.created) freshToolTabIdsRef.current.add(opened.tab.id);
        if (opened.state !== state) commitWorkspace(opened.state);
        return opened.tab;
      }
      const current = activeTab(state);
      if (current?.kind === 'blank') {
        freshToolTabIdsRef.current.add(current.id);
        const next = convertBlankTabToTool(state, current.id, toolId);
        commitWorkspace(next);
        return activeTab(next) ?? current;
      }
      const opened = openToolTab(state, toolId);
      freshToolTabIdsRef.current.add(opened.tab.id);
      commitWorkspace(opened.state);
      return opened.tab;
    },
    [commitWorkspace],
  );

  const openSettingsTab = useCallback(() => {
    commitWorkspace(openOrFocusSettings(workspaceStateRef.current));
  }, [commitWorkspace]);

  const focusTab = useCallback(
    (id: string) => {
      commitWorkspace(activateTab(workspaceStateRef.current, id));
    },
    [commitWorkspace],
  );

  const closeWorkspaceTab = useCallback(
    (id: string) => {
      commitWorkspace(closeTab(workspaceStateRef.current, id, closeActivation()));
      forgetClosedTabData([id]);
      setDelivered((current) => (current?.tabId === id ? null : current));
      setRenameTabId((current) => (current === id ? null : current));
    },
    [commitWorkspace, forgetClosedTabData],
  );

  const closeOtherWorkspaceTabs = useCallback(
    (id: string) => {
      const closing = new Set(
        workspaceStateRef.current.tabs
          .filter((tab) => tab.id !== id && !tab.pinned)
          .map((tab) => tab.id),
      );
      commitWorkspace(closeOtherTabs(workspaceStateRef.current, id, closeActivation()));
      forgetClosedTabData([...closing]);
      setDelivered((current) => (current && closing.has(current.tabId) ? null : current));
      setRenameTabId((current) => (current && closing.has(current) ? null : current));
    },
    [commitWorkspace, forgetClosedTabData],
  );

  const toggleWorkspaceTabPin = useCallback(
    (id: string) => {
      commitWorkspace(toggleTabPin(workspaceStateRef.current, id));
    },
    [commitWorkspace],
  );

  const reorderWorkspaceTab = useCallback(
    (activeId: string, overId: string) => {
      commitWorkspace(reorderWorkspaceTabs(workspaceStateRef.current, activeId, overId));
    },
    [commitWorkspace],
  );

  const requestRenameWorkspaceTab = useCallback((id: string) => {
    const tab = workspaceStateRef.current.tabs.find((item) => item.id === id);
    if (tab?.kind !== 'tool') return;
    setRenameTabId(id);
  }, []);

  const submitRenameWorkspaceTab = useCallback(
    (title: string | null) => {
      const id = renameTabId;
      if (!id) return;
      commitWorkspace(setTabCustomTitle(workspaceStateRef.current, id, title));
      setRenameTabId(null);
    },
    [commitWorkspace, renameTabId],
  );

  const closeCurrentTab = useCallback(() => {
    const id = workspaceStateRef.current.activeId;
    if (id) closeWorkspaceTab(id);
  }, [closeWorkspaceTab]);

  const closeToolTabs = useCallback(
    (toolId: string) => {
      const ids = workspaceStateRef.current.tabs
        .filter((tab) => tab.toolId === toolId)
        .map((tab) => tab.id);
      commitWorkspace(closeTabs(workspaceStateRef.current, ids, closeActivation()));
      forgetClosedTabData(ids);
      setDelivered((current) => (current && ids.includes(current.tabId) ? null : current));
      setRenameTabId((current) => (current && ids.includes(current) ? null : current));
    },
    [commitWorkspace, forgetClosedTabData],
  );

  const cycleWorkspaceTabs = useCallback(
    (delta: 1 | -1) => {
      commitWorkspace(cycleTabs(workspaceStateRef.current, delta));
    },
    [commitWorkspace],
  );

  const deliver = useCallback((tabId: string, action: PendingAction) => {
    setDelivered({ tabId, action });
  }, []);

  const clearDelivered = useCallback(() => setDelivered(null), []);
  const pendingFor = (tabId: string) => (delivered?.tabId === tabId ? delivered.action : null);

  const locateSshUploadTarget = useCallback(
    (sourceID: string, path: string) => {
      const tab = openTool('ssh-files');
      setSshLocate({
        tabId: tab.id,
        locate: { id: ++sshLocateIdRef.current, sourceID, path },
      });
    },
    [openTool],
  );

  const fillActiveDiffFromTab = useCallback(
    (
      sourceId: string,
      target: DiffCompareSide,
      diffTabId = workspaceStateRef.current.activeId,
    ) => {
      const state = workspaceStateRef.current;
      const diff = activeTab(state);
      if (diff?.kind !== 'tool' || diff.toolId !== 'diff' || diff.id !== diffTabId) return false;
      const tab = state.tabs.find(({ id }) => id === sourceId);
      if (!tab) return false;
      const source = getComparableDiffSource(tab, diffSourcesRef.current.get(sourceId));
      if (!source) return false;
      deliver(diff.id, { tool: 'diff', action: 'fill', input: source.text, target });
      return true;
    },
    [deliver],
  );

  const currentTab = activeTab(workspace);
  const diffCompareActive = currentTab?.kind === 'tool' && currentTab.toolId === 'diff';
  const diffCandidates = useMemo(() => {
    if (!diffCompareActive) return [];
    return listDiffCompareSources(workspace.tabs, diffSourcesRef.current).map(({ tab, fileName }) => {
      const baseName = workspaceTabBaseName(tab, (key) => t(key), tabHostNames[tab.id]);
      const name = workspaceTabLabel(tab, baseName);
      return { id: tab.id, label: fileName ? `${name} — ${fileName}` : name };
    });
  }, [diffCompareActive, diffSourceVersion, i18n.language, t, tabHostNames, workspace.tabs]);
  const diffSourceIds = useMemo(() => new Set(diffCandidates.map(({ id }) => id)), [diffCandidates]);

  const currentToolId = currentTab?.toolId;
  const routePage: Page | null = !currentTab
    ? null
    : currentTab.kind === 'settings'
      ? 'settings'
      : currentToolId && isToolId(currentToolId)
        ? currentToolId
        : null;
  const workspacePath = routePath(routePage);

  useEffect(() => {
    if (location.pathname !== workspacePath) routerNavigate(workspacePath, { replace: true });
  }, [location.pathname, routerNavigate, workspacePath]);

  useLayoutEffect(() => workspaceElRef.current?.scrollTo(0, 0), [workspace.activeId]);

  const toolTabCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tab of workspace.tabs) {
      if (tab.kind !== 'tool' || !tab.toolId) continue;
      counts[tab.toolId] = (counts[tab.toolId] ?? 0) + 1;
    }
    return counts;
  }, [workspace.tabs]);

  const renamingTab = renameTabId
    ? workspace.tabs.find((tab) => tab.id === renameTabId && tab.kind === 'tool')
    : undefined;
  const renamingBaseName = renamingTab
    ? workspaceTabBaseName(renamingTab, (key) => t(key), tabHostNames[renamingTab.id])
    : '';

  return {
    workspaceElRef,
    workspace,
    workspaceStateRef,
    currentTab,
    routePage,
    tabHostNames,
    reporterForTab,
    diffSourceReporterForTab,
    diffCandidates,
    diffSourceIds,
    fillActiveDiffFromTab,
    freshToolTabIdsRef,
    sshLocate,
    locateSshUploadTarget,
    toolTabCounts,
    renameTabId,
    setRenameTabId,
    renamingTab,
    renamingBaseName,
    openBlankTabSession,
    openTool,
    openSettingsTab,
    focusTab,
    closeWorkspaceTab,
    closeOtherWorkspaceTabs,
    toggleWorkspaceTabPin,
    reorderWorkspaceTab,
    requestRenameWorkspaceTab,
    submitRenameWorkspaceTab,
    closeCurrentTab,
    closeToolTabs,
    cycleWorkspaceTabs,
    deliver,
    clearDelivered,
    pendingFor,
  };
}
