import { CancelError } from '@wailsio/runtime';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ServiceActionRequest,
  ServiceInventory,
} from '../../../bindings/tinkerkit/models';
import type { ServiceResourceRef } from '../../../bindings/tinkerkit/internal/servicemanager/models';
import {
  GetServiceInventory,
  PerformServiceAction,
} from '../../../bindings/tinkerkit/servicemanagerservice';
import { formatBackendError } from '../../lib/backend-error';
import { sendSystemNotification } from '../../lib/task-notification-feedback';
import { toast } from '../ui/toast';
import { resourceKey } from './model';
import type { PendingServiceAction, UpdateDialogState } from './ServiceActionDialogs';

type UseServiceActionsOptions = {
  targetID: string;
  view: 'resource' | 'picked';
  taskNotificationMode?: string;
  loadInventory: (nextTarget?: string, refreshDetails?: boolean) => Promise<void>;
  onPickedInventoryUpdated: (target: string, inventory: ServiceInventory) => void;
  t: ReturnType<typeof useTranslation>['t'];
};

export function useServiceActions({
  targetID,
  view,
  taskNotificationMode,
  loadInventory,
  onPickedInventoryUpdated,
  t,
}: UseServiceActionsOptions) {
  const [busy, setBusy] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingServiceAction | null>(null);
  const [updateDialog, setUpdateDialog] = useState<UpdateDialogState | null>(null);
  const actionRequest = useRef<ReturnType<typeof PerformServiceAction> | null>(null);

  const performAction = async (target: string, resource: ServiceResourceRef, action: string) => {
    const key = `${target}|${resourceKey(resource)}:${action}`;
    const actionLabel = t(
      `serviceManagerTool.actions.${action.startsWith('update-') ? 'update' : action}`,
    );
    const resourceLabel = resource.name || resource.id;
    setBusy(key);
    const request = PerformServiceAction({
      targetID: target,
      resource,
      action,
    } as ServiceActionRequest);
    actionRequest.current = request;
    const notifyRestart = (
      outcome: 'succeeded' | 'failed' | 'partial',
      detail?: string,
      totals?: { successTotal: number; failedTotal: number },
    ) => {
      if (action !== 'restart') return;
      const title = t(
        outcome === 'succeeded'
          ? 'serviceManagerTool.notificationSucceeded'
          : outcome === 'partial'
            ? 'serviceManagerTool.notificationPartial'
            : 'serviceManagerTool.notificationFailed',
      );
      const trimmed = detail?.trim();
      const body =
        outcome === 'partial' && totals
          ? t('serviceManagerTool.notificationPartialBody', {
              resource: resourceLabel,
              successTotal: totals.successTotal,
              failedTotal: totals.failedTotal,
            })
          : trimmed
            ? t('serviceManagerTool.notificationDetailBody', {
                resource: resourceLabel,
                detail: trimmed,
              })
            : t('serviceManagerTool.notificationBody', { resource: resourceLabel });
      sendSystemNotification({
        mode: taskNotificationMode,
        id: `service-restart:${target}:${resource.id}:${Date.now()}`,
        title,
        body,
      });
    };
    const refreshAfterAction = async () => {
      if (target === targetID) await loadInventory(target, view !== 'picked');
      if (view === 'picked') {
        const updated = await GetServiceInventory(target);
        onPickedInventoryUpdated(target, updated);
      }
    };
    try {
      const result = await request;
      const failed = result.failed ?? [];
      const succeeded = result.succeeded ?? [];
      if (failed.length) {
        const partial = succeeded.length > 0;
        const detail = failed.map((item) => formatBackendError(item.error)).join('；');
        toast.add({
          title: partial
            ? t('serviceManagerTool.actionPartialFailed', {
                action: actionLabel,
                resource: resourceLabel,
                successTotal: succeeded.length,
                failedTotal: failed.length,
              })
            : t('serviceManagerTool.actionFailed', {
                action: actionLabel,
                resource: resourceLabel,
              }),
          description: detail,
          type: partial ? 'warning' : 'error',
        });
        notifyRestart(
          partial ? 'partial' : 'failed',
          detail,
          partial ? { successTotal: succeeded.length, failedTotal: failed.length } : undefined,
        );
      } else {
        toast.add({
          title: t('serviceManagerTool.actionSucceeded', {
            action: actionLabel,
            resource: resourceLabel,
          }),
          type: 'success',
        });
        notifyRestart('succeeded');
      }
      await refreshAfterAction();
    } catch (error) {
      if (error instanceof CancelError) {
        toast.add({
          title: t('serviceManagerTool.actionCanceled'),
          description: t('serviceManagerTool.actionCanceledHint', { resource: resourceLabel }),
          type: 'info',
        });
        await refreshAfterAction();
        return;
      }
      const detail = formatBackendError(error);
      toast.add({
        title: t('serviceManagerTool.actionFailed', {
          action: actionLabel,
          resource: resourceLabel,
        }),
        description: detail,
        type: 'error',
      });
      notifyRestart('failed', detail);
    } finally {
      if (actionRequest.current === request) actionRequest.current = null;
      setBusy('');
    }
  };

  const act = (target: string, resource: ServiceResourceRef, action: string) => {
    if (action === 'update') {
      setUpdateDialog({ resource, targetID: target });
      return;
    }
    if (action === 'delete' || action.startsWith('disable')) {
      setPendingAction({ resource, action, targetID: target });
      return;
    }
    void performAction(target, resource, action);
  };

  const confirmPendingAction = async () => {
    const pending = pendingAction;
    if (!pending) return;
    await performAction(pending.targetID, pending.resource, pending.action);
    setPendingAction(null);
  };

  const cancelAction = () => {
    const request = actionRequest.current;
    if (!request) return;
    actionRequest.current = null;
    void request.cancel();
  };

  return {
    busy,
    pendingAction,
    setPendingAction,
    updateDialog,
    setUpdateDialog,
    act,
    performAction,
    confirmPendingAction,
    cancelAction,
  };
}
