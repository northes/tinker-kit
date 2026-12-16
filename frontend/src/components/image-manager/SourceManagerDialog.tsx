import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ValidateImageSource } from '../../../bindings/tinkerkit/configservice';
import { TestImageSourceConnectionSteps } from '../../../bindings/tinkerkit/imageservice';
import type { ConnectionTestStep, ImageSource, SSHProfile } from '../../../bindings/tinkerkit/models';
import { SSHProfileFormField } from '../SSHProfileFormField';
import { TargetHostManagerDialog, upsertManagerItem } from '../TargetHostManagerDialog';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { ImageConnectionTestPanel, sourceDraftSignature } from './ConnectionTestPanel';
import {
  bindingSource,
  errorMessage,
  isLocalSource,
  parseRegistryRepositories,
  sourceDisplayName,
  sourceMissingSSHProfile,
  type ManagedImageSource,
  type SourceDraft,
} from './model';

const REGISTRY_TRANSPORTS = ['tls', 'tlsSkipVerify', 'tlsCustomCA', 'plaintext'] as const;

const REGISTRY_TRANSPORT_LABELS = {
  tls: 'imageManagerTool.registryTransportTLS',
  tlsSkipVerify: 'imageManagerTool.registryTransportSkipVerify',
  tlsCustomCA: 'imageManagerTool.registryTransportCustomCA',
  plaintext: 'imageManagerTool.registryTransportPlaintext',
} as const;

// 地址还空着或解析不了时不提示；能解析才对照传输模式。
function registryTransportSchemeMismatch(
  registryURL: string | undefined,
  transport: (typeof REGISTRY_TRANSPORTS)[number],
) {
  const raw = registryURL?.trim() ?? '';
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const expected = transport === 'plaintext' ? 'http:' : 'https:';
  if (parsed.protocol === expected) return null;
  return transport === 'plaintext' ? 'http' : 'https';
}

function RegistryTransportFields({
  draft,
  setDraft,
}: {
  draft: SourceDraft;
  setDraft: (draft: SourceDraft) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const transport = (
    REGISTRY_TRANSPORTS.includes(draft.registryTransport as (typeof REGISTRY_TRANSPORTS)[number])
      ? draft.registryTransport
      : 'tls'
  ) as (typeof REGISTRY_TRANSPORTS)[number];
  const schemeMismatch = registryTransportSchemeMismatch(draft.registryURL, transport);
  return (
    <div className="grid gap-1.5">
      <Label id={labelId}>{t('imageManagerTool.registryTransport')}</Label>
      <div role="radiogroup" aria-labelledby={labelId} className="flex w-fit flex-wrap gap-1">
        {REGISTRY_TRANSPORTS.map((option) => (
          <Button
            key={option}
            type="button"
            size="sm"
            role="radio"
            variant={transport === option ? 'secondary' : 'ghost'}
            aria-checked={transport === option}
            onClick={() => setDraft({ ...draft, registryTransport: option })}
          >
            {t(REGISTRY_TRANSPORT_LABELS[option])}
          </Button>
        ))}
      </div>
      {schemeMismatch === 'http' ? (
        <p className="m-0 text-xs text-warning-foreground">
          {t('imageManagerTool.registryTransportSchemeHTTP')}
        </p>
      ) : null}
      {schemeMismatch === 'https' ? (
        <p className="m-0 text-xs text-warning-foreground">
          {t('imageManagerTool.registryTransportSchemeHTTPS')}
        </p>
      ) : null}
      {transport === 'plaintext' ? (
        <p className="m-0 text-xs text-warning-foreground">
          {t('imageManagerTool.registryTransportPlaintextRisk')}
        </p>
      ) : null}
      {transport === 'tlsSkipVerify' ? (
        <p className="m-0 text-xs text-warning-foreground">
          {t('imageManagerTool.registryTransportSkipVerifyRisk')}
        </p>
      ) : null}
      {transport === 'tlsCustomCA' ? (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="registry-ca-path">{t('imageManagerTool.registryCAPath')}</Label>
            <Input
              id="registry-ca-path"
              value={draft.registryCAPath ?? ''}
              placeholder={t('imageManagerTool.registryCAPathPlaceholder')}
              onChange={(event) => setDraft({ ...draft, registryCAPath: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="registry-ca-pem">{t('imageManagerTool.registryCAPEM')}</Label>
            <Textarea
              id="registry-ca-pem"
              className="max-h-40 overflow-y-auto font-mono"
              value={draft.registryCAPEM ?? ''}
              placeholder={t('imageManagerTool.registryCAPEMPlaceholder')}
              spellCheck={false}
              onChange={(event) => setDraft({ ...draft, registryCAPEM: event.target.value })}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}

function sourceCandidate(draft: SourceDraft, id?: string) {
  const kind = draft.kind as 'ssh' | 'registry';
  const registryRepositories =
    draft.registryRepositoriesText !== undefined
      ? parseRegistryRepositories(draft.registryRepositoriesText)
      : draft.registryRepositories;
  return bindingSource({
    ...draft,
    id: id || draft.id?.trim() || `${kind}:connection-test`,
    kind,
    name: draft.name?.trim() ?? '',
    sshProfileID: draft.sshProfileID?.trim() ?? '',
    registryRepositories,
  } as ManagedImageSource);
}

export interface SourceManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: ImageSource[];
  activeSourceId: string;
  profiles: SSHProfile[];
  savingSources: boolean;
  saveManagedSources: (managed: ImageSource[]) => Promise<void>;
}

export function SourceManagerDialog({
  open,
  onOpenChange,
  sources,
  activeSourceId,
  profiles,
  savingSources,
  saveManagedSources,
}: SourceManagerDialogProps) {
  const { t } = useTranslation();
  const [connectionTest, setConnectionTest] = useState<{
    signature: string;
    running: boolean;
    canceled: boolean;
    steps: ConnectionTestStep[];
  } | null>(null);
  const connectionTestCall = useRef<{ cancel?: () => void } | null>(null);
  const testingSource = connectionTest?.running ?? false;

  // 关闭来源管理弹窗时清空测试结果，下次打开不展示上一次的结论。
  useEffect(() => {
    if (!open) setConnectionTest(null);
  }, [open]);

  // 测试连接不落盘：用当前草稿探测，结果按步展示在表单内的面板里，任一字段变化即失效。
  const runConnectionTest = (draft: SourceDraft) => {
    const signature = sourceDraftSignature(draft);
    setConnectionTest({ signature, running: true, canceled: false, steps: [] });
    const settle = (steps: ConnectionTestStep[]) =>
      setConnectionTest((current) =>
        current?.signature === signature
          ? { signature, running: false, canceled: current.canceled, steps }
          : current,
      );
    const call = TestImageSourceConnectionSteps(sourceCandidate(draft));
    connectionTestCall.current = call;
    void call
      .then((steps) => settle(steps ?? []))
      .catch((error) =>
        setConnectionTest((current) => {
          if (current?.signature !== signature) return current;
          // 用户主动取消时不再把中断当成失败展示。
          if (current.canceled) return { ...current, running: false };
          return {
            signature,
            running: false,
            canceled: false,
            steps: [
              { key: 'connect', error: errorMessage(error), skipped: false },
              ...(draft.kind === 'ssh'
                ? [{ key: 'daemon', error: '', skipped: true }]
                : []),
            ],
          };
        }),
      );
  };

  // 取消只中断后端探测，已完成的步骤由后端随返回值带回。
  const cancelConnectionTest = () => {
    connectionTestCall.current?.cancel?.();
    setConnectionTest((current) =>
      current ? { ...current, canceled: true, running: false } : current,
    );
  };

  const renderConnectionTest = (draft: SourceDraft) => {
    if (!connectionTest || connectionTest.signature !== sourceDraftSignature(draft)) return null;
    return (
      <ImageConnectionTestPanel
        steps={connectionTest.steps}
        running={connectionTest.running}
        canceled={connectionTest.canceled}
      />
    );
  };

  return (
    <TargetHostManagerDialog<ImageSource, SourceDraft>
      open={open}
      onOpenChange={onOpenChange}
      items={sources}
      itemKey={(item) => item.id}
      itemName={(item) => sourceDisplayName(item, t, profiles)}
      activeKey={activeSourceId}
      itemDisabled={isLocalSource}
      createDraft={() => ({
        id: '',
        name: '',
        kind: 'ssh',
        sshProfileID: '',
        dockerCommand: '',
        sudoPassword: '',
      })}
      toDraft={(item) =>
        ({
          ...(item as ManagedImageSource),
          registryRepositoriesText: (item.registryRepositories ?? []).join('\n'),
        }) as SourceDraft
      }
      commitDraft={async (draft, previous) => {
        const kind = draft.kind as 'ssh' | 'registry';
        if (kind === 'ssh' && !draft.sshProfileID?.trim())
          return t('imageManagerTool.sshProfileRequired');
        try {
          const id = draft.id?.trim() || `${kind}:${crypto.randomUUID()}`;
          const next = await ValidateImageSource(sourceCandidate(draft, id));
          return upsertManagerItem(
            previous,
            next,
            (item) => item.id,
            draft.id?.trim() || undefined,
          );
        } catch (error) {
          return errorMessage(error) || t('imageManagerTool.sourceInvalid');
        }
      }}
      saveItems={saveManagedSources}
      saving={savingSources}
      renderMeta={(item) =>
        isLocalSource(item) ? (
          <span>{t('imageManagerTool.localSource')}</span>
        ) : (
          <>
            <span>
              {item.kind === 'registry'
                ? t('imageManagerTool.kindRegistry')
                : t('imageManagerTool.kindSsh')}
            </span>
            {sourceMissingSSHProfile(item, profiles) ? (
              <Badge variant="destructive">{t('imageManagerTool.sshProfileMissing')}</Badge>
            ) : null}
          </>
        )
      }
      renderForm={({ draft, setDraft }) => (
        <>
          <div className="grid gap-1.5">
            <Label>{t('imageManagerTool.sourceKind')}</Label>
            <div className="flex w-fit gap-1">
              <Button
                type="button"
                size="sm"
                variant={draft.kind === 'ssh' ? 'secondary' : 'ghost'}
                onClick={() =>
                  setDraft({
                    ...draft,
                    kind: 'ssh',
                    registryURL: '',
                    registryUsername: '',
                    registryPassword: '',
                    registryTransport: '',
                    registryCAPath: '',
                    registryCAPEM: '',
                    registryRepositories: [],
                    registryRepositoriesText: '',
                    dockerCommand: draft.dockerCommand ?? '',
                  })
                }
              >
                {t('imageManagerTool.kindSsh')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={draft.kind === 'registry' ? 'secondary' : 'ghost'}
                onClick={() =>
                  setDraft({
                    ...draft,
                    kind: 'registry',
                    sshProfileID: '',
                    dockerCommand: '',
                    sudoPassword: '',
                  })
                }
              >
                {t('imageManagerTool.kindRegistry')}
              </Button>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="target-host-name">{t('imageManagerTool.sourceName')}</Label>
            <Input
              id="target-host-name"
              value={draft.name ?? ''}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>
          {draft.kind === 'ssh' ? (
            <>
              <div className="grid gap-1.5">
                <Label>{t('imageManagerTool.sshProfile')}</Label>
                <SSHProfileFormField
                  value={draft.sshProfileID ?? ''}
                  onSelect={(profile) =>
                    setDraft({
                      ...draft,
                      sshProfileID: profile?.id ?? '',
                      name: draft.name?.trim() || profile?.name || draft.name,
                    })
                  }
                  placeholder={t('imageManagerTool.selectSSHProfile')}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="target-host-docker-command">
                  {t('imageManagerTool.dockerCommand')}
                </Label>
                <Input
                  id="target-host-docker-command"
                  aria-describedby="target-host-docker-command-help"
                  value={draft.dockerCommand ?? ''}
                  placeholder={t('imageManagerTool.dockerCommandPlaceholder')}
                  onChange={(event) => setDraft({ ...draft, dockerCommand: event.target.value })}
                />
                <div
                  id="target-host-docker-command-help"
                  className="grid gap-1 text-xs leading-5 text-muted-foreground"
                >
                  <p>{t('imageManagerTool.dockerCommandHelp')}</p>
                  <p>{t('imageManagerTool.dockerCommandSudoHelp')}</p>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="target-host-sudo-password">
                  {t('imageManagerTool.sudoPassword')}
                </Label>
                <Input
                  id="target-host-sudo-password"
                  type="password"
                  value={draft.sudoPassword ?? ''}
                  onChange={(event) => setDraft({ ...draft, sudoPassword: event.target.value })}
                />
                <p className="m-0 text-xs leading-5 text-muted-foreground">
                  {t('imageManagerTool.sudoPasswordHint')}
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label>{t('imageManagerTool.registryURL')}</Label>
                <Input
                  value={draft.registryURL ?? ''}
                  placeholder={t('imageManagerTool.registryURLPlaceholder')}
                  onChange={(event) => setDraft({ ...draft, registryURL: event.target.value })}
                />
              </div>
              <RegistryTransportFields draft={draft} setDraft={setDraft} />
              <div className="grid gap-1.5 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label>{t('imageManagerTool.registryUsername')}</Label>
                  <Input
                    value={draft.registryUsername ?? ''}
                    onChange={(event) =>
                      setDraft({ ...draft, registryUsername: event.target.value })
                    }
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label>{t('imageManagerTool.registryPassword')}</Label>
                  <Input
                    type="password"
                    value={draft.registryPassword ?? ''}
                    onChange={(event) =>
                      setDraft({ ...draft, registryPassword: event.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label>{t('imageManagerTool.registryRepositories')}</Label>
                <Textarea
                  rows={3}
                  value={draft.registryRepositoriesText ?? ''}
                  placeholder={t('imageManagerTool.registryRepositoriesPlaceholder')}
                  onChange={(event) =>
                    setDraft({ ...draft, registryRepositoriesText: event.target.value })
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {t('imageManagerTool.registryRepositoriesHint')}
                </p>
              </div>
            </>
          )}
          {renderConnectionTest(draft)}
        </>
      )}
      renderFormActions={(draft) => {
        if (draft.kind !== 'registry' && draft.kind !== 'ssh') return null;
        if (testingSource) {
          return (
            <Button type="button" variant="outline" onClick={cancelConnectionTest}>
              {t('common.cancel')}
            </Button>
          );
        }
        return (
          <Button
            type="button"
            variant="outline"
            disabled={draft.kind === 'ssh' && !draft.sshProfileID?.trim()}
            onClick={() => runConnectionTest(draft)}
          >
            {t('imageManagerTool.testConnection')}
          </Button>
        );
      }}
      strings={{
        title: t('imageManagerTool.manageSourcesTitle'),
        edit: t('imageManagerTool.editTargetHost'),
        remove: t('imageManagerTool.removeTargetHost'),
        dragItem: (name) => t('sidebar.dragTool', { name }),
        empty: t('imageManagerTool.targetHostsEmpty'),
        emptyHint: t('imageManagerTool.targetHostsEmptyHint'),
        save: t('common.save'),
        back: t('common.cancel'),
        discardTitle: t('imageManagerTool.discardTargetsTitle'),
        discardDescription: t('imageManagerTool.discardTargetsDescription'),
        discardConfirm: t('imageManagerTool.discardTargetsConfirm'),
        removeTitle: t('imageManagerTool.removeSourceConfirmTitle'),
        removeDescription: (name) => t('imageManagerTool.removeSourceConfirmBody', { name }),
        formTitle: (editing) =>
          editing ? t('imageManagerTool.editTargetHost') : t('imageManagerTool.addTargetHost'),
      }}
    />
  );
}
