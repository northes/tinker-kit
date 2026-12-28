import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  Get as GetConfig,
  Save as SaveConfig,
  SaveImageSources,
} from '../../bindings/tinkerkit/configservice';
import type { Config as Settings } from '../../bindings/tinkerkit/models';
import { SetAutoCheckEnabled } from '../../bindings/tinkerkit/updateservice';
import { ApplyWindowEffect } from '../../bindings/tinkerkit/windowappearanceservice';
import type { ToolId } from '../components/shared';
import { toast } from '../components/ui/toast';
import { resolveTheme } from '../theme';
import { defaultSettings } from './default-settings';
import { tools } from './definitions';
import { isToolId, resolveSidebarTools } from './navigation';
import { applyWorkspaceTabBaseWidth, normalizeWorkspaceTabWidth, noteWorkspaceTabWidthInputs } from './useWorkspaceTabFitWidth';
import { applyWindowOpacity, bootSettings, hostOS } from './window-appearance';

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

/**
 * 管理应用配置加载、串行持久化队列、主题切换动效、窗口外观同步与工具启用列表。
 */
export function useAppSettings() {
  const { t, i18n } = useTranslation();
  const [settings, setSettings] = useState<Settings>(bootSettings ?? defaultSettings);
  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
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
    if (settings.language && i18n.language !== settings.language) {
      i18n.changeLanguage(settings.language);
    }
  }, [i18n, settings.language]);

  useEffect(() => {
    if (settingsReady.current) return;
    let cancelled = false;
    GetConfig()
      .then((c) => {
        if (cancelled) return;
        settingsReady.current = true;
        if (saveQueued.current || saveInFlight.current) {
          // 启动拉取期间用户已修改设置，避免用旧快照覆盖。
          return;
        }
        skipNextPersistRef.current = true;
        setSettings(c);
      })
      .catch(() => {
        if (!cancelled) settingsReady.current = true;
      });
    return () => {
      cancelled = true;
    };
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
            if (JSON.stringify(canonicalSources) !== JSON.stringify(candidateSources)) {
              throw new Error(t('toast.settingsCanonicalMismatch'));
            }
            const committed = {
              ...settingsRef.current,
              dockerCLIPath: canonical.dockerCLIPath,
              imageSources: canonical.imageSources,
            };
            settingsRef.current = committed;
            setSettings(committed);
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
  const enabledTools = useMemo(
    () =>
      enabledToolIds
        .map((id) => tools.find((tool) => tool.id === id))
        .filter((tool): tool is (typeof tools)[number] => tool !== undefined),
    [enabledToolIds],
  );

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
  const onSettingsConfigReplaced = useCallback(
    (config: Settings) => {
      setSettingsWithThemeTransition(config);
      void i18n.changeLanguage(config.language || 'zh-CN');
      void SetAutoCheckEnabled(config.autoCheckUpdates);
    },
    [i18n, setSettingsWithThemeTransition],
  );

  return {
    settings,
    setSettings,
    settingsRef,
    theme,
    setSettingsWithThemeTransition,
    flushSettingsSave,
    saveImageManagerSettings,
    enabledToolIds,
    enabledToolSet,
    enabledTools,
    onJsonAutoFormatChange,
    onTimeSaveResults,
    onTimeWeekStartChange,
    onNtpServersChange,
    onTextAlwaysShowSearchChange,
    onTextGeneratorSourcesChange,
    onServiceLogHighlightChange,
    onServiceLogCollapseLinesChange,
    onSettingsConfigReplaced,
  };
}
