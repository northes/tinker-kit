import { useTranslation } from 'react-i18next';
import type { SSHProfile } from '../../../bindings/tinkerkit/models';
import { SSHProfileFormField } from '../SSHProfileFormField';
import { TargetHostManagerDialog, upsertManagerItem } from '../TargetHostManagerDialog';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { emptyFileSource, normalizeRemotePath, type ManagedFileSource } from './model';

export function FileSourceManagerDialog({
  open,
  onOpenChange,
  sources,
  profiles,
  sourceID,
  saving,
  onSaveSources,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: ManagedFileSource[];
  profiles: SSHProfile[];
  sourceID: string;
  saving: boolean;
  onSaveSources: (next: ManagedFileSource[]) => Promise<void>;
}) {
  const { t } = useTranslation();

  return (
    <TargetHostManagerDialog<ManagedFileSource, ManagedFileSource>
      open={open}
      onOpenChange={onOpenChange}
      items={sources}
      itemKey={(item) => item.id}
      itemName={(item) =>
        item.name.trim() ||
        profiles.find((profile) => profile.id === item.sshProfileID)?.name ||
        t('sshFilesTool.sourceName')
      }
      activeKey={sourceID}
      createDraft={() => emptyFileSource(profiles[0]?.id ?? '')}
      toDraft={(item) => ({ ...item })}
      commitDraft={(draft, previous) => {
        const profile = profiles.find((item) => item.id === draft.sshProfileID);
        if (!draft.sshProfileID || !profile) return t('sshFilesTool.sourceNeedsSSHProfile');
        const next = {
          ...draft,
          id: draft.id || crypto.randomUUID(),
          name: draft.name.trim() || profile.name,
        };
        return upsertManagerItem(previous, next, (item) => item.id, draft.id || undefined);
      }}
      saveItems={onSaveSources}
      saving={saving}
      renderMeta={(item) => {
        const linkedProfile = profiles.find((candidate) => candidate.id === item.sshProfileID);
        return (
          <>
            <span className="truncate">
              {linkedProfile?.name || t('sshFilesTool.sshProfileMissing')}
            </span>
            {!linkedProfile ? (
              <Badge variant="destructive" className="shrink-0">
                {t('sshFilesTool.sshProfileMissing')}
              </Badge>
            ) : null}
            <span aria-hidden="true">·</span>
            <span className="truncate font-mono">
              {item.defaultPath.trim()
                ? normalizeRemotePath(item.defaultPath)
                : t('sshFilesTool.remoteHome')}
            </span>
          </>
        );
      }}
      renderForm={({ draft, setDraft }) => {
        const linkedProfile = profiles.find((item) => item.id === draft.sshProfileID);
        const jumpName = linkedProfile?.jumpProfileID
          ? (profiles.find((item) => item.id === linkedProfile.jumpProfileID)?.name ??
            t('sshProfiles.jumpMissing'))
          : '';
        const connectionHint = linkedProfile
          ? `${linkedProfile.username ? `${linkedProfile.username}@` : ''}${linkedProfile.host}:${linkedProfile.port || 22}${jumpName ? ` · ${t('sshProfiles.jumpVia', { name: jumpName })}` : ''}`
          : t('sshFilesTool.sshProfileMissing');
        return (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor="ssh-source-name" className="text-xs text-muted-foreground">
                {t('sshFilesTool.sourceName')}
              </Label>
              <Input
                id="ssh-source-name"
                value={draft.name}
                placeholder={linkedProfile?.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ssh-source-profile" className="text-xs text-muted-foreground">
                {t('sshFilesTool.selectSSHProfile')}
              </Label>
              <SSHProfileFormField
                id="ssh-source-profile"
                value={draft.sshProfileID}
                onSelect={(profile) =>
                  setDraft({
                    ...draft,
                    sshProfileID: profile?.id ?? '',
                    name: draft.name.trim() || profile?.name || draft.name,
                  })
                }
                placeholder={t('sshFilesTool.selectSSHProfile')}
              />
              <p className="m-0 text-[10px] leading-4 text-muted-foreground">{connectionHint}</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ssh-source-default-path" className="text-xs text-muted-foreground">
                {t('sshFilesTool.defaultPath')}
              </Label>
              <Input
                id="ssh-source-default-path"
                value={draft.defaultPath}
                placeholder={t('sshFilesTool.remoteHome')}
                onChange={(event) => setDraft({ ...draft, defaultPath: event.target.value })}
                className="font-mono text-xs"
              />
              <p className="m-0 text-[10px] leading-4 text-muted-foreground">
                {t('sshFilesTool.sourceHint')}
              </p>
            </div>
          </>
        );
      }}
      strings={{
        title: t('sshFilesTool.manageTitle'),
        edit: t('sshFilesTool.editSource'),
        remove: t('sshFilesTool.removeSourceAction'),
        dragItem: (name) => t('sidebar.dragTool', { name }),
        empty: t('sshFilesTool.empty'),
        emptyHint: t('sshFilesTool.emptyHint'),
        save: t('common.save'),
        back: t('sshFilesTool.backToList'),
        discardTitle: t('sshFilesTool.discardManageTitle'),
        discardDescription: t('sshFilesTool.discardManageConfirm'),
        discardConfirm: t('sshFilesTool.discardManageAction'),
        removeTitle: t('sshFilesTool.removeSourceTitle'),
        removeDescription: (name) => t('sshFilesTool.removeSourceConfirm', { name }),
        formTitle: (editing) =>
          editing ? t('sshFilesTool.editSourceTitle') : t('sshFilesTool.newSourceTitle'),
      }}
    />
  );
}
