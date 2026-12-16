import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../ConfirmDialog';
import { Button } from '../ui/button';
import { ScrollArea } from '../ui/scroll-area';
import { Spinner } from '../ui/spinner';
import type { OperationConflictState } from './model';

export function OperationConflictDialog({
  conflict,
  running,
  error,
  onCancel,
  onResolve,
}: {
  conflict: OperationConflictState;
  running: boolean;
  error: string;
  onCancel: () => void;
  onResolve: (policy: 'overwrite' | 'keep-both') => void;
}) {
  const { t } = useTranslation();

  return (
    <ConfirmDialog
      open={conflict !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={t('sshFilesTool.operationConflictTitle')}
      descriptionClassName="grid gap-2 text-xs leading-5"
      confirmLabel={t('sshFilesTool.overwrite')}
      cancelLabel={t('common.cancel')}
      destructive
      busy={running}
      error={error ? `${t('sshFilesTool.operationFailed')}: ${error}` : undefined}
      onConfirm={() => onResolve('overwrite')}
      extraActions={
        <Button
          variant="outline"
          disabled={running || conflict === null}
          onClick={() => onResolve('keep-both')}
        >
          {running ? <Spinner data-icon="inline-start" /> : null}
          {t('sshFilesTool.keepBoth')}
        </Button>
      }
    >
      <p className="m-0">
        {t('sshFilesTool.operationConflictDesc', {
          count: conflict?.conflicts.length ?? 0,
        })}
      </p>
      <ScrollArea className="w-full max-h-40 overscroll-contain rounded-md border border-border bg-muted/20 p-2">
        <ul className="m-0 list-none space-y-1 font-mono text-[11px]">
          {conflict?.conflicts.map((path) => (
            <li key={path} className="w-full break-all">
              {path}
            </li>
          ))}
        </ul>
      </ScrollArea>
      <p className="m-0 text-[10px] leading-4 text-muted-foreground">
        {t('sshFilesTool.operationConflictKeepHint')}
      </p>
    </ConfirmDialog>
  );
}

export function DeleteConfirmDialog({
  paths,
  running,
  error,
  onClose,
  onConfirm,
}: {
  paths: string[] | null;
  running: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();

  return (
    <ConfirmDialog
      open={paths !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('sshFilesTool.deleteTitle')}
      descriptionClassName="grid gap-2"
      error={error ? `${t('sshFilesTool.operationFailed')}: ${error}` : null}
      confirmLabel={t('sshFilesTool.deleteAction')}
      destructive
      busy={running}
      onConfirm={onConfirm}
    >
      <p className="m-0">{t('sshFilesTool.deleteDesc', { count: paths?.length ?? 0 })}</p>
      <ScrollArea className="w-full max-h-40 overscroll-contain">
        <ol className="m-0 list-none space-y-1 font-mono text-[11px]">
          {paths?.map((path, index) => (
            <li
              key={`${path}-${index}`}
              className="flex w-full min-w-0 items-start gap-2 rounded-md border border-border/60 bg-background/60 px-2 py-1.5"
            >
              <span className="shrink-0 text-muted-foreground">{index + 1}.</span>
              <span className="min-w-0 flex-1 break-all">{path}</span>
            </li>
          ))}
        </ol>
      </ScrollArea>
    </ConfirmDialog>
  );
}
