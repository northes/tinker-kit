import { useState } from 'react';
import { ArrowCounterClockwise, DownloadSimple, UploadSimple } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { ExportConfig, ImportConfig, ResetConfig } from '../../../bindings/tinkerkit/configservice';
import type { Config as Settings } from '../../../bindings/tinkerkit/models';
import { formatBackendError } from '../../lib/backend-error';
import { ConfirmDialog } from '../ConfirmDialog';
import { Button } from '../ui/button';
import { toast } from '../ui/toast';
import { Setting, SettingsGroup } from './SettingsControls';

/** 数据与配置管理面板：导出、导入与重置配置。 */
export function DataSettings({ onConfigReplaced }: { onConfigReplaced: (config: Settings) => void }) {
  const { t } = useTranslation();
  const [configAction, setConfigAction] = useState<'export' | 'import' | 'reset' | null>(null);
  const [configBusy, setConfigBusy] = useState(false);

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
          <Setting label={t('settings.resetConfig')} description={t('settings.resetConfigDesc')}>
            <Button variant="destructive" onClick={() => setConfigAction('reset')}>
              <ArrowCounterClockwise data-icon="inline-start" weight="regular" />
              {t('settings.resetConfigAction')}
            </Button>
          </Setting>
        </div>
      </SettingsGroup>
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
    </>
  );
}
