import { File, UploadSimple, Warning, XCircle } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StartFileUpload } from '../../../bindings/tinkerkit/fileservice';
import type { FileTaskSnapshot } from '../../../bindings/tinkerkit/models';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { ScrollArea } from '../ui/scroll-area';
import { Spinner } from '../ui/spinner';
import { basename, errorMessage } from './model';

export function UploadDialog({
  open,
  paths,
  initialTarget,
  sourceID,
  sourceUsable,
  onClose,
  onStarted,
}: {
  open: boolean;
  paths: string[];
  initialTarget: string;
  sourceID: string;
  sourceUsable: boolean;
  onClose: () => void;
  onStarted: (snapshot: FileTaskSnapshot) => void;
}) {
  const { t } = useTranslation();
  const [target, setTarget] = useState(initialTarget);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [allowOverwrite, setAllowOverwrite] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTarget(initialTarget);
    setError('');
    setAllowOverwrite(false);
  }, [initialTarget, open, paths]);

  const confirmUpload = async () => {
    if (!sourceUsable || paths.length === 0 || starting || !allowOverwrite) return;
    setStarting(true);
    setError('');
    try {
      const snapshot = await StartFileUpload(sourceID, paths, target);
      onStarted(snapshot);
      onClose();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!starting && !nextOpen) {
          setError('');
          setAllowOverwrite(false);
          onClose();
        }
      }}
    >
      <DialogContent className="flex w-[min(520px,calc(100vw-32px))] max-w-none flex-col gap-5 sm:max-w-none">
        <DialogHeader>
          <DialogTitle className="text-base">{t('sshFilesTool.uploadTitle')}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          id="ssh-upload-form"
          onSubmit={(event) => {
            event.preventDefault();
            void confirmUpload();
          }}
        >
          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t('sshFilesTool.uploadItems', { count: paths.length })}
            </span>
            <ScrollArea
              id="ssh-upload-items"
              className="max-h-32 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs"
            >
              {paths.map((item) => (
                <div key={item} className="flex min-w-0 items-center gap-2 py-1">
                  <File size={14} className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate" title={item}>
                    {basename(item)}
                  </span>
                </div>
              ))}
            </ScrollArea>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ssh-upload-target">{t('sshFilesTool.targetPath')}</Label>
            <Input
              id="ssh-upload-target"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              className="font-mono text-xs"
              disabled={starting}
            />
            <p className="m-0 text-xs leading-5 text-muted-foreground">
              {t('sshFilesTool.uploadTargetHint')}
            </p>
          </div>
          {error ? (
            <div
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              role="alert"
            >
              <XCircle className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">
                {t('sshFilesTool.uploadFailed')}: {error}
              </span>
            </div>
          ) : null}
          <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
            <Warning size={16} weight="regular" className="mt-0.5 shrink-0" />
            <div className="grid min-w-0 gap-2">
              <p className="m-0 leading-5">{t('sshFilesTool.uploadOverwriteWarning')}</p>
              <label className="flex min-w-0 items-center gap-2 text-foreground">
                <Checkbox
                  id="ssh-upload-allow-overwrite"
                  checked={allowOverwrite}
                  disabled={starting}
                  onCheckedChange={(checked) => setAllowOverwrite(checked === true)}
                />
                <span className="min-w-0 leading-5">
                  {t('sshFilesTool.uploadOverwriteConfirm')}
                </span>
              </label>
            </div>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={starting} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="ssh-upload-form"
            disabled={starting || !sourceUsable || paths.length === 0 || !allowOverwrite}
          >
            {starting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <UploadSimple weight="regular" data-icon="inline-start" size={14} />
            )}
            {t('sshFilesTool.startUpload')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
