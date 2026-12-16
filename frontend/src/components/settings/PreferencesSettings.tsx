import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { IsAutostartEnabled, SetAutostart } from '../../../bindings/tinkerkit/configservice';
import type { Config as Settings } from '../../../bindings/tinkerkit/models';
import { resolveSidebarTools } from '../../app/navigation';
import { ToolOrderList } from '../../app/ToolOrderList';
import i18n, { SUPPORTED_LANGUAGES } from '../../i18n';
import { formatBackendError } from '../../lib/backend-error';
import { EDITOR_FONT_SIZES } from '../../settings-options';
import { ConfirmDialog } from '../ConfirmDialog';
import type { ToolId } from '../shared';
import { toast } from '../ui/toast';
import { ChoiceGroup, Setting, SettingsGroup, SettingSwitch } from './SettingsControls';
import type { ToolDefinition } from './constants';

/** 偏好设置面板：语言、编辑器字号、开机自启与侧边栏工具排序。 */
export function PreferencesSettings({
  settings,
  setSettings,
  tools,
  toolTabCounts,
  onCloseToolTabs,
}: {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  tools: ToolDefinition[];
  toolTabCounts: Record<string, number>;
  onCloseToolTabs: (id: ToolId) => void;
}) {
  const { t } = useTranslation();
  const [disableToolId, setDisableToolId] = useState<ToolId | null>(null);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartLoading, setAutostartLoading] = useState(true);
  const [autostartSaving, setAutostartSaving] = useState(false);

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

  const setLanguage = (code: string) => {
    setSettings((current) => ({ ...current, language: code }));
    i18n.changeLanguage(code);
  };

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

  const fontSizeOptions = EDITOR_FONT_SIZES.map((size) => ({
    id: size,
    label: `${size}px`,
  }));
  const languageOptions = SUPPORTED_LANGUAGES.map((language) => ({
    id: language.code,
    label: t(language.labelKey),
  }));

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
          onChange={(sidebarTools) => setSettings((current) => ({ ...current, sidebarTools }))}
          onRequestDisable={requestDisableTool}
        />
      </SettingsGroup>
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
    </>
  );
}
