import { useState } from 'react';
import { Key } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { SSHKnownHostsDialog } from '../SSHKnownHostsDialog';
import { useSSHProfiles } from '../SSHProfileManagerDialog';
import { Button } from '../ui/button';
import { Setting, SettingsGroup } from './SettingsControls';

/** 连接设置面板：SSH 凭据管理与已知主机管理。 */
export function ConnectionsSettings() {
  const { t } = useTranslation();
  const { openManager } = useSSHProfiles();
  const [sshKnownHostsOpen, setSSHKnownHostsOpen] = useState(false);

  return (
    <>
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
      <SSHKnownHostsDialog open={sshKnownHostsOpen} onOpenChange={setSSHKnownHostsOpen} />
    </>
  );
}
