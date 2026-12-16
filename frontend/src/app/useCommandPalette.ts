import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clipboard } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import type { Config as Settings } from '../../bindings/tinkerkit/models';
import type { PendingAction, ToolId } from '../components/shared';
import { toast } from '../components/ui/toast';
import { SUPPORTED_LANGUAGES } from '../i18n';
import { EDITOR_FONT_SIZES } from '../settings-options';
import { THEME_MODE_OPTIONS } from '../theme';
import {
  paletteItems,
  type IndexedItem,
  type PaletteContext,
  type Romanize,
} from './definitions';
import { isToolId, paletteToolId } from './navigation';
import { buildIndex } from './palette-search';
import { activeTab, visiblePaletteCommands, type WorkspaceTab, type WorkspaceState } from './workspace-tabs';

type UseCommandPaletteOptions = {
  currentTab: WorkspaceTab | null;
  workspaceStateRef: MutableRefObject<WorkspaceState>;
  enabledToolIds: ToolId[];
  enabledToolSet: Set<ToolId>;
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  setSettingsWithThemeTransition: (update: SetStateAction<Settings>) => void;
  openBlankTabSession: () => void;
  openSettingsTab: () => void;
  openTool: (toolId: ToolId) => WorkspaceTab;
  deliver: (tabId: string, action: PendingAction) => void;
  clearDelivered: () => void;
  checkForUpdates: () => void;
};

/**
 * 管理命令面板开关、拼音索引、焦点恢复与命令分发执行。
 */
export function useCommandPalette({
  currentTab,
  workspaceStateRef,
  enabledToolIds,
  enabledToolSet,
  settings,
  setSettings,
  setSettingsWithThemeTransition,
  openBlankTabSession,
  openSettingsTab,
  openTool,
  deliver,
  clearDelivered,
  checkForUpdates,
}: UseCommandPaletteOptions) {
  const { t } = useTranslation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [romanize, setRomanize] = useState<Romanize>(() => (text) => text);
  const [jsonSchemaOpen, setJsonSchemaOpen] = useState(false);
  const [jsonPipelineOpen, setJsonPipelineOpen] = useState(false);
  const [settingsCommandRequest, setSettingsCommandRequest] = useState<{
    id: number;
    action: 'quit';
  } | null>(null);
  const settingsCommandId = useRef(0);
  const nextDiffTarget = useRef<'before' | 'after'>('before');
  const lastFocusedRef = useRef<Element | null>(null);
  // 执行命令关掉面板时不要把焦点还给打开前的元素；Esc 等其它关闭仍恢复。
  const suppressPaletteFocusRestoreRef = useRef(false);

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

  const togglePalette = useCallback(() => {
    setPaletteOpen((open) => {
      if (!open) {
        lastFocusedRef.current = document.activeElement;
        // 上次执行命令若没走到 closePalette，别把抑制留到这次 Esc。
        suppressPaletteFocusRestoreRef.current = false;
      }
      return !open;
    });
  }, []);

  const onSettingsCommandRequestHandled = useCallback(
    (id: number) => setSettingsCommandRequest((current) => (current?.id === id ? null : current)),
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
      clearDelivered();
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
      clearDelivered();
      openSettingsTab();
      return;
    }
    if (item.page && isToolId(item.page)) {
      clearDelivered();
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

  return {
    paletteOpen,
    togglePalette,
    closePalette,
    romanize,
    indexed,
    settingsCommandRequest,
    onSettingsCommandRequestHandled,
    run,
  };
}
