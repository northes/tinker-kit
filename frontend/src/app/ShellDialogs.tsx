import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

export type SSHHostKeyPrompt = {
  id: string;
  address: string;
  fingerprint: string;
  knownFingerprints: string[];
  changed: boolean;
};

export function parseSSHHostKeyPrompt(value: unknown): SSHHostKeyPrompt | null {
  if (!value || typeof value !== 'object') return null;
  const prompt = value as Record<string, unknown>;
  if (
    typeof prompt.id !== 'string' ||
    typeof prompt.address !== 'string' ||
    typeof prompt.fingerprint !== 'string' ||
    !prompt.id ||
    !prompt.address ||
    !prompt.fingerprint
  )
    return null;
  return {
    id: prompt.id,
    address: prompt.address,
    fingerprint: prompt.fingerprint,
    knownFingerprints: Array.isArray(prompt.knownFingerprints)
      ? prompt.knownFingerprints.filter((item): item is string => typeof item === 'string')
      : [],
    changed: prompt.changed === true,
  };
}

export function RenameWorkspaceTabDialog({
  initialTitle,
  placeholder,
  onSubmit,
  onClose,
}: {
  initialTitle: string;
  placeholder: string;
  onSubmit: (title: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initialTitle);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('workspaceTabs.renameTitle')}</DialogTitle>
          <DialogDescription>{t('workspaceTabs.renameHint')}</DialogDescription>
        </DialogHeader>
        <form
          id="workspace-tab-rename-form"
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = title.trim();
            onSubmit(trimmed ? trimmed : null);
          }}
        >
          <Label htmlFor="workspace-tab-rename">{t('workspaceTabs.renameLabel')}</Label>
          <Input
            id="workspace-tab-rename"
            value={title}
            placeholder={placeholder}
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="workspace-tab-rename-form">
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SSHHostKeyDialog({
  prompt,
  onRespond,
}: {
  prompt: SSHHostKeyPrompt | null;
  onRespond: (accepted: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={prompt !== null}
      onOpenChange={(open) => {
        if (!open) onRespond(false);
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t('sshHostKeyDialog.title')}</DialogTitle>
          {prompt ? (
            <DialogDescription render={<div />} className="space-y-3">
              <p className="m-0">
                {t(
                  prompt.changed
                    ? 'sshHostKeyDialog.changedDescription'
                    : 'sshHostKeyDialog.unknownDescription',
                  { address: prompt.address },
                )}
              </p>
              {prompt.knownFingerprints.length > 0 ? (
                <div className="grid gap-1.5">
                  <span className="text-xs font-medium text-foreground">
                    {t('sshHostKeyDialog.knownFingerprints')}
                  </span>
                  {prompt.knownFingerprints.map((fingerprint) => (
                    <code
                      key={fingerprint}
                      className="break-all rounded-md border bg-muted/30 px-2 py-1 text-xs"
                    >
                      {fingerprint}
                    </code>
                  ))}
                </div>
              ) : null}
              <div className="grid gap-1.5">
                <span className="text-xs font-medium text-foreground">
                  {t('sshHostKeyDialog.currentFingerprint')}
                </span>
                <code className="break-all rounded-md border bg-muted/30 px-2 py-1 text-xs">
                  {prompt.fingerprint}
                </code>
              </div>
              <p className="m-0 text-xs">{t('sshHostKeyDialog.verifyHint')}</p>
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t('sshHostKeyDialog.cancel')}
          </DialogClose>
          <Button onClick={() => onRespond(true)}>
            {t(prompt?.changed ? 'sshHostKeyDialog.update' : 'sshHostKeyDialog.trust')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
