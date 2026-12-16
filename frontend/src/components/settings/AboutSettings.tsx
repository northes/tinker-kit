import { useEffect, useState } from 'react';
import { ArrowSquareOut, ArrowsClockwise, Power } from '@phosphor-icons/react';
import { Browser } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import type { Config as Settings } from '../../../bindings/tinkerkit/models';
import { CheckForUpdates, GetCurrentVersion } from '../../../bindings/tinkerkit/updateservice';
import { formatBackendError } from '../../lib/backend-error';
import { GITHUB_REPO_URL } from '../../repositoryUrl';
import { Button } from '../ui/button';
import { toast } from '../ui/toast';
import { Setting, SettingsGroup, SettingSwitch } from './SettingsControls';
import type { BooleanSettingKey } from './constants';

/** 关于与更新面板：自动更新检查、当前版本、项目主页与退出应用。 */
export function AboutSettings({
  settings,
  onUpdateBoolean,
  onRequestQuit,
}: {
  settings: Settings;
  onUpdateBoolean: (key: BooleanSettingKey, value: boolean) => void;
  onRequestQuit: () => void;
}) {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const [version, setVersion] = useState('');

  useEffect(() => {
    void GetCurrentVersion().then(setVersion);
  }, []);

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
              onChange={(value) => onUpdateBoolean('autoCheckUpdates', value)}
            />
          </Setting>
          <Setting
            label={t('settings.currentVersion')}
            description={version ? `v${version}` : undefined}
          >
            <Button variant="outline" disabled={checking} onClick={() => void checkUpdates()}>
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
            <Button variant="outline" onClick={onRequestQuit}>
              <Power data-icon="inline-start" weight="regular" />
              {t('settings.quitAction')}
            </Button>
          </Setting>
        </div>
      </SettingsGroup>
    </>
  );
}
