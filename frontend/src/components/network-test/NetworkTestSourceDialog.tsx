import { useTranslation } from 'react-i18next';
import type { NetworkTestSource } from '../../../bindings/tinkerkit/models';
import { isLocalSource, sourceLabel } from '../../lib/local-source';
import { ToolHeaderField } from '../shared';
import { SSHProfileFormField } from '../SSHProfileFormField';
import { TargetHostManagerDialog, upsertManagerItem } from '../TargetHostManagerDialog';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';

export function NetworkTestSourceDialog({
  open,
  onOpenChange,
  sources,
  effectiveSourceID,
  profiles,
  saving,
  onSaveSources,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: NetworkTestSource[];
  effectiveSourceID: string;
  profiles: readonly { id: string; name: string }[];
  saving: boolean;
  onSaveSources: (nextSources: NetworkTestSource[]) => Promise<void>;
}) {
  const { t } = useTranslation();

  return (
    <TargetHostManagerDialog<NetworkTestSource, NetworkTestSource>
      open={open}
      onOpenChange={onOpenChange}
      items={sources}
      itemKey={(item) => item.id}
      itemName={(item) => sourceLabel(item, t('networkTestTool.source.local'))}
      activeKey={effectiveSourceID}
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
        if (!profile) return t('networkTestTool.source.sshProfileRequired');
        const next: NetworkTestSource = {
          id: draft.id || `network-test:${crypto.randomUUID()}`,
          name: draft.name.trim() || profile.name,
          kind: 'ssh',
          sshProfileID: profile.id,
        };
        return upsertManagerItem(previous, next, (item) => item.id, draft.id || undefined);
      }}
      saveItems={onSaveSources}
      saving={saving}
      renderMeta={(item) =>
        item.id === 'local' || item.kind === 'local' ? (
          <span>{t('networkTestTool.source.local')}</span>
        ) : (
          <>
            <span>{t('networkTestTool.source.kindSSH')}</span>
            {!profiles.some((profile) => profile.id === item.sshProfileID) ? (
              <Badge variant="destructive">{t('networkTestTool.source.profileMissing')}</Badge>
            ) : null}
          </>
        )
      }
      renderForm={({ draft, setDraft }) => (
        <>
          <ToolHeaderField label={t('networkTestTool.source.name')}>
            <Input
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              placeholder={t('networkTestTool.source.namePlaceholder')}
            />
          </ToolHeaderField>
          <ToolHeaderField label={t('networkTestTool.source.sshProfile')}>
            <SSHProfileFormField
              value={draft.sshProfileID}
              onSelect={(profile) =>
                setDraft({
                  ...draft,
                  sshProfileID: profile?.id ?? '',
                  name: draft.name.trim() || profile?.name || draft.name,
                })
              }
              placeholder={t('networkTestTool.source.selectSSHProfile')}
            />
          </ToolHeaderField>
        </>
      )}
      strings={{
        title: t('networkTestTool.source.managerTitle'),
        edit: t('networkTestTool.source.edit'),
        remove: t('networkTestTool.source.remove'),
        dragItem: (name) => t('sidebar.dragTool', { name }),
        empty: t('networkTestTool.source.empty'),
        emptyHint: t('networkTestTool.source.emptyHint'),
        save: t('common.save'),
        back: t('common.cancel'),
        discardTitle: t('networkTestTool.source.discardTitle'),
        discardDescription: t('networkTestTool.source.discardDescription'),
        discardConfirm: t('networkTestTool.source.discardConfirm'),
        removeTitle: t('networkTestTool.source.removeConfirmTitle'),
        removeDescription: (name) =>
          t('networkTestTool.source.removeConfirmDescription', { name }),
        formTitle: (editing) =>
          t(editing ? 'networkTestTool.source.edit' : 'networkTestTool.source.add'),
      }}
    />
  );
}
