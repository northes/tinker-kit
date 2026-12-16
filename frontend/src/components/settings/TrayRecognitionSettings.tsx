import { useId, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { Config as Settings } from '../../../bindings/tinkerkit/models';
import type { ToolId } from '../shared';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Setting, SettingsGroup, SettingSwitch } from './SettingsControls';
import {
  DIFF_CLIPBOARD_TARGET_MODES,
  settingHintClass,
  settingLabelClass,
  TRAY_MATCHABLE_TOOLS,
  trayMatchToolSet,
  type BooleanSettingKey,
  type DiffClipboardTargetMode,
  type ToolDefinition,
} from './constants';

/** 托盘识别设置面板：总开关、可匹配工具列表与 diff 剪贴板目标模式。 */
export function TrayRecognitionSettings({
  settings,
  setSettings,
  tools,
  onUpdateBoolean,
}: {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  tools: ToolDefinition[];
  onUpdateBoolean: (key: BooleanSettingKey, value: boolean) => void;
}) {
  const { t } = useTranslation();
  const trayMatchMinHintId = useId();

  const matchableTools = tools.filter((tool) => TRAY_MATCHABLE_TOOLS.includes(tool.id));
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

  const diffTargetMode = DIFF_CLIPBOARD_TARGET_MODES.includes(
    settings.diffClipboardTargetMode as DiffClipboardTargetMode,
  )
    ? (settings.diffClipboardTargetMode as DiffClipboardTargetMode)
    : 'alternate';

  const diffTargetOptions = DIFF_CLIPBOARD_TARGET_MODES.map((value) => ({
    value,
    label: t(`diffTool.targets.${value}`),
  }));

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

  return (
    <SettingsGroup divider={false} title={t('settings.trayRecognition')}>
      <div className="flex flex-col gap-3">
        <Setting description={t('settings.trayRecognitionEnabledDesc')}>
          <SettingSwitch
            selected={settings.trayMatchEnabled}
            onChange={(value) => onUpdateBoolean('trayMatchEnabled', value)}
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
}
