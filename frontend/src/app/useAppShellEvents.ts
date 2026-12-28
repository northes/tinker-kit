import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Events } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import { ResolveSSHHostKeyPrompt } from '../../bindings/tinkerkit/configservice';
import { Log as LogFrontend } from '../../bindings/tinkerkit/logservice';
import type { Config as Settings } from '../../bindings/tinkerkit/models';
import { CheckForUpdates } from '../../bindings/tinkerkit/updateservice';
import { parseJsonLoose, type PendingAction, type ToolId } from '../components/shared';
import { toast } from '../components/ui/toast';
import { formatBackendError } from '../lib/backend-error';
import {
  isDiffTrayFillMode,
  resolveTrayDiffFillTarget,
  type DiffTrayFillSide,
} from '../lib/tray-diff-fill';
import { parseTimeInput } from '../utils/time';
import { parseSupportedUrl } from '../utils/url';
import { detectBase64, detectJwt } from './clipboard';
import { isToolId, resolveSidebarTools } from './navigation';
import { parseSSHHostKeyPrompt, type SSHHostKeyPrompt } from './ShellDialogs';
import { activeTab, type WorkspaceState, type WorkspaceTab } from './workspace-tabs';

function logFrontend(message: string) {
  void LogFrontend(message).catch((error) => {
    console.error('[frontend] logservice failed', error);
  });
}

type UseAppShellEventsOptions = {
  settingsRef: MutableRefObject<Settings>;
  workspaceStateRef: MutableRefObject<WorkspaceState>;
  onTabsClosedRef: MutableRefObject<(ids: readonly string[]) => void>;
  openBlankTabSession: () => void;
  openTool: (toolId: ToolId) => WorkspaceTab;
  openSettingsTab: () => void;
  closeCurrentTab: () => void;
  cycleWorkspaceTabs: (delta: 1 | -1) => void;
  deliver: (tabId: string, action: PendingAction) => void;
  paletteOpen: boolean;
  togglePalette: () => void;
  closePalette: () => void;
};

/**
 * 管理全局后端事件监听、托盘剪贴板分析、SSH 主机密钥确认、更新检查与全局快捷键。
 */
export function useAppShellEvents({
  settingsRef,
  workspaceStateRef,
  onTabsClosedRef,
  openBlankTabSession,
  openTool,
  openSettingsTab,
  closeCurrentTab,
  cycleWorkspaceTabs,
  deliver,
  paletteOpen,
  togglePalette,
  closePalette,
}: UseAppShellEventsOptions) {
  const { t } = useTranslation();
  const [sshHostKeyQueue, setSSHHostKeyQueue] = useState<SSHHostKeyPrompt[]>([]);
  const sshHostKeyPrompt = sshHostKeyQueue[0] ?? null;
  const sshHostKeyPromptResponseRef = useRef<string | null>(null);
  const trayDiffAlternateRef = useRef(new Map<string, DiffTrayFillSide>());

  useEffect(() => {
    onTabsClosedRef.current = (ids) => {
      for (const id of ids) {
        trayDiffAlternateRef.current.delete(id);
      }
    };
  }, [onTabsClosedRef]);

  const respondSSHHostKeyPrompt = useCallback(
    (accepted: boolean) => {
      const prompt = sshHostKeyPrompt;
      if (!prompt || sshHostKeyPromptResponseRef.current === prompt.id) return;
      sshHostKeyPromptResponseRef.current = prompt.id;
      setSSHHostKeyQueue((current) => current.filter((item) => item.id !== prompt.id));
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
    },
    [sshHostKeyPrompt, t],
  );

  useEffect(() => {
    const off = Events.On('ssh:host-key', (event) => {
      const prompt = parseSSHHostKeyPrompt(event.data);
      if (!prompt) return;
      setSSHHostKeyQueue((current) =>
        current.some((item) => item.id === prompt.id) ? current : [...current, prompt],
      );
    });
    return () => off();
  }, []);

  useEffect(() => {
    const off = Events.On('navigate', (event) => {
      logFrontend(`[event] navigate data=${String(event.data)}`);
      if (event.data === 'settings') openSettingsTab();
      else if (isToolId(String(event.data))) openTool(String(event.data) as ToolId);
    });
    return () => off();
  }, [openSettingsTab, openTool]);

  const analyzeClipboard = useCallback(
    (text: string) => {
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
          currentSettings.trayMatchTools ?? [
            'json',
            'time-convert',
            'text',
            'base64',
            'diff',
            'jwt',
            'url',
          ]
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
    },
    [deliver, openTool, settingsRef, t, workspaceStateRef],
  );

  const analyzeClipboardRef = useRef(analyzeClipboard);
  analyzeClipboardRef.current = analyzeClipboard;

  useEffect(() => {
    const off = Events.On('tray:analyze', (event) => {
      if (typeof event.data === 'string') analyzeClipboardRef.current(event.data);
    });
    return () => off();
  }, []);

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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        togglePalette();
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
        if (!event.repeat) cycleWorkspaceTabs(event.shiftKey ? -1 : 1);
        return;
      }
      // 带 Shift 的方括号在 macOS 上 key 是 { / }，所以要同时看 code。
      const previousTabKey =
        event.code === 'BracketLeft' || event.key === '[' || event.key === '{';
      const nextTabKey =
        event.code === 'BracketRight' || event.key === ']' || event.key === '}';
      if (command && !event.altKey && event.shiftKey && (previousTabKey || nextTabKey)) {
        event.preventDefault();
        if (!event.repeat) cycleWorkspaceTabs(previousTabKey ? -1 : 1);
        return;
      }
      if (event.key === 'Escape' && paletteOpen) closePalette();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    paletteOpen,
    togglePalette,
    closePalette,
    openBlankTabSession,
    closeCurrentTab,
    cycleWorkspaceTabs,
  ]);

  return {
    sshHostKeyPrompt,
    respondSSHHostKeyPrompt,
    checkForUpdates,
  };
}
