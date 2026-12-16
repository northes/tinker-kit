import { Clipboard, Events } from '@wailsio/runtime';
import type { SetStateAction } from 'react';
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import {
  Get as GetConfig,
  ResolveSSHHostKeyPrompt,
  Save as SaveConfig,
  SaveImageSources,
} from '../bindings/tinkerkit/configservice';
import { Log as LogFrontend } from '../bindings/tinkerkit/logservice';
import type { Config as Settings } from '../bindings/tinkerkit/models';
import { CheckForUpdates, SetAutoCheckEnabled } from '../bindings/tinkerkit/updateservice';
import { detectBase64, detectJwt } from './app/clipboard';
import { CommandPalette } from './app/CommandPalette';
import {
  parseSSHHostKeyPrompt,
  RenameWorkspaceTabDialog,
  SSHHostKeyDialog,
  type SSHHostKeyPrompt,
} from './app/ShellDialogs';
import { WorkspaceTabBody } from './app/WorkspaceTabBody';
import { defaultSettings } from './app/default-settings';
import { applyWindowOpacity, bootSettings, hostOS } from './app/window-appearance';
import { ApplyWindowEffect } from '../bindings/tinkerkit/windowappearanceservice';
import {
  paletteItems,
  tools,
  type IndexedItem,
  type Page,
  type PaletteContext,
  type Romanize,
} from './app/definitions';
import { isToolId, paletteToolId, resolveSidebarTools, routePath } from './app/navigation';
import { buildIndex } from './app/palette-search';
import {
  applyWorkspaceTabBaseWidth,
  normalizeWorkspaceTabWidth,
  noteWorkspaceTabWidthInputs,
} from './app/useWorkspaceTabFitWidth';
import { WorkspaceContentBoundaryProvider } from './app/workspace-content-boundary';
import { workspaceTabBaseName, WorkspaceTabBar } from './app/WorkspaceTabBar';
import { ToolSlot } from './app/tool-slot';
import { WorkspaceTabTitleContext } from './app/workspace-tab-title';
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
  parseTabCloseButton,
  reorderWorkspaceTabs,
  setTabCustomTitle,
  startupWorkspace,
  tabOrdinalLabel,
  toggleTabPin,
  visiblePaletteCommands,
  workspaceTabLabel,
  type WorkspaceState,
} from './app/workspace-tabs';
import {
  parseJsonLoose,
  ToolFreshFocusContext,
  type PendingAction,
  type ToolId,
} from './components/shared';
import { TaskCenter } from './components/TaskCenter';
import { toast, Toaster } from './components/ui/toast';
import UpdatePill from './components/UpdatePill';
import { SUPPORTED_LANGUAGES } from './i18n';
import { formatBackendError } from './lib/backend-error';
import {
  getComparableDiffSource,
  isDiffCompareSourceAvailable,
  listDiffCompareSources,
  type DiffCompareSide,
  type DiffCompareSource,
  type DiffCompareSourceReporter,
} from './lib/diff-compare-source';
import { EDITOR_FONT_SIZES } from './settings-options';
import { resolveTheme, THEME_MODE_OPTIONS } from './theme';
import { parseTimeInput } from './utils/time';
import { parseSupportedUrl } from './utils/url';
import {
  isDiffTrayFillMode,
  resolveTrayDiffFillTarget,
  type DiffTrayFillSide,
} from './lib/tray-diff-fill';

type SaveWaiter = {
  target: Settings;
  resolve: () => void;
  reject: (reason?: unknown) => void;
};

type ImageSourceSaveRequest = {
  patch: Pick<Settings, 'dockerCLIPath' | 'imageSources'>;
  resolve: () => void;
  reject: (reason?: unknown) => void;
};

function normalizedImageSource(source: NonNullable<Settings['imageSources']>[number]) {
  const value = source as unknown as Record<string, unknown>;
  const kind = String(value.kind ?? '').trim();
  const registry = kind === 'registry';
  const ssh = kind === 'ssh';
  let registryURL = registry
    ? String(value.registryURL ?? '')
        .trim()
        .replace(/\/+$/, '')
    : '';
  try {
    const parsed = new URL(registryURL);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      parsed.hostname = parsed.hostname.toLowerCase();
      parsed.pathname = parsed.pathname.replace(/\/+$/, '');
      registryURL = parsed.toString().replace(/\/$/, '');
    }
  } catch {
    // 保留服务端可接受的非标准地址，由服务端负责最终校验。
  }
  // 与服务端规范化保持一致：空传输模式等价于 tls，非自定义 CA 模式清空 CA 字段。
  const registryTransport = registry
    ? String(value.registryTransport ?? '').trim() || 'tls'
    : '';
  const customCA = registryTransport === 'tlsCustomCA';
  return {
    id: String(value.id ?? ''),
    name: String(value.name ?? '').trim(),
    kind,
    sshProfileID: ssh ? String(value.sshProfileID ?? '').trim() : '',
    registryURL,
    registryUsername: registry ? String(value.registryUsername ?? '').trim() : '',
    registryPassword: registry ? String(value.registryPassword ?? '') : '',
    registryTransport,
    registryCAPath: customCA ? String(value.registryCAPath ?? '').trim() : '',
    registryCAPEM: customCA ? String(value.registryCAPEM ?? '').trim() : '',
  };
}

function logFrontend(message: string) {
  void LogFrontend(message).catch((error) => {
    console.error('[frontend] logservice failed', error);
  });
}

function toolSlotClass(active: boolean) {
  return active
    ? 'tool-slot workspace-tool-slot-active relative isolate z-10 h-full min-h-0 overflow-hidden'
    : 'tool-slot is-hidden absolute inset-0 isolate z-0 h-full min-h-0 overflow-hidden pointer-events-none';
}

function AppShell() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const routerNavigate = useNavigate();
  const workspaceElRef = useRef<HTMLElement>(null);
  const [workspace, setWorkspace] = useState<WorkspaceState>(startupWorkspace);
  const [renameTabId, setRenameTabId] = useState<string | null>(null);
  // 工作区状态只有 commitWorkspace 一个写入口，ref 在提交时更新，
  // 同一次事件里的后续操作读到的是最新意图而不是上一帧的状态。
  const workspaceStateRef = useRef(workspace);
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
  const forgetClosedTabData = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    for (const id of ids) {
      tabHostReportersRef.current.delete(id);
      diffSourceReportersRef.current.delete(id);
      diffSourcesRef.current.delete(id);
      trayDiffAlternateRef.current.delete(id);
      freshToolTabIdsRef.current.delete(id);
    }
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
  }, []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [romanize, setRomanize] = useState<Romanize>(() => (text) => text);
  const [delivered, setDelivered] = useState<{
    tabId: string;
    action: PendingAction;
  } | null>(null);
  const [settingsCommandRequest, setSettingsCommandRequest] = useState<{
    id: number;
    action: 'quit';
  } | null>(null);
  const settingsCommandId = useRef(0);
  const [jsonSchemaOpen, setJsonSchemaOpen] = useState(false);
  const [jsonPipelineOpen, setJsonPipelineOpen] = useState(false);
  const [settings, setSettings] = useState<Settings>(bootSettings ?? defaultSettings);
  const [sshHostKeyPrompt, setSSHHostKeyPrompt] = useState<SSHHostKeyPrompt | null>(null);
  const sshHostKeyPromptResponseRef = useRef<string | null>(null);
  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const nextDiffTarget = useRef<'before' | 'after'>('before');
  const trayDiffAlternateRef = useRef(new Map<string, DiffTrayFillSide>());
  const settingsReady = useRef(bootSettings !== null);
  const skipNextPersistRef = useRef(false);
  const saveInFlight = useRef(false);
  const saveQueued = useRef(false);
  const saveWaiters = useRef<SaveWaiter[]>([]);
  const imageSourceSaveRequests = useRef<ImageSourceSaveRequest[]>([]);
  const persistLatestRef = useRef<() => Promise<void>>(async () => {});
  const startPersistLatest = () => {
    void persistLatestRef.current().catch((error) => {
      console.error('[settings] persist failed', error);
    });
  };
  const lastFocusedRef = useRef<Element | null>(null);
  // 执行命令关掉面板时不要把焦点还给打开前的元素；Esc 等其它关闭仍恢复。
  const suppressPaletteFocusRestoreRef = useRef(false);
  // 这次运行里新开的工具标签。启动时的空白标签不算。
  const freshToolTabIdsRef = useRef(new Set<string>());
  const themeTransitionRef = useRef<{
    transition: ViewTransition;
    restore: () => void;
  } | null>(null);
  useEffect(
    () => () => {
      const active = themeTransitionRef.current;
      themeTransitionRef.current = null;
      active?.transition.skipTransition();
      active?.restore();
    },
    [],
  );
  const theme = resolveTheme(
    settings.themeMode,
    settings.lightTheme,
    settings.darkTheme,
    systemDark,
  );
  const setSettingsWithThemeTransition = useCallback(
    (update: SetStateAction<Settings>) => {
      const current = settingsRef.current;
      const next = typeof update === 'function' ? update(current) : update;
      const nextTheme = resolveTheme(next.themeMode, next.lightTheme, next.darkTheme, systemDark);
      const currentTheme = resolveTheme(
        current.themeMode,
        current.lightTheme,
        current.darkTheme,
        systemDark,
      );
      const active = themeTransitionRef.current;
      themeTransitionRef.current = null;
      active?.transition.skipTransition();
      active?.restore();
      if (nextTheme === currentTheme) {
        setSettings(next);
        return;
      }
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const viewTransitionDocument = document as Document & {
        startViewTransition?: (updateCallback: () => void) => ViewTransition;
      };
      if (!viewTransitionDocument.startViewTransition || reducedMotion) {
        setSettings(next);
        return;
      }
      const root = document.documentElement;
      const previousName = root.style.viewTransitionName;
      const restore = () => {
        root.style.viewTransitionName = previousName;
      };
      // 只捕获旧页面；新页面保持真实渲染和点击能力。
      root.style.viewTransitionName = 'root';
      const transition = viewTransitionDocument.startViewTransition(() => {
        if (themeTransitionRef.current?.transition !== transition) return;
        root.style.viewTransitionName = 'none';
        flushSync(() => setSettings(next));
      });
      themeTransitionRef.current = { transition, restore };
      const finish = () => {
        if (themeTransitionRef.current?.transition !== transition) return;
        themeTransitionRef.current = null;
        restore();
      };
      void transition.finished.then(finish, (error: unknown) => {
        finish();
        console.error('[theme] transition update failed', error);
      });
    },
    [systemDark],
  );
  const commitWorkspace = useCallback((next: WorkspaceState) => {
    workspaceStateRef.current = next;
    setWorkspace(next);
  }, []);
  const closeActivation = () => parseTabCloseActivation(settingsRef.current.tabCloseActivation);
  const openBlankTabSession = () => {
    commitWorkspace(openBlankTab(workspaceStateRef.current).state);
  };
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
  const focusTab = (id: string) => {
    commitWorkspace(activateTab(workspaceStateRef.current, id));
  };
  const closeWorkspaceTab = (id: string) => {
    commitWorkspace(closeTab(workspaceStateRef.current, id, closeActivation()));
    forgetClosedTabData([id]);
    setDelivered((current) => (current?.tabId === id ? null : current));
    setRenameTabId((current) => (current === id ? null : current));
  };
  const closeOtherWorkspaceTabs = (id: string) => {
    const closing = new Set(
      workspaceStateRef.current.tabs
        .filter((tab) => tab.id !== id && !tab.pinned)
        .map((tab) => tab.id),
    );
    commitWorkspace(closeOtherTabs(workspaceStateRef.current, id, closeActivation()));
    forgetClosedTabData([...closing]);
    setDelivered((current) => (current && closing.has(current.tabId) ? null : current));
    setRenameTabId((current) => (current && closing.has(current) ? null : current));
  };
  const toggleWorkspaceTabPin = (id: string) => {
    commitWorkspace(toggleTabPin(workspaceStateRef.current, id));
  };
  const reorderWorkspaceTab = (activeId: string, overId: string) => {
    commitWorkspace(reorderWorkspaceTabs(workspaceStateRef.current, activeId, overId));
  };
  const requestRenameWorkspaceTab = (id: string) => {
    const tab = workspaceStateRef.current.tabs.find((item) => item.id === id);
    if (tab?.kind !== 'tool') return;
    setRenameTabId(id);
  };
  const submitRenameWorkspaceTab = (title: string | null) => {
    const id = renameTabId;
    if (!id) return;
    commitWorkspace(setTabCustomTitle(workspaceStateRef.current, id, title));
    setRenameTabId(null);
  };
  const closeCurrentTab = () => {
    const id = workspaceStateRef.current.activeId;
    if (id) closeWorkspaceTab(id);
  };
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
  const respondSSHHostKeyPrompt = (accepted: boolean) => {
    const prompt = sshHostKeyPrompt;
    if (!prompt || sshHostKeyPromptResponseRef.current === prompt.id) return;
    sshHostKeyPromptResponseRef.current = prompt.id;
    setSSHHostKeyPrompt(null);
    void ResolveSSHHostKeyPrompt(prompt.id, accepted)
      .catch((error) => {
        logFrontend(`[ssh] host key prompt response failed: ${String(error)}`);
        toast.add({
          title: t('sshHostKeyDialog.responseFailed'),
          description: formatBackendError(error),
          type: 'error',
        });
      })
      .finally(() => {
        if (sshHostKeyPromptResponseRef.current === prompt.id) {
          sshHostKeyPromptResponseRef.current = null;
        }
      });
  };
  const [sshLocate, setSshLocate] = useState<{
    tabId: string;
    locate: { id: number; sourceID: string; path: string };
  } | null>(null);
  const sshLocateIdRef = useRef(0);
  const locateSshUploadTarget = (sourceID: string, path: string) => {
    const tab = openTool('ssh-files');
    setSshLocate({
      tabId: tab.id,
      locate: { id: ++sshLocateIdRef.current, sourceID, path },
    });
  };
  useEffect(() => {
    const off = Events.On('ssh:host-key', (event) => {
      const prompt = parseSSHHostKeyPrompt(event.data);
      if (!prompt) return;
      setSSHHostKeyPrompt((current) => current ?? prompt);
    });
    return () => off();
  }, []);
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
  useLayoutEffect(() => {
    const root = document.documentElement;
    const dark = theme.endsWith('-dark');
    root.classList.toggle('dark', dark);
    root.dataset.theme = theme;
    root.style.colorScheme = dark ? 'dark' : 'light';
    root.style.setProperty('--code-editor-font-size', `${settings.codeEditorFontSize || 16}px`);
    root.dataset.showTabIcons = settings.showTabIcons ? 'true' : 'false';
    // 固定宽度写在这里。自适应由标签栏测量后写入，且子效果更早，不能在这里把测量结果盖掉。
    if (settings.tabWidthMode !== 'auto') {
      applyWorkspaceTabBaseWidth(normalizeWorkspaceTabWidth(settings.tabWidth));
    }
    noteWorkspaceTabWidthInputs(
      `${settings.tabWidthMode}\0${settings.tabWidth}\0${settings.showTabIcons ? 1 : 0}`,
    );
    applyWindowOpacity(settings.windowOpacity);
    const blurOn = hostOS === 'darwin' && settings.windowBlur !== false;
    if (hostOS === 'darwin') {
      void ApplyWindowEffect(dark, blurOn, settings.windowOpacity).catch((error: unknown) => {
        console.error(error);
      });
    }
  }, [
    theme,
    settings.codeEditorFontSize,
    settings.showTabIcons,
    settings.tabWidth,
    settings.tabWidthMode,
    settings.windowOpacity,
    settings.windowBlur,
  ]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    if (settings.language && i18n.language !== settings.language)
      i18n.changeLanguage(settings.language);
  }, [i18n, settings.language]);
  const blankPickerActive = currentTab?.kind === 'blank';
  useEffect(() => {
    if ((!paletteOpen && !blankPickerActive) || romanize('中') !== '中') return;
    void import('pinyin-pro').then(({ pinyin }) =>
      setRomanize(
        () => (text) =>
          pinyin(text, { toneType: 'none', type: 'array' })
            .join('')
            .replace(/\s+/g, '')
            .toLowerCase(),
      ),
    );
  }, [blankPickerActive, paletteOpen, romanize]);
  useEffect(() => {
    const off = Events.On('navigate', (event) => {
      logFrontend(`[event] navigate data=${String(event.data)}`);
      if (event.data === 'settings') openSettingsTab();
      else if (isToolId(String(event.data))) openTool(String(event.data) as ToolId);
    });
    return () => off();
  }, []);
  useEffect(() => {
    const onSchema = (event: Event) => setJsonSchemaOpen((event as CustomEvent<boolean>).detail);
    window.addEventListener('tinkerkit:json-schema', onSchema);
    return () => window.removeEventListener('tinkerkit:json-schema', onSchema);
  }, []);
  useEffect(() => {
    const onPipeline = (event: Event) =>
      setJsonPipelineOpen((event as CustomEvent<boolean>).detail);
    window.addEventListener('tinkerkit:json-pipeline', onPipeline);
    return () => window.removeEventListener('tinkerkit:json-pipeline', onPipeline);
  }, []);
  useEffect(() => {
    const off = Events.On('tray:analyze', (event) => {
      if (typeof event.data === 'string') analyzeClipboard(event.data);
    });
    return () => off();
  }, []);
  useLayoutEffect(() => workspaceElRef.current?.scrollTo(0, 0), [workspace.activeId]);
  useEffect(() => {
    if (settingsReady.current) return;
    GetConfig()
      .then((c) => {
        settingsReady.current = true;
        skipNextPersistRef.current = true;
        setSettings(c);
      })
      .catch(() => {
        settingsReady.current = true;
      });
  }, []);
  persistLatestRef.current = async () => {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    try {
      while (saveQueued.current || imageSourceSaveRequests.current.length > 0) {
        const sourceRequest = imageSourceSaveRequests.current.shift();
        if (sourceRequest) {
          const candidate = { ...settingsRef.current, ...sourceRequest.patch };
          try {
            await SaveImageSources(candidate.dockerCLIPath ?? '', candidate.imageSources ?? []);
            const canonical = await GetConfig();
            const candidateSources = (candidate.imageSources ?? []).map(normalizedImageSource);
            const canonicalSources = (canonical.imageSources ?? []).map(normalizedImageSource);
            if (JSON.stringify(canonicalSources) !== JSON.stringify(candidateSources))
              throw new Error(t('toast.settingsCanonicalMismatch'));
            const committed = {
              ...settingsRef.current,
              dockerCLIPath: canonical.dockerCLIPath,
              imageSources: canonical.imageSources,
            };
            settingsRef.current = committed;
            setSettingsWithThemeTransition(committed);
            sourceRequest.resolve();
          } catch (error) {
            sourceRequest.reject(error);
          }
          continue;
        }
        saveQueued.current = false;
        const cfg = settingsRef.current;
        try {
          await SaveConfig(cfg);
          const completed = saveWaiters.current.filter((waiter) => waiter.target === cfg);
          saveWaiters.current = saveWaiters.current.filter((waiter) => waiter.target !== cfg);
          completed.forEach((waiter) => waiter.resolve());
          if (settingsRef.current !== cfg) {
            saveQueued.current = true;
            continue;
          }
          void SetAutoCheckEnabled(cfg.autoCheckUpdates);
        } catch (error) {
          toast.add({ title: t('toast.settingsFailed'), type: 'error' });
          const failed = saveWaiters.current.filter((waiter) => waiter.target === cfg);
          saveWaiters.current = saveWaiters.current.filter((waiter) => waiter.target !== cfg);
          failed.forEach((waiter) => waiter.reject(error));
          if (settingsRef.current !== cfg) saveQueued.current = true;
        }
      }
    } finally {
      saveInFlight.current = false;
      if (saveQueued.current) startPersistLatest();
      else {
        // 仅由对应配置对象的 SaveConfig 结果结算 waiter。
        const orphaned = saveWaiters.current;
        saveWaiters.current = [];
        orphaned.forEach((waiter) =>
          waiter.reject(new Error('Settings save snapshot was superseded')),
        );
      }
    }
  };
  const flushSettingsSave = useCallback((target: Settings = settingsRef.current) => {
    if (!settingsReady.current) return Promise.resolve();
    saveQueued.current = true;
    const pending = new Promise<void>((resolve, reject) => {
      saveWaiters.current.push({ target, resolve, reject });
    });
    startPersistLatest();
    return pending;
  }, []);
  const saveImageManagerSettings = useCallback(
    (patch: Pick<Settings, 'dockerCLIPath' | 'imageSources'>) => {
      const transaction = new Promise<void>((resolve, reject) => {
        imageSourceSaveRequests.current.push({ patch, resolve, reject });
      });
      saveQueued.current = true;
      startPersistLatest();
      return transaction;
    },
    [],
  );
  useEffect(() => {
    if (!settingsReady.current) return;
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    saveQueued.current = true;
    startPersistLatest();
  }, [settings]);
  const resolvedSidebarTools = useMemo(
    () => resolveSidebarTools(settings.sidebarTools),
    [settings.sidebarTools],
  );
  const enabledToolIds = useMemo(
    () =>
      resolvedSidebarTools
        .filter((item) => item.enabled && isToolId(item.id))
        .map((item) => item.id as ToolId),
    [resolvedSidebarTools],
  );
  const enabledToolSet = useMemo(() => new Set(enabledToolIds), [enabledToolIds]);
  const toolTabCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tab of workspace.tabs) {
      if (tab.kind !== 'tool' || !tab.toolId) continue;
      counts[tab.toolId] = (counts[tab.toolId] ?? 0) + 1;
    }
    return counts;
  }, [workspace.tabs]);
  const enabledTools = useMemo(
    () =>
      enabledToolIds
        .map((id) => tools.find((tool) => tool.id === id))
        .filter((tool): tool is (typeof tools)[number] => tool !== undefined),
    [enabledToolIds],
  );
  const indexed = useMemo(() => {
    const contexts = new Set<PaletteContext>();
    if (jsonSchemaOpen && currentTab?.toolId === 'json') contexts.add('json.schema');
    if (jsonPipelineOpen && currentTab?.toolId === 'json') contexts.add('json.pipeline');
    const scope = !currentTab
      ? ({ kind: 'empty' } as const)
      : currentTab.kind === 'settings'
        ? ({ kind: 'settings' } as const)
        : currentTab.kind === 'blank'
          ? ({ kind: 'blank' } as const)
          : ({ kind: 'tool', toolId: currentTab.toolId ?? '' } as const);
    const items = visiblePaletteCommands(paletteItems, scope, enabledToolIds, contexts);
    return buildIndex(
      items.map((item) => ({
        ...item,
        label: t(
          item.labelKey,
          item.settingsAction === 'toggle-display-mode'
            ? {
                current: t(
                  THEME_MODE_OPTIONS.find(({ id }) => id === settings.themeMode)?.labelKey ??
                    'settings.themeModeSystem',
                ),
              }
            : item.settingsAction === 'toggle-language'
              ? {
                  current: t(
                    SUPPORTED_LANGUAGES.find(({ code }) => code === settings.language)?.labelKey ??
                      'settings.languages.zh-CN',
                  ),
                }
              : item.settingsAction === 'toggle-font-size'
                ? { current: `${settings.codeEditorFontSize || 16}px` }
                : undefined,
        ),
        group: t(item.groupKey),
        subgroup: item.subgroupKey ? t(item.subgroupKey) : '',
      })),
      romanize,
    );
  }, [
    t,
    jsonSchemaOpen,
    jsonPipelineOpen,
    currentTab,
    romanize,
    enabledToolIds,
    settings.themeMode,
    settings.language,
    settings.codeEditorFontSize,
  ]);
  const closePalette = useCallback(() => {
    const suppressFocusRestore = suppressPaletteFocusRestoreRef.current;
    suppressPaletteFocusRestoreRef.current = false;
    setPaletteOpen(false);
    if (suppressFocusRestore) return;
    requestAnimationFrame(() => {
      const el = lastFocusedRef.current;
      if (el instanceof HTMLElement) el.focus();
    });
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!paletteOpen) {
          lastFocusedRef.current = document.activeElement;
          // 上次执行命令若没走到 closePalette，别把抑制留到这次 Esc。
          suppressPaletteFocusRestoreRef.current = false;
        }
        setPaletteOpen((open) => !open);
        return;
      }
      if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 't') {
        event.preventDefault();
        if (!event.repeat) openBlankTabSession();
        return;
      }
      if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'w') {
        event.preventDefault();
        if (!event.repeat) closeCurrentTab();
        return;
      }
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab') {
        event.preventDefault();
        if (!event.repeat)
          commitWorkspace(cycleTabs(workspaceStateRef.current, event.shiftKey ? -1 : 1));
        return;
      }
      // 带 Shift 的方括号在 macOS 上 key 是 { / }，所以要同时看 code。
      const previousTabKey = event.code === 'BracketLeft' || event.key === '[' || event.key === '{';
      const nextTabKey = event.code === 'BracketRight' || event.key === ']' || event.key === '}';
      if (command && !event.altKey && event.shiftKey && (previousTabKey || nextTabKey)) {
        event.preventDefault();
        if (!event.repeat)
          commitWorkspace(cycleTabs(workspaceStateRef.current, previousTabKey ? -1 : 1));
        return;
      }
      if (event.key === 'Escape' && paletteOpen) closePalette();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, closePalette]);
  const checkForUpdates = useCallback(() => {
    void (async () => {
      window.dispatchEvent(new CustomEvent('tinkerkit:update-check', { detail: 'checking' }));
      try {
        const available = await CheckForUpdates();
        if (!available) toast.add({ title: t('settings.upToDate'), type: 'success' });
        window.dispatchEvent(
          new CustomEvent('tinkerkit:update-check', {
            detail: available ? 'available' : 'finished',
          }),
        );
      } catch (error) {
        toast.add({
          title: t('settings.updateFailed'),
          description: formatBackendError(error) || t('settings.updateFailedDesc'),
          type: 'error',
        });
        window.dispatchEvent(new CustomEvent('tinkerkit:update-check', { detail: 'finished' }));
      }
    })();
  }, [t]);
  useEffect(() => {
    const off = Events.On('check-updates', checkForUpdates);
    return () => off();
  }, [checkForUpdates]);
  const deliver = (tabId: string, action: PendingAction) => {
    setDelivered({ tabId, action });
  };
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
    [],
  );
  const run = (item: IndexedItem) => {
    const toolId = paletteToolId(item);
    if (toolId && !enabledToolSet.has(toolId)) return;
    if (!item.toggle) {
      // 只有这次命令会打开新界面（新标签、设置、工具页）才抑制焦点恢复，
      // 否则关闭面板的 rAF 会抢走新界面即将设置的焦点。
      suppressPaletteFocusRestoreRef.current =
        item.workspaceAction === 'new-tab' ||
        item.settingsAction === 'quit' ||
        item.page === 'settings' ||
        (!!item.page && isToolId(item.page));
      setPaletteOpen(false);
    }
    if (item.workspaceAction === 'new-tab') {
      setDelivered(null);
      openBlankTabSession();
      return;
    }
    if (item.settingsAction) {
      switch (item.settingsAction) {
        case 'quit':
          settingsCommandId.current += 1;
          setSettingsCommandRequest({ id: settingsCommandId.current, action: item.settingsAction });
          openSettingsTab();
          return;
        case 'check-updates':
          checkForUpdates();
          return;
        case 'toggle-display-mode':
          setSettingsWithThemeTransition((current) => {
            const modes = THEME_MODE_OPTIONS.map(({ id }) => id);
            const currentIndex = modes.indexOf(current.themeMode as (typeof modes)[number]);
            return {
              ...current,
              themeMode: modes[(currentIndex + 1 + modes.length) % modes.length],
            };
          });
          return;
        case 'toggle-language':
          setSettings((current) => {
            const currentIndex = SUPPORTED_LANGUAGES.findIndex(
              ({ code }) => code === current.language,
            );
            const next = SUPPORTED_LANGUAGES[(currentIndex + 1) % SUPPORTED_LANGUAGES.length];
            return { ...current, language: next.code };
          });
          return;
        case 'toggle-font-size':
          setSettings((current) => {
            const currentIndex = EDITOR_FONT_SIZES.indexOf(
              (current.codeEditorFontSize || 16) as (typeof EDITOR_FONT_SIZES)[number],
            );
            return {
              ...current,
              codeEditorFontSize: EDITOR_FONT_SIZES[(currentIndex + 1) % EDITOR_FONT_SIZES.length],
            };
          });
          return;
      }
    }
    if (item.page === 'settings') {
      setDelivered(null);
      openSettingsTab();
      return;
    }
    if (item.page && isToolId(item.page)) {
      setDelivered(null);
      openTool(item.page);
      return;
    }
    if (!item.tool) return;
    const tab = activeTab(workspaceStateRef.current);
    if (!tab || tab.toolId !== item.tool) return;
    const tool = item.tool;
    const action = item.action ?? 'open';
    const needsInput = !!item.needsInput;
    const apply = async () => {
      let input = '';
      if (needsInput) {
        input = (await Clipboard.Text().catch(() => '')) || '';
        if (!input.trim()) {
          toast.add({
            title: t('toast.clipboardEmpty'),
            description: t('toast.clipboardEmptyDesc'),
            type: 'warning',
          });
          return;
        }
      }
      if (tool === 'diff' && action === 'fill' && item.target === 'alternate') {
        const side = nextDiffTarget.current;
        nextDiffTarget.current = side === 'before' ? 'after' : 'before';
        deliver(tab.id, { tool, action, input, target: side });
        return;
      }
      deliver(tab.id, {
        tool,
        action,
        input,
        mode: item.mode,
        target: item.target === 'alternate' ? undefined : item.target,
        pane: item.pane,
      });
    };
    void apply();
  };
  const analyzeClipboard = (text: string) => {
    const currentSettings = settingsRef.current;
    if (!currentSettings.trayMatchEnabled) return;
    const s = text.trim();
    if (!s) return;
    const diffFillMode = currentSettings.diffClipboardTargetMode;
    const focused = activeTab(workspaceStateRef.current);
    if (
      isDiffTrayFillMode(diffFillMode) &&
      focused?.kind === 'tool' &&
      focused.toolId === 'diff'
    ) {
      const { target, nextByTabId } = resolveTrayDiffFillTarget(
        diffFillMode,
        focused.id,
        trayDiffAlternateRef.current,
      );
      if (diffFillMode === 'alternate') {
        trayDiffAlternateRef.current = nextByTabId;
      }
      deliver(focused.id, { tool: 'diff', action: 'fill', input: text, target });
      toast.add({
        title: t('toast.trayAutoFilledDiffSide', {
          side: t(`diffTool.toastSide.${target}`),
        }),
        type: 'success',
      });
      return;
    }
    const enabledSidebarTools = new Set(
      resolveSidebarTools(currentSettings.sidebarTools)
        .filter((item) => item.enabled)
        .map((item) => item.id),
    );
    const trayTools = new Set(
      (
        currentSettings.trayMatchTools ?? ['json', 'time-convert', 'text', 'base64', 'diff', 'jwt', 'url']
      ).filter((id) => enabledSidebarTools.has(id)),
    );
    let tool: ToolId | null = null;
    let mode: string | undefined;
    const parsedTime = parseTimeInput(s);
    if (parsedTime && trayTools.has('time-convert')) tool = 'time-convert';
    else if (trayTools.has('url') && parseSupportedUrl(s)) tool = 'url';
    else if (trayTools.has('jwt') && detectJwt(s)) tool = 'jwt';
    else {
      mode = detectBase64(s) ?? undefined;
      if (mode && trayTools.has('base64')) tool = 'base64';
      else
        try {
          parseJsonLoose(s);
          if (trayTools.has('json')) tool = 'json';
        } catch {}
      if (!tool && trayTools.has('text')) tool = 'text';
    }
    if (!tool || !enabledSidebarTools.has(tool)) return;
    const tab = openTool(tool);
    deliver(tab.id, { tool, action: 'open', input: text, mode });
    toast.add({
      title: t('toast.trayAutoFilled', { tool: t(`tools.${tool}.name`) }),
      type: 'success',
    });
  };
  const clearDelivered = useCallback(() => setDelivered(null), []);
  const pendingFor = (tabId: string) => (delivered?.tabId === tabId ? delivered.action : null);
  const onJsonAutoFormatChange = useCallback(
    (jsonAutoFormatOnFill: boolean) =>
      setSettings((current) => ({ ...current, jsonAutoFormatOnFill })),
    [],
  );
  const onTimeSaveResults = useCallback(
    (timeResultOrder: string[], hiddenTimeResults: string[]) =>
      setSettings((current) => ({ ...current, timeResultOrder, hiddenTimeResults })),
    [],
  );
  const onTimeWeekStartChange = useCallback(
    (timeWeekStart: 'monday' | 'sunday') =>
      setSettings((current) => ({ ...current, timeWeekStart })),
    [],
  );
  const onNtpServersChange = useCallback(
    (ntpServers: string[]) => setSettings((current) => ({ ...current, ntpServers })),
    [],
  );
  const onTextAlwaysShowSearchChange = useCallback(
    (textAlwaysShowSearch: boolean) =>
      setSettings((current) => ({ ...current, textAlwaysShowSearch })),
    [],
  );
  const onTextGeneratorSourcesChange = useCallback(
    (textGeneratorSources: Settings['textGeneratorSources']) =>
      setSettings((current) => ({ ...current, textGeneratorSources })),
    [],
  );
  const onServiceLogHighlightChange = useCallback(
    (serviceLogHighlightLevels: boolean) =>
      setSettings((current) => ({ ...current, serviceLogHighlightLevels })),
    [],
  );
  const onServiceLogCollapseLinesChange = useCallback(
    (serviceLogCollapseLines: number) =>
      setSettings((current) => ({ ...current, serviceLogCollapseLines })),
    [],
  );
  const onSettingsCommandRequestHandled = useCallback(
    (id: number) => setSettingsCommandRequest((current) => (current?.id === id ? null : current)),
    [],
  );
  const onSettingsConfigReplaced = useCallback(
    (config: Settings) => {
      setSettingsWithThemeTransition(config);
      void i18n.changeLanguage(config.language || 'zh-CN');
      void SetAutoCheckEnabled(config.autoCheckUpdates);
    },
    [i18n, setSettingsWithThemeTransition],
  );
  const emptyDiffCandidates = useMemo<{ id: string; label: string }[]>(() => [], []);
  const emptyTimeList = useMemo<string[]>(() => [], []);
  const emptyTextGenSources = useMemo<NonNullable<Settings['textGeneratorSources']>>(() => [], []);
  const tabBar = (
    <WorkspaceTabBar
      tabs={workspace.tabs}
      tabHostNames={tabHostNames}
      activeId={workspace.activeId}
      showIcons={settings.showTabIcons === true}
      fitToContent={settings.tabWidthMode === 'auto'}
      closeButton={parseTabCloseButton(settings.tabCloseButton)}
      diffSourceIds={diffSourceIds}
      onCompareContent={fillActiveDiffFromTab}
      onActivate={focusTab}
      onClose={closeWorkspaceTab}
      onCloseOthers={closeOtherWorkspaceTabs}
      onTogglePin={toggleWorkspaceTabPin}
      onReorder={reorderWorkspaceTab}
      onRename={requestRenameWorkspaceTab}
      onNewTab={openBlankTabSession}
    />
  );
  const renamingTab = renameTabId
    ? workspace.tabs.find((tab) => tab.id === renameTabId && tab.kind === 'tool')
    : undefined;
  const renamingBaseName = renamingTab
    ? workspaceTabBaseName(renamingTab, (key) => t(key), tabHostNames[renamingTab.id])
    : '';
  return (
    <>
      <Toaster timeout={2000} />
      <TaskCenter
        settings={settings}
        onSettingsChange={(patch) => setSettings((current) => ({ ...current, ...patch }))}
        onLocateFileTarget={locateSshUploadTarget}
      />
      <div
        className="app-shell relative grid h-dvh grid-rows-[var(--app-titlebar-height)_minmax(0,1fr)] [--wails-draggable:drag]"
        data-wails-drag
      >
        <header
          className="app-titlebar relative z-[2] flex h-full min-w-0 cursor-default items-center pl-(--workspace-traffic-inset) [--wails-draggable:drag]"
          data-wails-drag
        >
          {tabBar}
          <div className="flex min-w-0 items-center pr-3 [&>*]:max-w-full">
            <UpdatePill />
          </div>
        </header>
        {/* 左、右、底 8px 缝在边框上，不设 no-drag，才能拖窗口。 */}
        <div className="window-frame relative z-[1] min-h-0 min-w-0">
          <main
            className="workspace relative h-full min-h-0 w-full overflow-hidden rounded-xl [--wails-draggable:no-drag]"
            ref={workspaceElRef}
          >
            <WorkspaceContentBoundaryProvider boundaryRef={workspaceElRef}>
            {workspace.tabs.map((tab) => {
              const needsFullSettings =
                tab.kind === 'settings' || tab.toolId === 'image-manager';
              const compareReporter =
                tab.toolId === 'json' || tab.toolId === 'text' || tab.toolId === 'ssh-files'
                  ? diffSourceReporterForTab(tab.id)
                  : undefined;
              return (
                <ToolSlot key={tab.id} className={toolSlotClass(tab.id === workspace.activeId)}>
                  <WorkspaceTabTitleContext.Provider value={reporterForTab(tab.id)}>
                    <ToolFreshFocusContext.Provider value={freshToolTabIdsRef.current.has(tab.id)}>
                      <Suspense fallback={null}>
                        <WorkspaceTabBody
                          tab={tab}
                          active={tab.id === workspace.activeId}
                          pending={pendingFor(tab.id)}
                          theme={theme}
                          enabledTools={enabledTools}
                          romanize={romanize}
                          diffCandidates={
                            tab.toolId === 'diff' ? diffCandidates : emptyDiffCandidates
                          }
                          sshLocate={
                            tab.toolId === 'ssh-files' && sshLocate?.tabId === tab.id
                              ? sshLocate.locate
                              : null
                          }
                          compareSourceReporter={compareReporter}
                          jsonAutoFormatOnFill={settings.jsonAutoFormatOnFill !== false}
                          timeResultOrder={settings.timeResultOrder ?? emptyTimeList}
                          timeHiddenResults={settings.hiddenTimeResults ?? emptyTimeList}
                          timeWeekStart={
                            settings.timeWeekStart === 'sunday' ? 'sunday' : 'monday'
                          }
                          ntpServers={settings.ntpServers ?? emptyTimeList}
                          textAlwaysShowSearch={settings.textAlwaysShowSearch === true}
                          textGeneratorSources={
                            settings.textGeneratorSources ?? emptyTextGenSources
                          }
                          serviceLogHighlightLevels={settings.serviceLogHighlightLevels}
                          serviceLogCollapseLines={settings.serviceLogCollapseLines}
                          taskNotificationMode={settings.taskNotificationMode}
                          fullSettings={needsFullSettings ? settings : undefined}
                          toolTabCounts={tab.kind === 'settings' ? toolTabCounts : undefined}
                          settingsCommandRequest={
                            tab.kind === 'settings' ? settingsCommandRequest : undefined
                          }
                          onSelectTool={openTool}
                          onOpenSettings={openSettingsTab}
                          onClearPending={clearDelivered}
                          onCompareContent={fillActiveDiffFromTab}
                          onJsonAutoFormatChange={onJsonAutoFormatChange}
                          onTimeSaveResults={onTimeSaveResults}
                          onTimeWeekStartChange={onTimeWeekStartChange}
                          onNtpServersChange={onNtpServersChange}
                          onTextAlwaysShowSearchChange={onTextAlwaysShowSearchChange}
                          onTextGeneratorSourcesChange={onTextGeneratorSourcesChange}
                          onImageManagerSettingsChange={saveImageManagerSettings}
                          onServiceLogHighlightChange={onServiceLogHighlightChange}
                          onServiceLogCollapseLinesChange={onServiceLogCollapseLinesChange}
                          onSettingsChange={setSettings}
                          onThemeModeChange={setSettingsWithThemeTransition}
                          onConfigReplaced={onSettingsConfigReplaced}
                          onCloseToolTabs={closeToolTabs}
                          onSettingsCommandRequestHandled={onSettingsCommandRequestHandled}
                          flushSettingsSave={flushSettingsSave}
                        />
                      </Suspense>
                    </ToolFreshFocusContext.Provider>
                  </WorkspaceTabTitleContext.Provider>
                </ToolSlot>
              );
            })}
            </WorkspaceContentBoundaryProvider>
          </main>
        </div>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={closePalette}
        indexed={indexed}
        run={run}
        page={routePage ?? 'settings'}
      />
      {renamingTab ? (
        <RenameWorkspaceTabDialog
          key={renamingTab.id}
          initialTitle={renamingTab.customTitle ?? ''}
          placeholder={tabOrdinalLabel(renamingBaseName, renamingTab.ordinal)}
          onSubmit={submitRenameWorkspaceTab}
          onClose={() => setRenameTabId(null)}
        />
      ) : null}
      <SSHHostKeyDialog prompt={sshHostKeyPrompt} onRespond={respondSSHHostKeyPrompt} />
    </>
  );
}

export default AppShell;
