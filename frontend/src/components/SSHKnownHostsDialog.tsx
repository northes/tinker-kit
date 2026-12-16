import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowsClockwise,
  Copy,
  DotsThreeOutlineVertical,
  PencilSimple,
  Trash,
} from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import {
  DeleteSSHKnownHost,
  GetSSHKnownHosts,
  UpdateSSHKnownHost,
} from '../../bindings/tinkerkit/configservice';
import type { SSHKnownHost } from '../../bindings/tinkerkit/models';
import { formatBackendError } from '../lib/backend-error';
import {
  sshKnownHostAddress,
  sshKnownHostFingerprintShort,
} from '../lib/ssh-known-host-format';
import { ConfirmDialog } from './ConfirmDialog';
import { ToolActionButton, ToolSearchField } from './shared';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { ScrollArea } from './ui/scroll-area';
import { Spinner } from './ui/spinner';
import { Textarea } from './ui/textarea';
import { toast } from './ui/toast';

function settingsErrorMessage(error: unknown) {
  return formatBackendError(error);
}

export function SSHKnownHostsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<SSHKnownHost[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<SSHKnownHost | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SSHKnownHost | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const hostsID = useId();
  const publicKeyID = useId();
  const commentID = useId();
  const loadRequestRef = useRef(0);
  // 刚打开详情时的可编辑字段。脏检查不比较指纹、类型和标记。
  const editBaselineRef = useRef({ hosts: '', publicKey: '', comment: '' });
  const reload = useCallback(() => {
    const requestID = loadRequestRef.current + 1;
    loadRequestRef.current = requestID;
    setLoading(true);
    setError('');
    void GetSSHKnownHosts()
      .then((next) => {
        if (requestID === loadRequestRef.current) setEntries(next ?? []);
      })
      .catch((reason) => {
        if (requestID === loadRequestRef.current) {
          setError(settingsErrorMessage(reason) || t('settings.sshKnownHostsLoadFailed'));
        }
      })
      .finally(() => {
        if (requestID === loadRequestRef.current) setLoading(false);
      });
  }, [t]);

  useEffect(() => {
    if (!open) {
      loadRequestRef.current += 1;
      setLoading(false);
      setEditing(null);
      setDiscardOpen(false);
      setDeleteTarget(null);
      setDeleteError('');
      setError('');
      setSearchQuery('');
      return;
    }
    reload();
  }, [open, reload]);

  const handleOpenChange = (next: boolean) => {
    if (!next && (saving || deleting)) return;
    if (!next) {
      setEditing(null);
      setDiscardOpen(false);
      setDeleteTarget(null);
      setDeleteError('');
      setError('');
      setSearchQuery('');
    }
    onOpenChange(next);
  };
  const save = async () => {
    if (!editing || saving) return;
    const targetID = editing.id;
    setSaving(true);
    setError('');
    try {
      const updated = await UpdateSSHKnownHost(editing);
      setEntries((current) => current.map((entry) => (entry.id === targetID ? updated : entry)));
      setEditing(null);
    } catch (reason) {
      setError(settingsErrorMessage(reason) || t('settings.sshKnownHostsSaveFailed'));
    } finally {
      setSaving(false);
    }
  };
  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await DeleteSSHKnownHost(target.id);
      setDeleteTarget(null);
      reload();
    } catch (reason) {
      setDeleteError(settingsErrorMessage(reason) || t('settings.sshKnownHostsDeleteFailed'));
    } finally {
      setDeleting(false);
    }
  };
  const canSave = Boolean(editing?.hosts.trim() && editing.publicKey.trim());
  const copyFingerprint = async (fingerprint: string) => {
    const short = sshKnownHostFingerprintShort(fingerprint);
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(fingerprint);
    } catch {
      // 失败分支直接返回，避免紧接着再弹一次成功提示。
      toast.add({ title: t('toast.copyFailed'), type: 'error' });
      return;
    }
    toast.add({ title: t('toast.copied', { value: short }) });
  };
  const startKnownHostEdit = (entry: SSHKnownHost) => {
    editBaselineRef.current = {
      hosts: entry.hosts,
      publicKey: entry.publicKey,
      comment: entry.comment ?? '',
    };
    setError('');
    setEditing({ ...entry });
  };
  const knownHostDirty = (entry: SSHKnownHost) => {
    const baseline = editBaselineRef.current;
    return (
      entry.hosts !== baseline.hosts ||
      entry.publicKey !== baseline.publicKey ||
      (entry.comment ?? '') !== baseline.comment
    );
  };
  const requestKnownHostBack = () => {
    if (!editing || saving) return;
    if (knownHostDirty(editing)) {
      setDiscardOpen(true);
      return;
    }
    setError('');
    setEditing(null);
  };
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredEntries = normalizedQuery
    ? entries.filter((entry) => {
        const needles = [
          entry.hosts,
          sshKnownHostAddress(entry.hosts),
          entry.keyType,
          entry.comment,
          entry.fingerprint,
        ];
        return needles.some(
          (value) => value && value.toLowerCase().includes(normalizedQuery),
        );
      })
    : entries;
  const showKnownHostsList = !loading && !error && entries.length > 0;

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="flex h-[min(720px,calc(100dvh-32px))] max-h-[min(720px,calc(100dvh-32px))] w-[min(640px,calc(100vw-32px))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
          <DialogHeader className="flex-none border-b border-border px-6 py-5">
            <DialogTitle className="text-base">
              {t(editing ? 'settings.sshKnownHostsEditTitle' : 'settings.sshKnownHostsTitle')}
            </DialogTitle>
          </DialogHeader>
          {showKnownHostsList && !editing ? (
            // 搜索固定在滚动区之外：放在滚动内容里做 sticky 会在 OverlayScrollbars 视口中移位。
            <div className="flex-none px-6 pt-4 pb-3">
              <ToolSearchField
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder={t('sshProfiles.searchPlaceholder')}
                ariaLabel={t('settings.sshKnownHostsSearchLabel')}
              />
            </div>
          ) : null}
          <ScrollArea
            edgeOverlay
            className="min-h-0 flex-1 px-6"
          >
            {editing ? (
              <div className="py-5">
              <form
                className="grid gap-4"
                id="ssh-known-hosts-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canSave && !saving) void save();
                }}
              >
                {error ? (
                  <p className="m-0 text-xs text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}
                <div className="grid gap-1.5">
                  <Label htmlFor={hostsID}>{t('settings.sshKnownHostsHosts')}</Label>
                  <Input
                    id={hostsID}
                    value={editing.hosts}
                    disabled={saving}
                    onChange={(event) => {
                      setError('');
                      setEditing((current) =>
                        current ? { ...current, hosts: event.target.value } : current,
                      );
                    }}
                  />
                  <p className="m-0 text-xs leading-5 text-muted-foreground">
                    {t('settings.sshKnownHostsHostsHint')}
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={publicKeyID}>{t('settings.sshKnownHostsPublicKey')}</Label>
                  <Textarea
                    id={publicKeyID}
                    className="min-h-28 font-mono text-xs"
                    value={editing.publicKey}
                    disabled={saving}
                    onChange={(event) => {
                      setError('');
                      setEditing((current) =>
                        current ? { ...current, publicKey: event.target.value } : current,
                      );
                    }}
                  />
                </div>
                <div className="grid gap-1.5">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      {t('settings.sshKnownHostsFingerprint')}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('common.copy')}
                      title={t('common.copy')}
                      onClick={() => void copyFingerprint(editing.fingerprint)}
                    >
                      <Copy data-icon="inline-start" weight="regular" />
                      {t('common.copy')}
                    </Button>
                  </div>
                  <code className="break-all rounded-md border bg-muted/30 px-2 py-1 text-xs">
                    {editing.fingerprint}
                  </code>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={commentID}>{t('settings.sshKnownHostsComment')}</Label>
                  <Input
                    id={commentID}
                    value={editing.comment}
                    disabled={saving}
                    onChange={(event) => {
                      setError('');
                      setEditing((current) =>
                        current ? { ...current, comment: event.target.value } : current,
                      );
                    }}
                  />
                </div>
              </form>
              </div>
            ) : loading ? (
              <div className="flex min-h-32 flex-col items-center justify-center gap-2 py-5 text-center text-xs leading-5 text-muted-foreground">
                <Spinner className="size-6 text-primary motion-reduce:animate-none" />
                <span>{t('settings.sshKnownHostsLoading')}</span>
              </div>
            ) : error ? (
              <div className="flex min-h-32 flex-col items-center justify-center gap-3 py-5 text-center">
                <p className="m-0 text-xs text-destructive" role="alert">
                  {error}
                </p>
                <ToolActionButton
                  variant="secondary"
                  icon={ArrowsClockwise}
                  label={t('settings.sshKnownHostsRetry')}
                  onPress={reload}
                />
              </div>
            ) : entries.length === 0 ? (
              <div className="flex min-h-32 flex-col items-center justify-center gap-1.5 py-5 text-center">
                <p className="m-0 text-sm font-medium text-foreground">
                  {t('settings.sshKnownHostsEmpty')}
                </p>
                <p className="m-0 text-xs leading-5 text-muted-foreground">
                  {t('settings.sshKnownHostsEmptyHint')}
                </p>
              </div>
            ) : (
              <div className="flex flex-col pt-1 pb-5">
                {normalizedQuery && filteredEntries.length === 0 ? (
                  <div className="border-y border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                    {t('settings.sshKnownHostsSearchEmpty')}
                  </div>
                ) : (
                  <ul className="m-0 list-none p-0">
                    {filteredEntries.map((entry, index) => {
                      const address = sshKnownHostAddress(entry.hosts);
                      return (
                        <li
                          key={entry.id}
                          className={cn(
                            'flex min-w-0 items-start gap-3 rounded-md px-3 py-2.5 hover:bg-accent max-[560px]:flex-col',
                            index % 2 === 1 && 'bg-muted/30',
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                              <code className="min-w-0 break-all text-xs font-medium text-foreground">
                                {address}
                              </code>
                              <Badge variant="outline">{entry.keyType}</Badge>
                              {entry.marker ? (
                                <Badge variant="outline">{entry.marker}</Badge>
                              ) : null}
                            </div>
                            <code className="mt-1 block select-text break-all font-mono text-xs text-foreground">
                              {entry.fingerprint}
                            </code>
                            {entry.comment ? (
                              <p className="m-0 mt-1 break-words text-xs leading-5 text-muted-foreground">
                                {entry.comment}
                              </p>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-1 max-[560px]:w-full max-[560px]:justify-end">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t('settings.sshKnownHostsEditTitle')}
                              title={t('settings.sshKnownHostsEditTitle')}
                              onClick={() => startKnownHostEdit(entry)}
                            >
                              <PencilSimple weight="regular" />
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    className="text-muted-foreground"
                                    aria-label={t('sshProfiles.moreActions')}
                                  />
                                }
                              >
                                <DotsThreeOutlineVertical weight="regular" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="min-w-48">
                                <DropdownMenuGroup>
                                  <DropdownMenuItem
                                    onClick={() => void copyFingerprint(entry.fingerprint)}
                                  >
                                    <Copy data-icon="inline-start" weight="regular" />
                                    {t('common.copy')}
                                  </DropdownMenuItem>
                                </DropdownMenuGroup>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() => {
                                    setDeleteError('');
                                    setDeleteTarget(entry);
                                  }}
                                >
                                  <Trash data-icon="inline-start" weight="regular" />
                                  {t('settings.sshKnownHostsDelete')}
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </ScrollArea>
          <DialogFooter className="mx-0 mb-0 flex-none rounded-b-xl px-6 py-4">
            {editing ? (
              <>
                <Button variant="outline" disabled={saving} onClick={requestKnownHostBack}>
                  {t('sshProfiles.back')}
                </Button>
                <Button type="submit" form="ssh-known-hosts-form" disabled={saving || !canSave}>
                  {saving ? <Spinner data-icon="inline-start" /> : null}
                  {t('common.save')}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => handleOpenChange(false)}>
                {t('common.close')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setDeleteTarget(null);
            setDeleteError('');
          }
        }}
        title={t('settings.sshKnownHostsDeleteTitle')}
        description={
          deleteTarget ? t('settings.sshKnownHostsDeleteDesc', { hosts: deleteTarget.hosts }) : null
        }
        error={deleteError}
        confirmLabel={t('settings.sshKnownHostsDeleteConfirm')}
        destructive
        busy={deleting}
        onConfirm={() => void confirmDelete()}
      />
      <ConfirmDialog
        open={discardOpen}
        onOpenChange={(next) => {
          if (!next && !saving) setDiscardOpen(false);
        }}
        title={t('settings.sshKnownHostsDiscardTitle')}
        description={t('settings.sshKnownHostsDiscardDescription')}
        confirmLabel={t('settings.sshKnownHostsDiscardConfirm')}
        destructive
        busy={saving}
        onConfirm={() => {
          setDiscardOpen(false);
          setError('');
          setEditing(null);
        }}
      />
    </>
  );
}
