import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { Button } from './ui/button';
import { ScrollArea } from './ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { Slider } from './ui/slider';
import { Switch } from './ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import {
  ArrowSquareOut,
  ArrowCounterClockwise,
  ArrowsClockwise,
  BellRinging,
  DownloadSimple,
  Key,
  Power,
  UploadSimple,
} from '@phosphor-icons/react';
import { Application, Browser } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import i18n, { SUPPORTED_LANGUAGES } from '../i18n';
import type { Config as Settings } from '../../bindings/tinkerkit/models';
import {
  ExportConfig,
  ImportConfig,
  IsAutostartEnabled,
  ResetConfig,
  SetAutostart,
} from '../../bindings/tinkerkit/configservice';
import { CheckForUpdates, GetCurrentVersion } from '../../bindings/tinkerkit/updateservice';
import {
  ToolLayout,
  ToolLayoutContent,
  type Icon,
  type ToolId,
} from './shared';
import { toast } from './ui/toast';
import { GITHUB_REPO_URL } from '../repositoryUrl';
import { THEME_MODE_OPTIONS, type ThemeMode } from '../theme';
import {
  WINDOW_OPACITY_MAX,
  WINDOW_OPACITY_MIN,
  applyWindowOpacity,
  clampWindowOpacity,
  hostOS,
  setWindowOpacityPreview,
} from '../app/window-appearance';
import { EDITOR_FONT_SIZES } from '../settings-options';
import { cn } from '@/lib/utils';
import { Spinner } from './ui/spinner';
import { useSSHProfiles } from './SSHProfileManagerDialog';
import { SSHKnownHostsDialog } from './SSHKnownHostsDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { ToolOrderList } from '../app/ToolOrderList';
import { resolveSidebarTools } from '../app/navigation';
import { formatBackendError } from '../lib/backend-error';
import { showTaskNotificationPermissionDialog } from '../lib/task-notification-feedback';
import {
  IsAvailable as IsTaskNotificationAvailable,
  RequestAuthorization as RequestTaskNotificationAuthorization,
  Send as SendTaskNotification,
} from '../../bindings/tinkerkit/tasknotificationservice';

// Keep in sync with Go config normalization and the frontend's initial settings.
const TRAY_MATCHABLE_TOOLS: readonly ToolId[] = [
  'json',
  'time-convert',
  'text',
  'base64',
  'diff',
  'jwt',
  'url',
];
const DIFF_CLIPBOARD_TARGET_MODES = ['off', 'alternate', 'before', 'after'] as const;
type DiffClipboardTargetMode = (typeof DIFF_CLIPBOARD_TARGET_MODES)[number];
const TAB_WIDTH_PRESETS = [112, 128, 148, 168, 196] as const;
type TabWidthPreset = (typeof TAB_WIDTH_PRESETS)[number];
const TAB_WIDTH_MODES = ['fixed', 'auto'] as const;
type TabWidthMode = (typeof TAB_WIDTH_MODES)[number];
const settingRowClass = 'flex min-h-8 items-center justify-between gap-5';
const settingLabelClass = 'text-xs leading-[1.4] font-medium text-foreground';
const settingHintClass = 'text-[10px] leading-[1.4] text-muted-foreground';

export type ToolDefinition = {
  id: ToolId;
  nameKey: string;
  descriptionKey: string;
  icon: Icon;
  keywords: string;
};
type BooleanSettingKey = 'trayMatchEnabled' | 'autoCheckUpdates';
type ChoiceOption<T extends string | number> = { id: T; label: string };
type SettingsCategory =
  | 'preferences'
  | 'appearance'
  | 'trayRecognition'
  | 'notifications'
  | 'connections'
  | 'data'
  | 'about';

const SETTINGS_CATEGORIES: SettingsCategory[] = [
  'preferences',
  'appearance',
  'trayRecognition',
  'notifications',
  'connections',
  'data',
  'about',
];

function SettingSwitch({
  selected,
  onChange,
  isDisabled = false,
  ariaLabel,
  id,
  describedBy,
}: {
  selected: boolean;
  onChange: (v: boolean) => void;
  isDisabled?: boolean;
  ariaLabel?: string;
  id?: string;
  describedBy?: string;
}) {
  return (
    <Switch
      id={id}
      checked={selected}
      onCheckedChange={onChange}
      disabled={isDisabled}
      aria-label={ariaLabel}
      size="sm"
      aria-describedby={describedBy}
    />
  );
}

function SettingsGroup({
  title,
  children,
  divider = true,
}: {
  title: string;
  children: React.ReactNode;
  divider?: boolean;
}) {
  return (
    <section
      className={cn(
        'grid grid-cols-[10rem_minmax(0,1fr)] gap-5 py-3.5 max-[700px]:grid-cols-1 max-[700px]:gap-2',
        divider && 'border-t border-border',
      )}
    >
      <div>
        <h2 className="m-0 text-xs leading-[1.25] font-semibold tracking-[.01em] text-foreground">
          {title}
        </h2>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Setting({
  label,
  description,
  children,
}: {
  label?: string;
  description?: string;
  children: React.ReactNode;
}) {
  const controlId = useId();
  const isSwitch = isValidElement(children) && children.type === SettingSwitch;
  const switchProps = isSwitch
    ? (children.props as { isDisabled?: boolean; describedBy?: string })
    : undefined;
  const switchDisabled = Boolean(switchProps?.isDisabled);
  const copy = label ? (
    <span className="flex min-w-0 flex-col gap-0.5">
      <strong className={settingLabelClass}>{label}</strong>
      {description ? <small className={settingHintClass}>{description}</small> : null}
    </span>
  ) : null;
  if (isSwitch) {
    const control = cloneElement(children as ReactElement<{ id?: string; describedBy?: string }>, {
      id: controlId,
      describedBy: switchProps?.describedBy,
    });
    if (label) {
      return (
        <div className={settingRowClass}>
          <label
            htmlFor={controlId}
            className={cn('min-w-0', switchDisabled ? 'cursor-not-allowed' : 'cursor-pointer')}
          >
            {copy}
          </label>
          {control}
        </div>
      );
    }
    if (description) {
      return (
        <div className={settingRowClass}>
          <span className="min-w-0 flex-1 text-xs leading-[1.4] text-muted-foreground">
            {description}
          </span>
          {control}
        </div>
      );
    }
    return <div className={cn(settingRowClass, 'justify-end')}>{control}</div>;
  }
  return (
    <div className={cn(settingRowClass, !copy && 'justify-end')}>
      {copy}
      {children}
    </div>
  );
}

function ChoiceGroup<T extends string | number>({
  label,
  value,
  options,
  onChange,
  hideLabel = false,
  fill = false,
  isDisabled = false,
}: {
  label: string;
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
  hideLabel?: boolean;
  fill?: boolean;
  isDisabled?: boolean;
}) {
  const labelId = useId();
  const radiosRef = useRef<Array<HTMLElement | null>>([]);
  const selectedIndex = options.findIndex((option) => option.id === value);
  const focusIndex = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.id);
    radiosRef.current[index]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    const last = options.length - 1;
    if (last < 0) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusIndex(index === last ? 0 : index + 1);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusIndex(index === 0 ? last : index - 1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusIndex(last);
    }
  };
  const alignControlEnd = hideLabel && !fill;
  return (
    <div
      className={cn(
        settingRowClass,
        alignControlEnd && 'w-full justify-end',
        fill && 'w-full flex-col items-stretch gap-2',
        'max-[700px]:flex-col max-[700px]:items-start max-[700px]:gap-2',
        alignControlEnd && 'max-[700px]:justify-start',
      )}
    >
      {!hideLabel ? (
        <strong id={labelId} className={cn(settingLabelClass, 'shrink-0')}>
          {label}
        </strong>
      ) : null}
      <div
        role="radiogroup"
        aria-labelledby={hideLabel ? undefined : labelId}
        aria-label={hideLabel ? label : undefined}
        className={cn(
          'flex min-w-0 flex-wrap items-center gap-0.5 rounded-lg bg-muted/60 p-0.5',
          fill ? 'w-full' : 'flex-none',
        )}
      >
        {options.map((option, index) => {
          const checked = option.id === value;
          return (
            <Button
              key={String(option.id)}
              type="button"
              role="radio"
              variant="ghost"
              size="xs"
              aria-checked={checked}
              tabIndex={checked || (selectedIndex < 0 && index === 0) ? 0 : -1}
              className={cn(
                'min-w-[3.5rem] flex-none text-xs',
                fill && 'flex-1',
                checked
                  ? 'bg-background text-foreground hover:bg-background hover:text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              disabled={isDisabled}
              onClick={() => onChange(option.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              ref={(node) => {
                radiosRef.current[index] = node;
              }}
            >
              {option.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

function trayMatchToolSet(toolIds: string[] | null | undefined) {
  return new Set((toolIds ?? TRAY_MATCHABLE_TOOLS) as ToolId[]);
}

function sliderNumber(value: number | readonly number[]): number | null {
  const next = Array.isArray(value) ? value[0] : value;
  return typeof next === 'number' ? next : null;
}

function WindowAppearanceSettings({
  settings,
  setSettings,
}: {
  settings: Settings;
  setSettings: React.Dispatch<React.SetStateAction<Settings>>;
}) {
  const { t } = useTranslation();
  const [opacityPreview, setOpacityPreview] = useState<number | null>(null);
  const savedOpacityRef = useRef(settings.windowOpacity);
  savedOpacityRef.current = settings.windowOpacity;
  useEffect(() => {
    return () => {
      setOpacityPreview(null);
      setWindowOpacityPreview(null);
      applyWindowOpacity(savedOpacityRef.current);
    };
  }, []);
  const opacity = opacityPreview ?? clampWindowOpacity(settings.windowOpacity);
  const previewOpacity = (value: number | readonly number[]) => {
    const next = sliderNumber(value);
    if (next == null) return;
    setOpacityPreview(next);
    setWindowOpacityPreview(next);
    applyWindowOpacity(settings.windowOpacity);
  };
  const commitOpacity = (value: number | readonly number[]) => {
    const next = sliderNumber(value);
    setOpacityPreview(null);
    setWindowOpacityPreview(null);
    if (next == null) return;
    setSettings((current) => ({ ...current, windowOpacity: clampWindowOpacity(next) }));
  };
  return (
    <>
      <Setting label={t('settings.windowOpacity')}>
        <div className="flex w-52 max-w-full items-center gap-3">
          <Slider
            aria-label={t('settings.windowOpacity')}
            className="w-36"
            min={WINDOW_OPACITY_MIN}
            max={WINDOW_OPACITY_MAX}
            step={1}
            value={[opacity]}
            onValueChange={previewOpacity}
            onValueCommitted={commitOpacity}
          />
          <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
            {t('settings.windowOpacityValue', { value: opacity })}
          </span>
        </div>
      </Setting>
      <Setting label={t('settings.windowBlur')}>
        <SettingSwitch
          selected={settings.windowBlur !== false}
          onChange={(windowBlur) => setSettings((current) => ({ ...current, windowBlur }))}
        />
      </Setting>
    </>
  );
}

export default function SettingsPage({
  settings,
  setSettings,
  setThemeMode: setThemeModeWithTransition,
  tools,
  toolTabCounts,
  onCloseToolTabs,
  commandRequest,
  onCommandRequestHandled,
  flushSettingsSave,
  onConfigReplaced,
}: {
  settings: Settings;
  setSettings: React.Dispatch<React.SetStateAction<Settings>>;
  setThemeMode: (update: React.SetStateAction<Settings>) => void;
  tools: ToolDefinition[];
  toolTabCounts: Record<string, number>;
  onCloseToolTabs: (id: ToolId) => void;
  commandRequest: { id: number; action: 'quit' } | null;
  onCommandRequestHandled: (id: number) => void;
  flushSettingsSave: () => Promise<void>;
  onConfigReplaced: (config: Settings) => void;
}) {
  const { t } = useTranslation();
  const { openManager } = useSSHProfiles();
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [disableToolId, setDisableToolId] = useState<ToolId | null>(null);
  const [configAction, setConfigAction] = useState<'export' | 'import' | 'reset' | null>(null);
  const [configBusy, setConfigBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [testingTaskNotification, setTestingTaskNotification] = useState(false);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartLoading, setAutostartLoading] = useState(true);
  const [autostartSaving, setAutostartSaving] = useState(false);
  const [quitting, setQuitting] = useState(false);
  const [version, setVersion] = useState('');
  const handledCommandRef = useRef<number | null>(null);
  const [sshKnownHostsOpen, setSSHKnownHostsOpen] = useState(false);
  const trayMatchMinHintId = useId();
  useEffect(() => {
    void GetCurrentVersion().then(setVersion);
  }, []);
  useEffect(() => {
    let cancelled = false;
    void IsAutostartEnabled()
      .then((enabled) => {
        if (!cancelled) setAutostartEnabled(enabled);
      })
      .catch((error) => {
        if (!cancelled) {
          toast.add({
            title: t('settings.autostartReadFailed'),
            description: formatBackendError(error),
            type: 'error',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setAutostartLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);
  const setAutostart = async (enabled: boolean) => {
    setAutostartSaving(true);
    try {
      await SetAutostart(enabled);
      setAutostartEnabled(enabled);
    } catch (error) {
      toast.add({
        title: t('settings.autostartUpdateFailed'),
        description: formatBackendError(error),
        type: 'error',
      });
    } finally {
      setAutostartSaving(false);
    }
  };
  const update = (key: BooleanSettingKey, value: boolean) =>
    setSettings((current) => ({ ...current, [key]: value }));
  const setToolEnabled = (id: ToolId, enabled: boolean) =>
    setSettings((current) => ({
      ...current,
      sidebarTools: resolveSidebarTools(current.sidebarTools).map((item) =>
        item.id === id ? { ...item, enabled } : item,
      ),
    }));
  const requestDisableTool = (id: ToolId) => {
    if ((toolTabCounts[id] ?? 0) === 0) {
      setToolEnabled(id, false);
      return;
    }
    setDisableToolId(id);
  };
  const checkUpdates = async () => {
    setChecking(true);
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
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    if (!commandRequest || handledCommandRef.current === commandRequest.id) return;
    handledCommandRef.current = commandRequest.id;
    setConfirmQuit(true);
    onCommandRequestHandled(commandRequest.id);
  }, [commandRequest, onCommandRequestHandled]);
  const sendTestTaskNotification = async () => {
    setTestingTaskNotification(true);
    try {
      if (!(await IsTaskNotificationAvailable())) {
        showTaskNotificationPermissionDialog();
        return;
      }
      if (!(await RequestTaskNotificationAuthorization())) {
        showTaskNotificationPermissionDialog();
        return;
      }
      await SendTaskNotification(
        `task-notification-test-${Date.now()}`,
        t('settings.taskNotificationTestTitle'),
        t('settings.taskNotificationTestBody'),
      );
      toast.add({ title: t('settings.taskNotificationTestSent'), type: 'success' });
    } catch {
      showTaskNotificationPermissionDialog();
    } finally {
      setTestingTaskNotification(false);
    }
  };
  const matchableTools = tools.filter((tool) => TRAY_MATCHABLE_TOOLS.includes(tool.id));
  const toggleTrayTool = (tool: ToolId, value: boolean) =>
    setSettings((current) => {
      const selected = new Set(
        [...trayMatchToolSet(current.trayMatchTools)].filter((id) =>
          TRAY_MATCHABLE_TOOLS.includes(id),
        ),
      );
      const disabledSidebarTools = new Set(
        (current.sidebarTools ?? []).filter((item) => !item.enabled).map((item) => item.id),
      );
      if (disabledSidebarTools.has(tool)) return current;
      if (value) selected.add(tool);
      else {
        const enabledSelected = [...selected].filter((id) => !disabledSidebarTools.has(id));
        if (enabledSelected.length <= 1 && enabledSelected.includes(tool)) return current;
        selected.delete(tool);
      }
      const trayMatchTools = matchableTools
        .filter((item) => selected.has(item.id))
        .map((item) => item.id);
      if (trayMatchTools.length === 0) return current;
      return { ...current, trayMatchTools };
    });
  const setThemeMode = (value: ThemeMode) =>
    setThemeModeWithTransition((current) => ({ ...current, themeMode: value }));
  const setLanguage = (code: string) => {
    setSettings((current) => ({ ...current, language: code }));
    i18n.changeLanguage(code);
  };
  const quitApp = async () => {
    setQuitting(true);
    try {
      await flushSettingsSave();
    } catch {
      setQuitting(false);
      setConfirmQuit(false);
      return;
    }
    try {
      await Application.Quit();
    } catch {
      toast.add({
        title: t('settings.quitFailed'),
        description: t('settings.quitFailedDesc'),
        type: 'error',
      });
      setQuitting(false);
    }
  };
  const runConfigAction = async () => {
    if (!configAction || configBusy) return;
    const action = configAction;
    setConfigBusy(true);
    try {
      if (action === 'export') {
        const path = await ExportConfig();
        if (path) toast.add({ title: t('settings.configExported'), type: 'success' });
      } else {
        const config = action === 'import' ? await ImportConfig() : await ResetConfig();
        if (config) {
          onConfigReplaced(config);
          window.dispatchEvent(new Event('tinkerkit:config-replaced'));
          toast.add({
            title: t(action === 'import' ? 'settings.configImported' : 'settings.configReset'),
            type: 'success',
          });
        }
      }
      setConfigAction(null);
    } catch (error) {
      toast.add({
        title: t(`settings.config${action[0].toUpperCase()}${action.slice(1)}Failed`),
        description: formatBackendError(error),
        type: 'error',
      });
      setConfigAction(null);
    } finally {
      setConfigBusy(false);
    }
  };
  const trayTools = new Set(
    [...trayMatchToolSet(settings.trayMatchTools)].filter((id) =>
      TRAY_MATCHABLE_TOOLS.includes(id),
    ),
  );
  const disabledSidebarToolIds = new Set(
    (settings.sidebarTools ?? []).filter((tool) => !tool.enabled).map((tool) => tool.id),
  );
  const enabledTrayTools = new Set([...trayTools].filter((id) => !disabledSidebarToolIds.has(id)));
  const lastTrayToolLocked = enabledTrayTools.size <= 1;
  const themeModeOptions = THEME_MODE_OPTIONS.map(({ id, labelKey }) => ({
    id,
    label: t(labelKey),
  }));
  const fontSizeOptions = EDITOR_FONT_SIZES.map((size) => ({
    id: size,
    label: `${size}px`,
  }));
  const languageOptions = SUPPORTED_LANGUAGES.map((language) => ({
    id: language.code,
    label: t(language.labelKey),
  }));
  const diffTargetMode = DIFF_CLIPBOARD_TARGET_MODES.includes(
    settings.diffClipboardTargetMode as DiffClipboardTargetMode,
  )
    ? (settings.diffClipboardTargetMode as DiffClipboardTargetMode)
    : 'alternate';
  const tabWidthMode: TabWidthMode = settings.tabWidthMode === 'auto' ? 'auto' : 'fixed';
  const tabWidthPreset = (TAB_WIDTH_PRESETS as readonly number[]).includes(settings.tabWidth)
    ? (settings.tabWidth as TabWidthPreset)
    : 128;
  const tabWidthOptions = TAB_WIDTH_PRESETS.map((size) => ({
    id: size,
    label: `${size}px`,
  }));
  const diffTargetOptions = DIFF_CLIPBOARD_TARGET_MODES.map((value) => ({
    value,
    label: t(`diffTool.targets.${value}`),
  }));
  const categoryOptions = SETTINGS_CATEGORIES.map((id) => ({
    id,
    label: t(`settings.categories.${id}.title`),
  }));
  const [category, setCategory] = useState<SettingsCategory>('preferences');
  const renderTrayToolSwitch = (tool: ToolDefinition) => {
    const selected = trayTools.has(tool.id);
    const sidebarDisabled = disabledSidebarToolIds.has(tool.id);
    const restricted = selected && !sidebarDisabled && lastTrayToolLocked;
    if (tool.id === 'diff') {
      const changeDiffTarget = (value: string | null) => {
        if (!value || !DIFF_CLIPBOARD_TARGET_MODES.includes(value as DiffClipboardTargetMode))
          return;
        const mode = value as DiffClipboardTargetMode;
        setSettings((current) => {
          const selectedTools = new Set(trayMatchToolSet(current.trayMatchTools));
          const disabledTools = new Set(
            (current.sidebarTools ?? []).filter((item) => !item.enabled).map((item) => item.id),
          );
          if (disabledTools.has('diff')) return current;
          const enabledSelected = [...selectedTools].filter((id) => !disabledTools.has(id));
          if (mode === 'off' && enabledSelected.length <= 1 && selectedTools.has('diff'))
            return current;
          if (mode === 'off') selectedTools.delete('diff');
          else selectedTools.add('diff');
          const trayMatchTools = matchableTools
            .filter((item) => selectedTools.has(item.id))
            .map((item) => item.id);
          if (trayMatchTools.length === 0) return current;
          return { ...current, diffClipboardTargetMode: mode, trayMatchTools };
        });
      };
      return (
        <Setting
          key={tool.id}
          label={t(tool.nameKey)}
          description={sidebarDisabled ? t('settings.trayMatchToolSidebarDisabled') : undefined}
        >
          <Select value={diffTargetMode} items={diffTargetOptions} onValueChange={changeDiffTarget}>
            <SelectTrigger
              className="w-44 max-w-full"
              aria-label={t('diffTool.clipboardTarget')}
              disabled={sidebarDisabled}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {diffTargetOptions.map(({ value, label }) => (
                  <SelectItem
                    key={value}
                    value={value}
                    disabled={value === 'off' && lastTrayToolLocked && selected}
                  >
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Setting>
      );
    }
    return (
      <Setting
        key={tool.id}
        label={t(tool.nameKey)}
        description={sidebarDisabled ? t('settings.trayMatchToolSidebarDisabled') : undefined}
      >
        <SettingSwitch
          selected={selected}
          onChange={(value) => toggleTrayTool(tool.id, value)}
          isDisabled={restricted || sidebarDisabled}
          describedBy={restricted ? trayMatchMinHintId : undefined}
        />
      </Setting>
    );
  };

  const renderCategoryPanel = (activeCategory: SettingsCategory) => {
    const categoryContent = (() => {
      switch (activeCategory) {
        case 'preferences':
          return (
            <>
              <SettingsGroup divider={false} title={t('settings.language')}>
                <ChoiceGroup
                  hideLabel
                  label={t('settings.language')}
                  value={settings.language}
                  options={languageOptions}
                  onChange={setLanguage}
                />
              </SettingsGroup>
              <SettingsGroup title={t('settings.editor')}>
                <ChoiceGroup
                  label={t('settings.editorFontSize')}
                  value={settings.codeEditorFontSize || 16}
                  options={fontSizeOptions}
                  onChange={(size) =>
                    setSettings((current) => ({
                      ...current,
                      codeEditorFontSize: size,
                    }))
                  }
                />
              </SettingsGroup>
              <SettingsGroup title={t('settings.autostart')}>
                <Setting>
                  <SettingSwitch
                    selected={autostartEnabled}
                    onChange={(enabled) => void setAutostart(enabled)}
                    isDisabled={autostartLoading || autostartSaving}
                    ariaLabel={t('settings.autostart')}
                  />
                </Setting>
              </SettingsGroup>
              <SettingsGroup title={t('settings.sidebarTools')}>
                <ToolOrderList
                  sidebarTools={resolveSidebarTools(settings.sidebarTools)}
                  tools={tools}
                  onChange={(sidebarTools) =>
                    setSettings((current) => ({ ...current, sidebarTools }))
                  }
                  onRequestDisable={requestDisableTool}
                />
              </SettingsGroup>
            </>
          );
        case 'appearance':
          return (
            <>
              <SettingsGroup divider={false} title={t('settings.appearance')}>
                <div className="flex flex-col gap-3">
                  <ChoiceGroup
                    label={t('settings.themeMode')}
                    value={settings.themeMode as ThemeMode}
                    options={themeModeOptions}
                    onChange={setThemeMode}
                  />
                  {hostOS === 'darwin' ? (
                    <WindowAppearanceSettings settings={settings} setSettings={setSettings} />
                  ) : null}
                </div>
              </SettingsGroup>
              <SettingsGroup title={t('settings.tabs')}>
                <div className="flex flex-col gap-3">
                  <ChoiceGroup
                    label={t('settings.tabCloseActivation')}
                    value={
                      settings.tabCloseActivation === 'previous' ||
                      settings.tabCloseActivation === 'next'
                        ? settings.tabCloseActivation
                        : 'recent'
                    }
                    options={[
                      { id: 'previous', label: t('settings.tabCloseActivationPrevious') },
                      { id: 'next', label: t('settings.tabCloseActivationNext') },
                      { id: 'recent', label: t('settings.tabCloseActivationRecent') },
                    ]}
                    onChange={(tabCloseActivation) =>
                      setSettings((current) => ({ ...current, tabCloseActivation }))
                    }
                  />
                  <ChoiceGroup
                    label={t('settings.tabCloseButton')}
                    value={
                      settings.tabCloseButton === 'hover' || settings.tabCloseButton === 'never'
                        ? settings.tabCloseButton
                        : 'always'
                    }
                    options={[
                      { id: 'always', label: t('settings.tabCloseButtonAlways') },
                      { id: 'hover', label: t('settings.tabCloseButtonHover') },
                      { id: 'never', label: t('settings.tabCloseButtonNever') },
                    ]}
                    onChange={(tabCloseButton) =>
                      setSettings((current) => ({ ...current, tabCloseButton }))
                    }
                  />
                  <Setting label={t('settings.showTabIcons')}>
                    <SettingSwitch
                      selected={settings.showTabIcons === true}
                      onChange={(showTabIcons) =>
                        setSettings((current) => ({ ...current, showTabIcons }))
                      }
                    />
                  </Setting>
                  <ChoiceGroup
                    label={t('settings.tabWidthMode')}
                    value={tabWidthMode}
                    options={[
                      { id: 'fixed', label: t('settings.tabWidthModeFixed') },
                      { id: 'auto', label: t('settings.tabWidthModeAuto') },
                    ]}
                    onChange={(mode) =>
                      setSettings((current) => ({ ...current, tabWidthMode: mode }))
                    }
                  />
                  <div className="flex flex-col gap-0.5">
                    <ChoiceGroup
                      label={t('settings.tabWidth')}
                      value={tabWidthPreset}
                      options={tabWidthOptions}
                      isDisabled={tabWidthMode === 'auto'}
                      onChange={(tabWidth) => setSettings((current) => ({ ...current, tabWidth }))}
                    />
                    <p className={cn('m-0', settingHintClass)}>
                      {t('settings.tabWidthWithIconsHint')}
                    </p>
                  </div>
                </div>
              </SettingsGroup>
            </>
          );
        case 'trayRecognition':
          return (
            <SettingsGroup divider={false} title={t('settings.trayRecognition')}>
              <div className="flex flex-col gap-3">
                <Setting description={t('settings.trayRecognitionEnabledDesc')}>
                  <SettingSwitch
                    selected={settings.trayMatchEnabled}
                    onChange={(value) => update('trayMatchEnabled', value)}
                    ariaLabel={t('settings.trayRecognition')}
                  />
                </Setting>
                {settings.trayMatchEnabled ? (
                  <div className="flex flex-col gap-3 border-t border-border pt-3">
                    <strong className={settingLabelClass}>{t('settings.matchableTools')}</strong>
                    <div className="grid grid-cols-2 gap-x-5 gap-y-2.5 max-[700px]:grid-cols-1">
                      {matchableTools.map(renderTrayToolSwitch)}
                    </div>
                    {lastTrayToolLocked ? (
                      <p id={trayMatchMinHintId} className={cn('m-0', settingHintClass)}>
                        {t('settings.matchableToolsMin')}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </SettingsGroup>
          );
        case 'notifications':
          return (
            <SettingsGroup divider={false} title={t('settings.categories.notifications.title')}>
              <div className="flex flex-col gap-3">
                <ChoiceGroup
                  label={t('settings.notificationTiming')}
                  value={settings.taskNotificationMode ?? 'unfocused'}
                  options={(['off', 'always', 'unfocused'] as const).map((id) => ({
                    id,
                    label: t(`settings.taskNotificationMode.${id}`),
                  }))}
                  onChange={(taskNotificationMode) =>
                    setSettings((current) => ({ ...current, taskNotificationMode }))
                  }
                />
                <Setting label={t('settings.testNotifications')}>
                  <Button
                    variant="outline"
                    disabled={testingTaskNotification}
                    onClick={() => void sendTestTaskNotification()}
                  >
                    {testingTaskNotification ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <BellRinging data-icon="inline-start" weight="regular" />
                    )}
                    {t(
                      testingTaskNotification
                        ? 'settings.taskNotificationTesting'
                        : 'settings.testTaskNotification',
                    )}
                  </Button>
                </Setting>
              </div>
            </SettingsGroup>
          );
        case 'connections':
          return (
            <SettingsGroup divider={false} title={t('settings.ssh')}>
              <div className="flex flex-col gap-3">
                <Setting label={t('settings.sshProfiles')}>
                  <Button variant="outline" onClick={() => openManager()}>
                    <Key data-icon="inline-start" weight="regular" />
                    {t('settings.manageSSHProfiles')}
                  </Button>
                </Setting>
                <Setting
                  label={t('settings.sshKnownHosts')}
                  description={t('settings.sshKnownHostsDesc')}
                >
                  <Button variant="outline" onClick={() => setSSHKnownHostsOpen(true)}>
                    <Key data-icon="inline-start" weight="regular" />
                    {t('settings.manageSSHKnownHosts')}
                  </Button>
                </Setting>
              </div>
            </SettingsGroup>
          );
        case 'data':
          return (
            <>
              <SettingsGroup divider={false} title={t('settings.configManagement')}>
                <div className="flex flex-col gap-3">
                  <Setting label={t('settings.exportConfig')}>
                    <Button variant="outline" onClick={() => setConfigAction('export')}>
                      <DownloadSimple data-icon="inline-start" weight="regular" />
                      {t('settings.exportConfigAction')}
                    </Button>
                  </Setting>
                  <Setting label={t('settings.importConfig')}>
                    <Button variant="outline" onClick={() => setConfigAction('import')}>
                      <UploadSimple data-icon="inline-start" weight="regular" />
                      {t('settings.importConfigAction')}
                    </Button>
                  </Setting>
                  <Setting
                    label={t('settings.resetConfig')}
                    description={t('settings.resetConfigDesc')}
                  >
                    <Button variant="destructive" onClick={() => setConfigAction('reset')}>
                      <ArrowCounterClockwise data-icon="inline-start" weight="regular" />
                      {t('settings.resetConfigAction')}
                    </Button>
                  </Setting>
                </div>
              </SettingsGroup>
            </>
          );
        case 'about':
          return (
            <>
              <SettingsGroup divider={false} title={t('settings.updates')}>
                <div className="flex flex-col gap-3">
                  <Setting
                    label={t('settings.autoCheckUpdates')}
                    description={t('settings.autoCheckUpdatesDesc')}
                  >
                    <SettingSwitch
                      selected={settings.autoCheckUpdates}
                      onChange={(value) => update('autoCheckUpdates', value)}
                    />
                  </Setting>
                  <Setting
                    label={t('settings.currentVersion')}
                    description={version ? `v${version}` : undefined}
                  >
                    <Button
                      variant="outline"
                      disabled={checking}
                      onClick={() => void checkUpdates()}
                    >
                      <ArrowsClockwise data-icon="inline-start" weight="regular" />
                      {t(checking ? 'settings.checkingUpdates' : 'settings.checkUpdates')}
                    </Button>
                  </Setting>
                </div>
              </SettingsGroup>
              <SettingsGroup title={t('settings.application')}>
                <div className="flex flex-col gap-3">
                  <Setting label={t('settings.projectLink')}>
                    <Button variant="outline" onClick={() => void Browser.OpenURL(GITHUB_REPO_URL)}>
                      <ArrowSquareOut data-icon="inline-start" weight="regular" />
                      {t('settings.openProject')}
                    </Button>
                  </Setting>
                  <Setting label={t('settings.quit')}>
                    <Button variant="outline" onClick={() => setConfirmQuit(true)}>
                      <Power data-icon="inline-start" weight="regular" />
                      {t('settings.quitAction')}
                    </Button>
                  </Setting>
                </div>
              </SettingsGroup>
            </>
          );
      }
    })();
    return (
      <TabsContent value={activeCategory} className="h-full min-h-0 min-w-0">
        <ScrollArea
          className="h-full min-h-0 min-w-0 [padding-inline-end:var(--overlay-scrollbar-size)]"
          options={{ overflow: { x: 'hidden' } }}
        >
          <div className="min-w-0 max-w-[820px] px-1 pb-4">
            {categoryContent}
          </div>
        </ScrollArea>
      </TabsContent>
    );
  };

  return (
    <div className="h-full min-h-0">
      <ToolLayout>
        <ToolLayoutContent className="px-0">
          <Tabs
            orientation="vertical"
            value={category}
            onValueChange={(value) => setCategory(value as SettingsCategory)}
            className="grid h-full min-h-0 min-w-0 grid-cols-[180px_minmax(0,1fr)] gap-6 max-[700px]:block"
          >
            <TabsList className="hidden w-full min-[701px]:flex">
              {categoryOptions.map((option) => (
                <TabsTrigger
                  key={option.id}
                  value={option.id}
                  className="h-8 justify-start px-2.5 text-xs"
                >
                  {option.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="flex h-full min-h-0 min-w-0 flex-col">
              <div className="mb-3 min-[701px]:hidden">
                <Select
                  value={category}
                  onValueChange={(value) => value && setCategory(value as SettingsCategory)}
                  items={categoryOptions.map(({ id, label }) => ({ value: id, label }))}
                >
                  <SelectTrigger
                    id="settings-category"
                    className="w-full"
                    aria-label={t('settings.categorySelector')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {categoryOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <div className="min-h-0 min-w-0 flex-1">{renderCategoryPanel(category)}</div>
            </div>
          </Tabs>
        </ToolLayoutContent>
      </ToolLayout>
      <SSHKnownHostsDialog open={sshKnownHostsOpen} onOpenChange={setSSHKnownHostsOpen} />
      <ConfirmDialog
        open={configAction !== null}
        onOpenChange={(open) => !configBusy && !open && setConfigAction(null)}
        title={t(
          configAction === 'export'
            ? 'settings.exportConfigTitle'
            : configAction === 'import'
              ? 'settings.importConfigTitle'
              : 'settings.resetConfigTitle',
        )}
        description={t(
          configAction === 'export'
            ? 'settings.exportConfigWarning'
            : configAction === 'import'
              ? 'settings.importConfigWarning'
              : 'settings.resetConfigWarning',
        )}
        confirmLabel={t(
          configAction === 'export'
            ? 'settings.exportConfig'
            : configAction === 'import'
              ? 'settings.importConfig'
              : 'settings.resetConfig',
        )}
        destructive={configAction === 'reset'}
        busy={configBusy}
        onConfirm={() => void runConfigAction()}
      />
      <ConfirmDialog
        open={disableToolId !== null}
        onOpenChange={(open) => {
          if (!open) setDisableToolId(null);
        }}
        title={t('settings.disableToolTitle', {
          name: disableToolId ? t(`tools.${disableToolId}.name`) : '',
        })}
        description={t('settings.disableToolDescription', {
          name: disableToolId ? t(`tools.${disableToolId}.name`) : '',
          total: disableToolId ? (toolTabCounts[disableToolId] ?? 0) : 0,
        })}
        confirmLabel={t('settings.disableToolConfirm')}
        destructive
        onConfirm={() => {
          if (!disableToolId) return;
          onCloseToolTabs(disableToolId);
          setToolEnabled(disableToolId, false);
          setDisableToolId(null);
        }}
      />
      <ConfirmDialog
        open={confirmQuit}
        onOpenChange={(open) => {
          if (!open) setConfirmQuit(false);
        }}
        title={t('quitDialog.title')}
        description={t('quitDialog.body')}
        confirmLabel={t('quitDialog.confirm')}
        cancelLabel={t('quitDialog.cancel')}
        busy={quitting}
        onConfirm={() => void quitApp()}
      />
    </div>
  );
}
