import { useTranslation } from 'react-i18next';
import type { PortSource } from '../../../bindings/tinkerkit/models';
import { isLocalSource, sourceLabel } from '../../lib/local-source';
import { SSHProfileFormField } from '../SSHProfileFormField';
import { useSSHProfiles } from '../SSHProfileManagerDialog';
import { TargetHostManagerDialog, upsertManagerItem } from '../TargetHostManagerDialog';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

type ForwardSourceManagerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: PortSource[];
  activeKey?: string;
  savingSources: boolean;
  onSaveSources: (next: PortSource[]) => Promise<void>;
};

// 端口转发 SSH 来源管理弹窗。
export function ForwardSourceManagerDialog({
  open,
  onOpenChange,
  sources,
  activeKey,
  savingSources,
  onSaveSources,
}: ForwardSourceManagerDialogProps) {
  const { t } = useTranslation();
  const { profiles } = useSSHProfiles();

  return (
    <TargetHostManagerDialog<PortSource, PortSource>
      open={open}
      onOpenChange={onOpenChange}
      items={sources}
      itemKey={(item) => item.id}
      itemName={(item) => sourceLabel(item, t('portTool.localMachine'))}
      activeKey={activeKey}
      itemDisabled={isLocalSource}
      createDraft={() => ({
        id: '',
        name: '',
        kind: 'ssh',
        sshProfileID: profiles[0]?.id ?? '',
      })}
      toDraft={(item) => ({ ...item })}
      commitDraft={(draft, previous) => {
        const profile = profiles.find((item) => item.id === draft.sshProfileID);
        if (!profile) return t('portTool.sshProfileRequired');
        const next: PortSource = {
          id: draft.id || `forward:${crypto.randomUUID()}`,
          name: draft.name.trim() || profile.name,
          kind: 'ssh',
          sshProfileID: profile.id,
        };
        return upsertManagerItem(previous, next, (item) => item.id, draft.id || undefined);
      }}
      saveItems={onSaveSources}
      saving={savingSources}
      renderMeta={(item) =>
        isLocalSource(item) ? (
          <span>{t('portTool.localMachine')}</span>
        ) : (
          <>
            <span>{t('portTool.sourceKindSsh')}</span>
            {!profiles.some((profile) => profile.id === item.sshProfileID) ? (
              <Badge variant="destructive">{t('portTool.sshProfileMissing')}</Badge>
            ) : null}
          </>
        )
      }
      renderForm={({ draft, setDraft }) => (
        <>
          <div className="grid gap-1.5">
            <Label>{t('portTool.sourceName')}</Label>
            <Input
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label>{t('portTool.sshProfile')}</Label>
            <SSHProfileFormField
              value={draft.sshProfileID ?? ''}
              onSelect={(profile) =>
                setDraft({
                  ...draft,
                  sshProfileID: profile?.id ?? '',
                  name: draft.name.trim() || profile?.name || draft.name,
                })
              }
              placeholder={t('portTool.selectSSHProfile')}
            />
          </div>
        </>
      )}
      strings={{
        title: t('portTool.manageSourcesTitle'),
        edit: t('portTool.editSource'),
        remove: t('portTool.removeSource'),
        dragItem: (name) => t('sidebar.dragTool', { name }),
        empty: t('portTool.sourceHostsEmpty'),
        emptyHint: t('portTool.sourceHostsEmptyHint'),
        save: t('common.save'),
        back: t('common.cancel'),
        discardTitle: t('portTool.discardSourcesTitle'),
        discardDescription: t('portTool.discardSourcesDescription'),
        discardConfirm: t('portTool.discardSourcesConfirm'),
        removeTitle: t('portTool.removeSourceConfirmTitle'),
        removeDescription: (name) => t('portTool.removeSourceConfirmBody', { name }),
        formTitle: (editing) => (editing ? t('portTool.editSource') : t('portTool.addSource')),
      }}
    />
  );
}
