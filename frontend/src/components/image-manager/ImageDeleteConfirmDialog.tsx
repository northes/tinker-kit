import { Copy, Trash } from '@phosphor-icons/react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../ConfirmDialog';
import { Button } from '../ui/button';
import { ScrollArea } from '../ui/scroll-area';
import type { imageDeletePreview } from './delete-selection';
import type { ConfirmState } from './model';

export interface ImageDeleteConfirmDialogProps {
  confirm: ConfirmState;
  setConfirm: Dispatch<SetStateAction<ConfirmState>>;
  busy: 'push' | 'tag' | 'delete' | null;
  sourceConfigKey: string;
  deletePreview: ReturnType<typeof imageDeletePreview>;
  unnamed: string;
  onConfirm: () => void;
  onCopyDigest: (digest: string) => Promise<void>;
  onCopyTag: (tag: string) => Promise<void>;
  onExcludeTag: (tag: string) => void;
}

export function ImageDeleteConfirmDialog({
  confirm,
  setConfirm,
  busy,
  sourceConfigKey,
  deletePreview,
  unnamed,
  onConfirm,
  onCopyDigest,
  onCopyTag,
  onExcludeTag,
}: ImageDeleteConfirmDialogProps) {
  const { t } = useTranslation();

  return (
    <ConfirmDialog
      open={confirm !== null}
      onOpenChange={(open) => {
        if (!open) setConfirm(null);
      }}
      title={t('imageManagerTool.deleteConfirmTitle')}
      confirmLabel={t('imageManagerTool.confirm')}
      cancelLabel={t('imageManagerTool.cancel')}
      destructive
      busy={busy !== null}
      onConfirm={onConfirm}
    >
      {confirm?.type === 'delete' ? (
        <div className="flex min-w-0 flex-col gap-3">
          {confirm.sourceKind === 'registry' ? (
            <div className="grid gap-1.5">
              <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                {t('imageManagerTool.registryDeleteMode')}
              </div>
              <div className="flex w-fit flex-wrap gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={confirm.deleteManifest ? 'secondary' : 'ghost'}
                  disabled={busy !== null}
                  onClick={() =>
                    setConfirm((current) =>
                      current?.type === 'delete' ? { ...current, deleteManifest: true } : current,
                    )
                  }
                >
                  {t('imageManagerTool.registryDeleteModeManifest')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={!confirm.deleteManifest ? 'secondary' : 'ghost'}
                  disabled={busy !== null}
                  onClick={() =>
                    setConfirm((current) =>
                      current?.type === 'delete'
                        ? { ...current, deleteManifest: false }
                        : current,
                    )
                  }
                >
                  {t('imageManagerTool.registryDeleteModeTag')}
                </Button>
              </div>
            </div>
          ) : null}
          <p className="m-0">
            {confirm.sourceKind === 'registry'
              ? confirm.deleteManifest
                ? t('imageManagerTool.registryDeleteConfirmSummary')
                : t('imageManagerTool.registryDeleteTagSummary')
              : deletePreview.targets.length > 1
                ? t('imageManagerTool.deleteConfirmManyBody', {
                    count: deletePreview.targets.length,
                  })
                : t('imageManagerTool.deleteConfirmBody', {
                    name: confirm.items[0]?.name || unnamed,
                  })}
          </p>
          <div className="min-w-0 rounded-md border border-border bg-muted/40 px-3 py-2">
            {deletePreview.digests.length > 0 ? (
              <div className="space-y-1.5">
                {deletePreview.digests.map((digest) => (
                  <div key={digest} className="flex min-w-0 items-start gap-2">
                    <code className="min-w-0 flex-1 break-all font-mono text-xs leading-5 text-foreground">
                      {digest}
                    </code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="flex-none"
                      title={t('imageManagerTool.copyDigest')}
                      aria-label={t('imageManagerTool.copyDigest')}
                      onClick={() => void onCopyDigest(digest)}
                    >
                      <Copy weight="regular" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="m-0 mt-2 text-xs text-muted-foreground">
                {t('imageManagerTool.registryDeleteDigestPending')}
              </p>
            )}
          </div>
          {deletePreview.tags.length > 0 ? (
            <div className="min-w-0">
              <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                {t('imageManagerTool.registryDeleteTags')}
              </div>
              <ScrollArea
                className="mt-1.5 max-h-32 min-w-0 pr-1"
                options={{ overflow: { x: 'hidden' } }}
              >
                <div className="flex flex-wrap gap-1.5">
                  {deletePreview.tags.map((tag) => (
                    <div
                      key={tag}
                      className="group/delete-tag relative inline-flex min-w-0 max-w-full"
                    >
                      <button
                        type="button"
                        className="inline-flex min-w-0 max-w-full items-start gap-1.5 rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-left text-foreground outline-none transition-colors group-hover/delete-tag:bg-muted group-focus-within/delete-tag:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        title={t('imageManagerTool.copyTag')}
                        aria-label={t('imageManagerTool.copyTag')}
                        onClick={() => void onCopyTag(tag)}
                      >
                        <Copy
                          size={13}
                          weight="regular"
                          className="mt-0.5 shrink-0"
                          aria-hidden="true"
                        />
                        <code className="min-w-0 break-all font-mono text-xs leading-5">
                          {tag}
                        </code>
                      </button>
                      <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center rounded-r-md bg-linear-to-r from-transparent via-muted to-muted pl-6 pr-0.5 opacity-0 group-hover/delete-tag:opacity-100 group-focus-within/delete-tag:opacity-100 [@media(pointer:coarse)]:opacity-100">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="group/delete-tag-remove pointer-events-auto"
                          disabled={busy !== null || confirm.sourceConfigKey !== sourceConfigKey}
                          title={t('imageManagerTool.deselectTag', { tag })}
                          aria-label={t('imageManagerTool.deselectTag', { tag })}
                          onClick={(event) => {
                            event.stopPropagation();
                            onExcludeTag(tag);
                          }}
                        >
                          <Trash
                            size={14}
                            weight="regular"
                            className="opacity-60 group-hover/delete-tag-remove:opacity-80 group-focus-visible/delete-tag-remove:opacity-80"
                            aria-hidden="true"
                          />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>
          ) : null}
          {confirm.sourceKind === 'registry' ? (
            <p className="m-0 text-xs text-muted-foreground">
              {confirm.deleteManifest
                ? t('imageManagerTool.registryDeleteGCHint')
                : t('imageManagerTool.registryDeleteTagRepushHint')}
            </p>
          ) : null}
        </div>
      ) : null}
    </ConfirmDialog>
  );
}
