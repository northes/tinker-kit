import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../ConfirmDialog';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Label } from '../ui/label';
import type { CommentDialogState } from './useJsonTransformActions';

export function JsonToolDialogs({
  displaySettingsOpen,
  onDisplaySettingsOpenChange,
  autoFormatOnFill,
  onAutoFormatOnFillChange,
  showInvisibleChars,
  onShowInvisibleCharsChange,
  commentDialog,
  onCommentDialogChange,
  onRunTransform,
  repairPrompt,
  onRepairPromptChange,
  onRepairInput,
}: {
  displaySettingsOpen: boolean;
  onDisplaySettingsOpenChange: (open: boolean) => void;
  autoFormatOnFill: boolean;
  onAutoFormatOnFillChange: (value: boolean) => void;
  showInvisibleChars: boolean;
  onShowInvisibleCharsChange: (value: boolean) => void;
  commentDialog: CommentDialogState;
  onCommentDialogChange: (next: CommentDialogState) => void;
  onRunTransform: (pane: 'input' | 'result', minify: boolean, stripComments: boolean) => void;
  repairPrompt: boolean;
  onRepairPromptChange: (open: boolean) => void;
  onRepairInput: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <Dialog open={displaySettingsOpen} onOpenChange={onDisplaySettingsOpenChange}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t('jsonTool.displaySettings')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <Label className="flex items-center justify-between gap-4">
              <span>{t('jsonTool.autoFormatOnFill')}</span>
              <Checkbox checked={autoFormatOnFill} onCheckedChange={onAutoFormatOnFillChange} />
            </Label>
            <Label className="flex items-center justify-between gap-4">
              <span>{t('jsonTool.showInvisibleChars')}</span>
              <Checkbox checked={showInvisibleChars} onCheckedChange={onShowInvisibleCharsChange} />
            </Label>
          </div>
          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={commentDialog !== null}
        onOpenChange={(open) => {
          if (!open) onCommentDialogChange(null);
        }}
        title={t('jsonTool.commentTitle')}
        description={
          commentDialog?.mode === 'minify'
            ? t('jsonTool.commentMinifyBody')
            : t('jsonTool.commentFormatBody')
        }
        confirmLabel={
          commentDialog?.mode === 'minify' ? t('jsonTool.minifyClear') : t('jsonTool.clearComments')
        }
        cancelLabel={t('jsonTool.cancel')}
        destructive
        onConfirm={() => {
          const d = commentDialog;
          onCommentDialogChange(null);
          if (d) onRunTransform(d.pane, d.mode === 'minify', true);
        }}
        extraActions={
          commentDialog?.mode === 'format' ? (
            <Button
              variant="outline"
              onClick={() => {
                const d = commentDialog;
                onCommentDialogChange(null);
                if (d) onRunTransform(d.pane, false, false);
              }}
            >
              {t('jsonTool.keepComments')}
            </Button>
          ) : null
        }
      />
      <ConfirmDialog
        open={repairPrompt}
        onOpenChange={(open) => {
          if (!open) onRepairPromptChange(false);
        }}
        title={t('jsonTool.formatFailed')}
        description={t('jsonTool.repairPrompt')}
        confirmLabel={t('jsonTool.repair')}
        cancelLabel={t('jsonTool.cancel')}
        onConfirm={() => {
          onRepairPromptChange(false);
          onRepairInput();
        }}
      />
    </>
  );
}
