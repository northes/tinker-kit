import { Copy, WarningCircle } from '@phosphor-icons/react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { hostOS } from '../../app/window-appearance';
import { getFfmpegInstallRows } from './audioConvertModel';

export function FfmpegMissingAlert({
  onCopyCommand,
}: {
  onCopyCommand: (command: string) => void;
}) {
  const { t } = useTranslation();
  const ffmpegInstallRows = useMemo(() => getFfmpegInstallRows(), []);

  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px] leading-4 text-muted-foreground"
    >
      <WarningCircle
        className="mt-0.5 size-3.5 flex-none text-destructive"
        weight="regular"
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="m-0 text-foreground">{t('audioConvertTool.ffmpegMissing')}</p>
        <p className="m-0">{t('audioConvertTool.ffmpegMissingHint')}</p>
        <p className="mb-1 mt-2 text-[10px] text-muted-foreground">
          {t(
            hostOS === 'darwin'
              ? 'audioConvertTool.ffmpegInstallTitleMac'
              : 'audioConvertTool.ffmpegInstallTitle',
          )}
        </p>
        <ul className="m-0 list-none space-y-1.5 p-0">
          {ffmpegInstallRows.map((row) => (
            <li
              key={row.command}
              className={
                row.labelKey
                  ? 'grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-2'
                  : 'flex items-center gap-2'
              }
            >
              {row.labelKey ? (
                <span className="text-[10px] text-muted-foreground">
                  {t(`audioConvertTool.${row.labelKey}`)}
                </span>
              ) : null}
              <code className="min-w-0 flex-1 select-text rounded border border-border/60 bg-background/80 px-2 py-1 font-mono text-[10px] leading-4 text-foreground">
                {row.command}
              </code>
              <button
                type="button"
                onClick={() => onCopyCommand(row.command)}
                aria-label={t('audioConvertTool.copyInstallCommand', {
                  command: row.command,
                })}
                title={t('audioConvertTool.copyInstallCommand', { command: row.command })}
                className="flex size-7 flex-none items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Copy className="size-3.5" weight="regular" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
