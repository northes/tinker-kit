import { useTranslation } from 'react-i18next';
import type { ServiceTarget } from '../../../bindings/tinkerkit/models';
import { isLocalSource, sourceLabel } from '../../lib/local-source';
import { SSHProfileFormField } from '../SSHProfileFormField';
import { TargetHostManagerDialog, upsertManagerItem } from '../TargetHostManagerDialog';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { LOCAL_TARGET } from './model';

type SSHProfileRef = { id: string; name: string };

type ServiceTargetDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: ServiceTarget[];
  activeTargetID: string;
  profiles: readonly SSHProfileRef[];
  saving: boolean;
  onSave: (nextTargets: ServiceTarget[]) => Promise<void>;
  t: ReturnType<typeof useTranslation>['t'];
};

export function ServiceTargetDialog({
  open,
  onOpenChange,
  targets,
  activeTargetID,
  profiles,
  saving,
  onSave,
  t,
}: ServiceTargetDialogProps) {
  return (
    <TargetHostManagerDialog<ServiceTarget, ServiceTarget>
      open={open}
      onOpenChange={onOpenChange}
      items={targets.length ? targets : [LOCAL_TARGET]}
      itemKey={(item) => item.id}
      itemName={(item) => sourceLabel(item, t('serviceManagerTool.localTarget'))}
      activeKey={activeTargetID}
      itemDisabled={isLocalSource}
      createDraft={() =>
        ({ id: '', name: '', kind: 'ssh', sshProfileID: profiles[0]?.id ?? '' }) as ServiceTarget
      }
      toDraft={(item) => ({ ...item })}
      commitDraft={(draft, previous) => {
        const profile = profiles.find((item) => item.id === draft.sshProfileID);
        if (!profile) return t('serviceManagerTool.sshProfileRequired');
        const next = {
          id: `ssh:${profile.id}`,
          name: draft.name.trim() || profile.name,
          kind: 'ssh',
          sshProfileID: profile.id,
        } as ServiceTarget;
        return upsertManagerItem(previous, next, (item) => item.id, draft.id || undefined);
      }}
      saveItems={onSave}
      saving={saving}
      renderMeta={(item) =>
        item.id === 'local' || item.kind === 'local' ? (
          <span>{t('serviceManagerTool.localTarget')}</span>
        ) : (
          <>
            <span>{t('serviceManagerTool.targetKindSsh')}</span>
            {!profiles.some((profile) => profile.id === item.sshProfileID) ? (
              <Badge variant="destructive">{t('serviceManagerTool.sshProfileMissing')}</Badge>
            ) : null}
          </>
        )
      }
      renderForm={({ draft, setDraft }) => (
        <>
          <div className="grid gap-1.5">
            <Label>{t('serviceManagerTool.targetName')}</Label>
            <Input
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label>{t('serviceManagerTool.targetSSHProfile')}</Label>
            <SSHProfileFormField
              value={draft.sshProfileID ?? ''}
              onSelect={(profile) =>
                setDraft({
                  ...draft,
                  sshProfileID: profile?.id ?? '',
                  name: draft.name.trim() || profile?.name || draft.name,
                })
              }
              placeholder={t('serviceManagerTool.selectSSHProfile')}
            />
          </div>
        </>
      )}
      strings={{
        title: t('serviceManagerTool.manageTargetsTitle'),
        edit: t('serviceManagerTool.editTarget'),
        remove: t('serviceManagerTool.removeTarget'),
        dragItem: (name) => t('sidebar.dragTool', { name }),
        empty: t('serviceManagerTool.targetHostsEmpty'),
        emptyHint: t('serviceManagerTool.targetHostsEmptyHint'),
        save: t('common.save'),
        back: t('common.cancel'),
        discardTitle: t('serviceManagerTool.discardTargetsTitle'),
        discardDescription: t('serviceManagerTool.discardTargetsDescription'),
        discardConfirm: t('serviceManagerTool.discardTargetsConfirm'),
        removeTitle: t('serviceManagerTool.removeTargetTitle'),
        removeDescription: (name) => t('serviceManagerTool.removeTargetBody', { name }),
        formTitle: (editing) =>
          editing ? t('serviceManagerTool.editTarget') : t('serviceManagerTool.addTarget'),
      }}
    />
  );
}
