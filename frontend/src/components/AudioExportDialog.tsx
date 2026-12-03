import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Label } from './ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';

const CHOOSE_FOLDER_VALUE = '__choose-folder__';

export type AudioExportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  outputDir: string;
  recentDirs: string[];
  keepStructure: boolean;
  onKeepStructureChange: (keepStructure: boolean) => void;
  onSelectOutputDir: (outputDir: string) => void;
  onChooseFolder: () => void;
  onConfirm: () => void;
  count: number;
};

export function AudioExportDialog({
  open,
  onOpenChange,
  outputDir,
  recentDirs,
  keepStructure,
  onKeepStructureChange,
  onSelectOutputDir,
  onChooseFolder,
  onConfirm,
  count,
}: AudioExportDialogProps) {
  const { t } = useTranslation();
  const formId = useId();

  const folderItems = [
    ...recentDirs.map((dir) => ({ value: dir, label: dir })),
    { value: CHOOSE_FOLDER_VALUE, label: t('audioConvertTool.chooseFolder') },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('audioConvertTool.exportDialogTitle')}</DialogTitle>
        </DialogHeader>
        <form
          id={formId}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!outputDir) return;
            onConfirm();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${formId}-output-dir`}>{t('audioConvertTool.outputFolder')}</Label>
            <Select
              value={outputDir}
              items={folderItems}
              onValueChange={(value) => {
                if (!value) return;
                if (value === CHOOSE_FOLDER_VALUE) {
                  onChooseFolder();
                  return;
                }
                onSelectOutputDir(value);
              }}
            >
              <SelectTrigger
                id={`${formId}-output-dir`}
                className="w-full"
                title={outputDir || undefined}
              >
                <SelectValue className={outputDir ? undefined : 'text-muted-foreground'}>
                  {outputDir || t('audioConvertTool.noOutputFolder')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {folderItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      <span className="line-clamp-1 break-all">{item.label}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {outputDir ? null : (
              <p className="m-0 text-xs text-muted-foreground">
                {t('audioConvertTool.outputFolderRequired')}
              </p>
            )}
          </div>

          <Label className="items-start gap-2.5 font-normal">
            <Checkbox
              checked={keepStructure}
              onCheckedChange={(checked) => onKeepStructureChange(checked === true)}
              className="mt-0.5"
            />
            <span className="grid gap-0.5">
              <span className="text-sm leading-none font-medium">
                {t('audioConvertTool.keepStructure')}
              </span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                {t('audioConvertTool.keepStructureHint')}
              </span>
            </span>
          </Label>
        </form>
        <p className="m-0 text-xs text-muted-foreground">
          {t('audioConvertTool.exportCount', { total: count })}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={!outputDir}>
            {t('audioConvertTool.confirmExport')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
