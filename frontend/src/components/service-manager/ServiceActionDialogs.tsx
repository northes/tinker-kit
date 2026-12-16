import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { DockerContainer, ServiceResourceRef } from '../../../bindings/tinkerkit/internal/servicemanager/models';
import { ConfirmDialog } from '../ConfirmDialog';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Label } from '../ui/label';
import { ScrollArea } from '../ui/scroll-area';
import { resourceKey, statusVariant, type PickedMember } from './model';

export type PendingServiceAction = {
  resource: ServiceResourceRef;
  action: string;
  targetID: string;
};

export type PendingUnpick = {
  members: PickedMember[];
  name: string;
  all: boolean;
};

export type UpdateDialogState = {
  resource: ServiceResourceRef;
  targetID: string;
};

export type PickDialogState = {
  resource: ServiceResourceRef;
  targetID: string;
  containers: DockerContainer[];
};

type ServiceActionDialogsProps = {
  pendingAction: PendingServiceAction | null;
  onClosePendingAction: () => void;
  onConfirmPendingAction: () => void;
  busy: string;
  pendingUnpick: PendingUnpick | null;
  onClosePendingUnpick: () => void;
  onConfirmUnpick: () => void;
  unpicking: boolean;
  updateDialog: UpdateDialogState | null;
  onCloseUpdateDialog: () => void;
  onPerformUpdate: (targetID: string, resource: ServiceResourceRef, action: string) => void;
  pickDialog: PickDialogState | null;
  onClosePickDialog: () => void;
  pickSelection: Set<string>;
  onTogglePickContainer: (id: string, checked: boolean) => void;
  onConfirmPickSelection: () => void;
  t: ReturnType<typeof useTranslation>['t'];
};

export function ServiceActionDialogs({
  pendingAction,
  onClosePendingAction,
  onConfirmPendingAction,
  busy,
  pendingUnpick,
  onClosePendingUnpick,
  onConfirmUnpick,
  unpicking,
  updateDialog,
  onCloseUpdateDialog,
  onPerformUpdate,
  pickDialog,
  onClosePickDialog,
  pickSelection,
  onTogglePickContainer,
  onConfirmPickSelection,
  t,
}: ServiceActionDialogsProps) {
  return (
    <>
      <ConfirmDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) onClosePendingAction();
        }}
        title={pendingAction ? t(`serviceManagerTool.actions.${pendingAction.action}`) : ''}
        description={
          pendingAction
            ? t('serviceManagerTool.confirmAction', {
                action: t(`serviceManagerTool.actions.${pendingAction.action}`),
                name: pendingAction.resource.name || pendingAction.resource.id,
              })
            : ''
        }
        confirmLabel={pendingAction ? t(`serviceManagerTool.actions.${pendingAction.action}`) : ''}
        destructive
        busy={
          pendingAction !== null &&
          busy ===
            `${pendingAction.targetID}|${resourceKey(pendingAction.resource)}:${pendingAction.action}`
        }
        onConfirm={onConfirmPendingAction}
      />
      <ConfirmDialog
        open={pendingUnpick !== null}
        onOpenChange={(open) => {
          if (!open) onClosePendingUnpick();
        }}
        title={t(
          pendingUnpick?.all
            ? 'serviceManagerTool.unpickAllTitle'
            : 'serviceManagerTool.unpickTitle',
        )}
        description={
          pendingUnpick?.all
            ? t('serviceManagerTool.unpickAllConfirm', {
                total: pendingUnpick.members.length,
              })
            : t('serviceManagerTool.unpickConfirm', {
                name: pendingUnpick?.name ?? '',
              })
        }
        confirmLabel={t(
          pendingUnpick?.all ? 'serviceManagerTool.unpickAll' : 'serviceManagerTool.unpick',
        )}
        destructive
        busy={unpicking}
        onConfirm={onConfirmUnpick}
      />
      <Dialog open={updateDialog !== null} onOpenChange={(open) => !open && onCloseUpdateDialog()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('serviceManagerTool.updateTitle')}</DialogTitle>
            <DialogDescription>
              {t('serviceManagerTool.updateDescription', {
                name: updateDialog?.resource.name || updateDialog?.resource.id || '',
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={onCloseUpdateDialog}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="outline"
              disabled={busy !== ''}
              onClick={() => {
                const pending = updateDialog;
                onCloseUpdateDialog();
                if (pending) onPerformUpdate(pending.targetID, pending.resource, 'update-pull');
              }}
            >
              {t('serviceManagerTool.pullOnly')}
            </Button>
            <Button
              disabled={busy !== ''}
              onClick={() => {
                const pending = updateDialog;
                onCloseUpdateDialog();
                if (pending) onPerformUpdate(pending.targetID, pending.resource, 'update-start');
              }}
            >
              {t('serviceManagerTool.pullAndStart')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={pickDialog !== null}
        onOpenChange={(open) => {
          if (!open) onClosePickDialog();
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col sm:max-w-md">
          <DialogHeader className="flex-none">
            <DialogTitle>{t('serviceManagerTool.pickSelectTitle')}</DialogTitle>
            <DialogDescription>
              {pickDialog
                ? t('serviceManagerTool.pickSelectDesc', {
                    name: pickDialog.resource.name || pickDialog.resource.id,
                  })
                : ''}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea
            className="min-h-0 flex-1 overscroll-contain [padding-inline-end:var(--overlay-scrollbar-size)]"
            edgeOverlay
          >
            <div>
              {(pickDialog?.containers ?? []).map((container, index) => (
                <Label
                  key={container.id}
                  htmlFor={`pick-container-${container.id}`}
                  className={cn(
                    'cursor-pointer gap-2 rounded-md px-3 py-2 font-normal hover:bg-accent',
                    index % 2 === 1 && 'bg-muted/30',
                  )}
                >
                  <Checkbox
                    id={`pick-container-${container.id}`}
                    checked={pickSelection.has(container.id)}
                    onCheckedChange={(checked) =>
                      onTogglePickContainer(container.id, checked === true)
                    }
                  />
                  <span className="min-w-0 flex-1 truncate">{container.name || container.id}</span>
                  <Badge variant={statusVariant(container.status)}>{container.status || '—'}</Badge>
                </Label>
              ))}
            </div>
          </ScrollArea>
          <DialogFooter className="flex-none">
            <Button variant="outline" onClick={onClosePickDialog}>
              {t('common.cancel')}
            </Button>
            <Button disabled={pickSelection.size === 0} onClick={onConfirmPickSelection}>
              {t('serviceManagerTool.pick')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
