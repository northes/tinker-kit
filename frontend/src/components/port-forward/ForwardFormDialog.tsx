import type { Dispatch, FormEvent, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { PortForwardRequest } from '../../../bindings/tinkerkit/models';
import { selectAllOnFocus } from '../../lib/select-all-on-focus';
import { SourceCombobox } from '../SourceCombobox';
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { forwardSourceMemory } from './forward-model';

type SourceOption = {
  value: string;
  label: string;
};

type ForwardFormDialogProps = {
  open: boolean;
  editingId: string | null;
  form: PortForwardRequest;
  saving: boolean;
  formError: string;
  sourceOptions: SourceOption[];
  onOpenChange: (open: boolean) => void;
  onChangeForm: Dispatch<SetStateAction<PortForwardRequest>>;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
  onManageSources: () => void;
};

// 新建、编辑与复制端口转发规则弹窗。
export function ForwardFormDialog({
  open,
  editingId,
  form,
  saving,
  formError,
  sourceOptions,
  onOpenChange,
  onChangeForm,
  onSubmit,
  onCancel,
  onManageSources,
}: ForwardFormDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(editingId ? 'portTool.editForward' : 'portTool.add')}</DialogTitle>
          <DialogDescription>
            {t(
              form.direction === 'remote'
                ? 'portTool.forwardHintRemote'
                : 'portTool.forwardHintLocal',
            )}
          </DialogDescription>
        </DialogHeader>
        <form id="port-forward-form" className="grid gap-3" onSubmit={onSubmit}>
          <div>
            <Label htmlFor="forward-name">{t('portTool.forwardName')}</Label>
            <Input
              id="forward-name"
              className="mt-1"
              value={form.name}
              placeholder={`${form.listenHost}:${form.listenPort}`}
              onChange={(event) =>
                onChangeForm((current) => ({ ...current, name: event.target.value }))
              }
            />
          </div>
          <div>
            <Label htmlFor="forward-source">{t('portTool.source')}</Label>
            <SourceCombobox
              id="forward-source"
              label={t('portTool.source')}
              className="mt-1 w-full"
              items={sourceOptions}
              value={form.sourceID || null}
              onValueChange={(value) => {
                onChangeForm((current) => ({ ...current, sourceID: value }));
                // 表单里改过的来源就是下次新建转发的默认来源。
                forwardSourceMemory.remember(value);
              }}
              manage={{ label: t('portTool.manageSources'), onClick: onManageSources }}
            />
          </div>
          <div>
            <Label htmlFor="forward-direction">{t('portTool.direction')}</Label>
            <Select
              items={[
                { value: 'local', label: t('portTool.localForward') },
                { value: 'remote', label: t('portTool.remoteForward') },
              ]}
              value={form.direction}
              onValueChange={(value) =>
                onChangeForm((current) => ({ ...current, direction: value || 'local' }))
              }
            >
              <SelectTrigger id="forward-direction" className="mt-1 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="local">{t('portTool.localForward')}</SelectItem>
                  <SelectItem value="remote">{t('portTool.remoteForward')}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="forward-listen-host">
                {t(
                  form.direction === 'remote'
                    ? 'portTool.listenHostRemote'
                    : 'portTool.listenHostLocal',
                )}
              </Label>
              <Input
                id="forward-listen-host"
                className="mt-1"
                required
                value={form.listenHost}
                onFocus={selectAllOnFocus}
                onMouseDown={selectAllOnFocus}
                onMouseUp={selectAllOnFocus}
                onChange={(event) =>
                  onChangeForm((current) => ({ ...current, listenHost: event.target.value }))
                }
              />
            </div>
            <div>
              <Label htmlFor="forward-listen-port">
                {t(
                  form.direction === 'remote'
                    ? 'portTool.listenPortRemote'
                    : 'portTool.listenPortLocal',
                )}
              </Label>
              <Input
                id="forward-listen-port"
                className="mt-1"
                type="number"
                min={1}
                max={65535}
                required
                value={form.listenPort}
                onChange={(event) =>
                  onChangeForm((current) => ({
                    ...current,
                    listenPort: Number(event.target.value),
                  }))
                }
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="forward-target-host">
                {t(
                  form.direction === 'remote'
                    ? 'portTool.targetHostRemote'
                    : 'portTool.targetHostLocal',
                )}
              </Label>
              <Input
                id="forward-target-host"
                className="mt-1"
                required
                value={form.targetHost}
                onFocus={selectAllOnFocus}
                onMouseDown={selectAllOnFocus}
                onMouseUp={selectAllOnFocus}
                onChange={(event) =>
                  onChangeForm((current) => ({ ...current, targetHost: event.target.value }))
                }
              />
            </div>
            <div>
              <Label htmlFor="forward-target-port">
                {t(
                  form.direction === 'remote'
                    ? 'portTool.targetPortRemote'
                    : 'portTool.targetPortLocal',
                )}
              </Label>
              <Input
                id="forward-target-port"
                className="mt-1"
                type="number"
                min={1}
                max={65535}
                required
                value={form.targetPort}
                onChange={(event) =>
                  onChangeForm((current) => ({
                    ...current,
                    targetPort: Number(event.target.value),
                  }))
                }
              />
            </div>
          </div>
        </form>
        {formError && (
          <p role="alert" className="text-xs leading-5 text-destructive">
            {formError}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t('portTool.cancel')}
          </Button>
          <Button type="submit" form="port-forward-form" disabled={saving || !form.sourceID}>
            {t(editingId ? 'common.save' : 'portTool.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
