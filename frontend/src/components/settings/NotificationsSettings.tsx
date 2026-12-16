import { useState, type Dispatch, type SetStateAction } from 'react';
import { BellRinging } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import type { Config as Settings } from '../../../bindings/tinkerkit/models';
import {
  IsAvailable as IsTaskNotificationAvailable,
  RequestAuthorization as RequestTaskNotificationAuthorization,
  Send as SendTaskNotification,
} from '../../../bindings/tinkerkit/tasknotificationservice';
import { showTaskNotificationPermissionDialog } from '../../lib/task-notification-feedback';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { toast } from '../ui/toast';
import { ChoiceGroup, Setting, SettingsGroup } from './SettingsControls';

/** 任务通知设置面板：通知触发时机与测试通知发送。 */
export function NotificationsSettings({
  settings,
  setSettings,
}: {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
}) {
  const { t } = useTranslation();
  const [testingTaskNotification, setTestingTaskNotification] = useState(false);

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
}
