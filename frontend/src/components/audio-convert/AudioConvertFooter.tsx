import { FolderOpen, SpinnerGap } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';

import { ToolActionButton, ToolLayoutFooter } from '../shared';

export type AudioConvertFooterProps = {
  trackCount: number;
  exportProgress: { done: number; total: number } | null;
  importing: boolean;
  exporting: boolean;
  canceled: boolean;
  exportFolder: string;
  onOpenExportFolder: (folder: string) => void;
  onCancelExport: () => void;
};

export function AudioConvertFooter({
  trackCount,
  exportProgress,
  importing,
  exporting,
  canceled,
  exportFolder,
  onOpenExportFolder,
  onCancelExport,
}: AudioConvertFooterProps) {
  const { t } = useTranslation();

  return (
    <ToolLayoutFooter>
      <div className="flex items-center justify-between gap-3 pt-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
          {trackCount ? <span>{t('audioConvertTool.audioCount', { total: trackCount })}</span> : null}
          {exportProgress ? (
            <span className="tabular-nums">
              {t('audioConvertTool.exportProgress', exportProgress)}
            </span>
          ) : null}
          {importing ? (
            <span className="inline-flex items-center gap-1">
              <SpinnerGap className="size-3 animate-spin" weight="regular" aria-hidden />
              {t('audioConvertTool.scanning')}
            </span>
          ) : null}
          {canceled ? <span>{t('audioConvertTool.canceledHint')}</span> : null}
        </div>
        <div className="flex flex-none items-center gap-1.5">
          {exportFolder && !exporting ? (
            <ToolActionButton
              label={t('audioConvertTool.openExportFolder')}
              icon={FolderOpen}
              variant="secondary"
              onPress={() => onOpenExportFolder(exportFolder)}
            />
          ) : null}
          {exporting ? (
            <ToolActionButton
              label={t('audioConvertTool.cancelExport')}
              variant="secondary"
              onPress={onCancelExport}
            />
          ) : null}
        </div>
      </div>
    </ToolLayoutFooter>
  );
}
