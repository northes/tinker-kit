import { ArrowsClockwise } from '@phosphor-icons/react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { ScrollArea } from '../ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Spinner } from '../ui/spinner';
import type {
  buildRenamePreview,
  ImageOperationDialogState,
  ImageRenameForm,
  ImageRenameScope,
} from './model';

export interface ImageOperationDialogProps {
  operationDialog: ImageOperationDialogState;
  setOperationDialog: Dispatch<SetStateAction<ImageOperationDialogState>>;
  operationError: string;
  setOperationError: (error: string) => void;
  busy: 'push' | 'tag' | 'delete' | null;
  pullStarting: boolean;
  isSSHSource: boolean;
  isRegistrySource: boolean;
  currentPullPlatform: string;
  currentPullPlatformLabel: string;
  renamePreview: ReturnType<typeof buildRenamePreview>;
  renameReady: boolean;
  updateRenameForm: (patch: Partial<ImageRenameForm>) => void;
  setRenameScope: (scope: ImageRenameScope) => void;
  updatePullInput: (
    patch: Partial<Extract<ImageOperationDialogState, { type: 'pull-image' }>>,
  ) => void;
  updatePullRelay: (relay: boolean) => void;
  resolvePullPlatforms: () => Promise<void>;
  onSubmit: () => void;
}

export function ImageOperationDialog({
  operationDialog,
  setOperationDialog,
  operationError,
  setOperationError,
  busy,
  pullStarting,
  isSSHSource,
  isRegistrySource,
  currentPullPlatform,
  currentPullPlatformLabel,
  renamePreview,
  renameReady,
  updateRenameForm,
  setRenameScope,
  updatePullInput,
  updatePullRelay,
  resolvePullPlatforms,
  onSubmit,
}: ImageOperationDialogProps) {
  const { t } = useTranslation();

  // 字段表单按操作类型唯一渲染，页脚确认按钮通过 form 关联，回车即可提交。
  const operationFormID = operationDialog ? `image-operation-${operationDialog.type}` : undefined;

  // 只有会改变用户决策的后果才占描述：重命名删除原 Tag、远端凭据的回退规则。
  const operationDescription = operationDialog
    ? operationDialog.type === 'rename'
      ? t('imageManagerTool.renameBody')
      : operationDialog.type === 'pull-image' && isRegistrySource
        ? t('imageManagerTool.registryPullBody')
        : ''
    : '';

  return (
    <Dialog
      open={operationDialog !== null}
      onOpenChange={(open) => {
        if (!open && !busy && !pullStarting) {
          setOperationDialog(null);
          setOperationError('');
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {operationDialog?.type === 'push'
              ? operationDialog.changes.length > 1
                ? t('imageManagerTool.batchPushTitle')
                : t('imageManagerTool.pushTitle')
              : operationDialog?.type === 'rename'
                ? operationDialog.rows.length > 1
                  ? t('imageManagerTool.batchRenameTitle')
                  : t('imageManagerTool.renameTitle')
                : operationDialog?.type === 'copy-tag'
                  ? t('imageManagerTool.copyTagTitle')
                  : t('imageManagerTool.pullImage')}
          </DialogTitle>
          {operationDescription ? (
            <DialogDescription>{operationDescription}</DialogDescription>
          ) : null}
        </DialogHeader>
        {operationDialog?.type === 'push' && operationDialog.changes.length === 1 ? (
          <form
            className="grid gap-2"
            id={operationFormID}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <Label htmlFor="image-operation-target">
              {t('imageManagerTool.targetImageName')}
            </Label>
            <Input
              id="image-operation-target"
              value={operationDialog.value}
              placeholder={operationDialog.changes[0]?.source}
              aria-invalid={Boolean(operationError)}
              onChange={(event) => {
                setOperationError('');
                setOperationDialog((current) =>
                  current?.type === 'push'
                    ? { ...current, value: event.target.value }
                    : current,
                );
              }}
            />
          </form>
        ) : null}
        {operationDialog?.type === 'rename' ? (
          <form
            className="grid gap-3"
            id={operationFormID}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <div className="grid gap-1.5">
              <Label>{t('imageManagerTool.renameScope')}</Label>
              <div className="flex w-fit gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={operationDialog.form.scope === 'tag' ? 'secondary' : 'ghost'}
                  onClick={() => setRenameScope('tag')}
                >
                  {t('imageManagerTool.renameScopeTag')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={operationDialog.form.scope === 'name' ? 'secondary' : 'ghost'}
                  onClick={() => setRenameScope('name')}
                >
                  {t('imageManagerTool.renameScopeName')}
                </Button>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>{t('imageManagerTool.renameMode')}</Label>
              <div className="flex w-fit flex-wrap gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={operationDialog.form.mode === 'prefix' ? 'secondary' : 'ghost'}
                  onClick={() => updateRenameForm({ mode: 'prefix', value: '' })}
                >
                  {t('imageManagerTool.renameModePrefix')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={operationDialog.form.mode === 'suffix' ? 'secondary' : 'ghost'}
                  onClick={() => updateRenameForm({ mode: 'suffix', value: '' })}
                >
                  {t('imageManagerTool.renameModeSuffix')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={operationDialog.form.mode === 'replace' ? 'secondary' : 'ghost'}
                  onClick={() => updateRenameForm({ mode: 'replace', value: '' })}
                >
                  {t('imageManagerTool.renameModeReplace')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={operationDialog.form.mode === 'custom' ? 'secondary' : 'ghost'}
                  disabled={
                    operationDialog.rows.length > 1 && operationDialog.form.scope !== 'tag'
                  }
                  onClick={() => updateRenameForm({ mode: 'custom', value: '' })}
                >
                  {t('imageManagerTool.renameModeCustom')}
                </Button>
              </div>
            </div>
            {operationDialog.form.mode === 'replace' ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="image-operation-find">
                    {t('imageManagerTool.renameFindLabel')}
                  </Label>
                  <Input
                    id="image-operation-find"
                    value={operationDialog.form.find}
                    placeholder={t('imageManagerTool.renameFindPlaceholder')}
                    aria-invalid={Boolean(operationError)}
                    onChange={(event) => updateRenameForm({ find: event.target.value })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="image-operation-replacement">
                    {t('imageManagerTool.renameReplaceLabel')}
                  </Label>
                  <Input
                    id="image-operation-replacement"
                    value={operationDialog.form.replacement}
                    placeholder={t('imageManagerTool.renameReplacePlaceholder')}
                    aria-invalid={Boolean(operationError)}
                    onChange={(event) => updateRenameForm({ replacement: event.target.value })}
                  />
                </div>
              </div>
            ) : (
              <div className="grid gap-1.5">
                <Label htmlFor="image-operation-target">
                  {t(
                    operationDialog.form.mode === 'prefix'
                      ? 'imageManagerTool.renamePrefixLabel'
                      : operationDialog.form.mode === 'suffix'
                        ? 'imageManagerTool.renameSuffixLabel'
                        : 'imageManagerTool.renameCustomLabel',
                  )}
                </Label>
                <Input
                  id="image-operation-target"
                  value={operationDialog.form.value}
                  placeholder={t(
                    operationDialog.form.mode === 'prefix'
                      ? 'imageManagerTool.renamePrefixPlaceholder'
                      : operationDialog.form.mode === 'suffix'
                        ? 'imageManagerTool.renameSuffixPlaceholder'
                        : 'imageManagerTool.renameCustomPlaceholder',
                  )}
                  autoFocus
                  aria-invalid={Boolean(operationError)}
                  onChange={(event) => updateRenameForm({ value: event.target.value })}
                />
              </div>
            )}
            <div className="grid gap-1.5">
              <Label>{t('imageManagerTool.renamePreview')}</Label>
              {renamePreview.length === 0 ? (
                <p className="m-0 text-xs text-muted-foreground">
                  {t('imageManagerTool.renamePreviewEmpty')}
                </p>
              ) : (
                <ScrollArea className="max-h-40 rounded-md border border-border bg-muted/40 px-3 py-2">
                  <div className="grid gap-2">
                    {renamePreview.map((item, index) => (
                      <div key={`${item.source}-${index}`} className="grid gap-0.5">
                        <code className="break-all font-mono text-xs leading-5 text-muted-foreground">
                          {item.source}
                        </code>
                        <div className="flex items-baseline gap-1.5">
                          <span aria-hidden="true" className="text-muted-foreground">
                            →
                          </span>
                          <code
                            className={`min-w-0 break-all font-mono text-xs leading-5 ${
                              item.status === 'ok' ? 'text-foreground' : 'text-destructive'
                            }`}
                          >
                            {item.target || t('imageManagerTool.emptyValue')}
                          </code>
                        </div>
                        {item.status !== 'ok' ? (
                          <span className="text-xs text-destructive">
                            {t(
                              item.status === 'empty'
                                ? 'imageManagerTool.renameInvalidEmpty'
                                : item.status === 'unchanged'
                                  ? 'imageManagerTool.renameInvalidUnchanged'
                                  : item.status === 'crossRepository'
                                    ? 'imageManagerTool.renameInvalidCrossRepository'
                                    : 'imageManagerTool.renameInvalidDuplicate',
                            )}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </div>
          </form>
        ) : null}
        {operationDialog?.type === 'copy-tag' ? (
          <form
            className="grid gap-2"
            id={operationFormID}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <Label htmlFor="image-operation-tag">{t('imageManagerTool.newTag')}</Label>
            <Input
              id="image-operation-tag"
              value={operationDialog.value}
              placeholder={t('imageManagerTool.newTagPlaceholder')}
              aria-invalid={Boolean(operationError)}
              onChange={(event) => {
                setOperationError('');
                setOperationDialog((current) =>
                  current?.type === 'copy-tag'
                    ? { ...current, value: event.target.value }
                    : current,
                );
              }}
            />
          </form>
        ) : null}
        {operationDialog?.type === 'pull-image' ? (
          <form
            className="grid gap-2"
            id={operationFormID}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            {isSSHSource ? (
              <>
                <Label htmlFor="image-operation-pull-location">
                  {t('imageManagerTool.pullLocation')}
                </Label>
                <Select
                  value={operationDialog.relay ? 'relay' : 'target'}
                  items={[
                    { value: 'target', label: t('imageManagerTool.pullLocationTarget') },
                    { value: 'relay', label: t('imageManagerTool.pullLocationRelay') },
                  ]}
                  disabled={pullStarting}
                  onValueChange={(value) => updatePullRelay(value === 'relay')}
                >
                  <SelectTrigger id="image-operation-pull-location" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="target">
                        {t('imageManagerTool.pullLocationTarget')}
                      </SelectItem>
                      <SelectItem value="relay">
                        {t('imageManagerTool.pullLocationRelay')}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </>
            ) : null}
            <Label htmlFor="image-operation-reference">
              {t('imageManagerTool.imageReference')}
            </Label>
            <Input
              id="image-operation-reference"
              disabled={pullStarting}
              value={operationDialog.value}
              placeholder={t('imageManagerTool.imageReferencePlaceholder')}
              autoFocus
              aria-invalid={Boolean(operationError)}
              onChange={(event) => {
                updatePullInput({ value: event.target.value });
              }}
            />
            <Label htmlFor="image-operation-platform">
              {t('imageManagerTool.pullPlatform')}
            </Label>
            <div className="flex items-center gap-2">
              <Select
                value={operationDialog.platform}
                items={[
                  { value: 'current', label: currentPullPlatformLabel },
                  { value: 'all', label: t('imageManagerTool.pullAllPlatforms') },
                  ...operationDialog.platforms.map((value) => ({ value, label: value })),
                ]}
                disabled={
                  pullStarting ||
                  !operationDialog.value.trim() ||
                  operationDialog.platformStatus === 'loading'
                }
                onValueChange={(value) =>
                  setOperationDialog((current) =>
                    current?.type === 'pull-image'
                      ? { ...current, platform: value ?? 'current' }
                      : current,
                  )
                }
              >
                <SelectTrigger id="image-operation-platform" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="current" disabled={!currentPullPlatform}>
                      {currentPullPlatformLabel}
                    </SelectItem>
                    <SelectItem value="all">
                      {t('imageManagerTool.pullAllPlatforms')}
                    </SelectItem>
                    {operationDialog.platforms.map((platform) => (
                      <SelectItem key={platform} value={platform}>
                        {platform}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={t('imageManagerTool.resolvePullPlatforms')}
                title={t('imageManagerTool.resolvePullPlatforms')}
                disabled={
                  pullStarting ||
                  !operationDialog.value.trim() ||
                  operationDialog.platformStatus === 'loading'
                }
                onClick={() => void resolvePullPlatforms()}
              >
                {operationDialog.platformStatus === 'loading' ? (
                  <Spinner />
                ) : (
                  <ArrowsClockwise weight="regular" />
                )}
              </Button>
            </div>
            <p
              className={`m-0 text-xs ${operationDialog.platformStatus === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}
              role="status"
            >
              {operationDialog.platformStatus === 'error'
                ? t('imageManagerTool.pullPlatformsFailed', {
                    detail: operationDialog.platformError,
                  })
                : operationDialog.platformStatus === 'loading'
                  ? t('imageManagerTool.pullPlatformsLoading')
                  : operationDialog.platformStatus === 'idle'
                    ? t('imageManagerTool.pullPlatformsIdle')
                    : t('imageManagerTool.pullPlatformsReady', {
                        total: operationDialog.platforms.length,
                      })}
            </p>
            {isRegistrySource ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-2">
                    <Label htmlFor="image-pull-username">
                      {t('imageManagerTool.pullUsername')}
                    </Label>
                    <Input
                      id="image-pull-username"
                      autoComplete="username"
                      disabled={pullStarting}
                      value={operationDialog.username}
                      onChange={(event) => updatePullInput({ username: event.target.value })}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="image-pull-password">
                      {t('imageManagerTool.pullPassword')}
                    </Label>
                    <Input
                      id="image-pull-password"
                      type="password"
                      autoComplete="current-password"
                      disabled={pullStarting}
                      value={operationDialog.password}
                      onChange={(event) => updatePullInput({ password: event.target.value })}
                    />
                  </div>
                </div>
                <Label htmlFor="image-operation-pull-target">
                  {t('imageManagerTool.importTarget')}
                </Label>
                <Input
                  id="image-operation-pull-target"
                  value={operationDialog.target}
                  placeholder={t('imageManagerTool.importTargetPlaceholder')}
                  disabled={pullStarting}
                  required
                  onChange={(event) => {
                    setOperationError('');
                    setOperationDialog((current) =>
                      current?.type === 'pull-image'
                        ? { ...current, target: event.target.value }
                        : current,
                    );
                  }}
                />
              </>
            ) : null}
          </form>
        ) : null}
        {operationDialog?.type === 'push' && operationDialog.changes.length > 1 ? (
          <ScrollArea
            element="form"
            className="max-h-36 rounded-md border border-border bg-muted/40 px-3 py-2"
            id={operationFormID}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            {operationDialog.changes.map((change) => (
              <code key={change.source} className="block break-all font-mono text-xs leading-5">
                {change.source}
              </code>
            ))}
          </ScrollArea>
        ) : null}
        {operationError ? (
          <p className="m-0 text-xs text-destructive" role="alert">
            {operationError}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy !== null || pullStarting}
            onClick={() => {
              setOperationDialog(null);
              setOperationError('');
            }}
          >
            {t('imageManagerTool.cancel')}
          </Button>
          <Button
            type="submit"
            form={operationFormID}
            disabled={
              busy !== null ||
              pullStarting ||
              (operationDialog?.type === 'rename' && !renameReady) ||
              (operationDialog?.type === 'pull-image' &&
                operationDialog.platform === 'current' &&
                !currentPullPlatform)
            }
          >
            {busy || pullStarting ? <Spinner data-icon="inline-start" /> : null}
            {t('imageManagerTool.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
