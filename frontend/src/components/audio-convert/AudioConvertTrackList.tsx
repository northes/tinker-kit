import { useVirtualizer } from '@tanstack/react-virtual';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tray } from '@phosphor-icons/react';

import type { AudioConvertFormat } from '../../lib/audioConvertBackend';
import type { AudioPreviewMode, AudioPreviewRequest } from '../../lib/audioPreview';
import { AudioTrackRow } from '../AudioTrackRow';
import { ToolEmptyState, toolStateStatusIconClass } from '../shared';
import { ScrollArea } from '../ui/scroll-area';
import {
  type AudioSelectItems,
  buildPreviewRequest,
  buildVolumeControl,
  channelsOptionLabel,
  type EffectiveTrackSettings,
  formatOptionLabel,
  getTrackStatusLabel,
  INHERIT_VALUE,
  isLossless,
  resolveTrackSettings,
  sampleRateOptionLabel,
  type TrackItem,
  type TrackOverride,
} from './audioConvertModel';

const emptyStateIcon = <Tray className={toolStateStatusIconClass} aria-hidden />;

export type AudioConvertTrackListProps = {
  tracks: TrackItem[];
  overrides: Record<string, TrackOverride>;
  globals: EffectiveTrackSettings;
  inheritItems: AudioSelectItems;
  expanded: string[];
  failuresOpen: string[];
  exporting: boolean;
  canceled: boolean;
  previewState: {
    path: string;
    mode: AudioPreviewMode | null;
    playing: boolean;
    preparing: boolean;
    progress: number;
  };
  onToggleExpanded: (path: string) => void;
  onToggleFailures: (path: string) => void;
  onOpenFolder: (path: string) => void;
  onRequestRemove: (track: TrackItem) => void;
  onTogglePreview: (request: AudioPreviewRequest) => void;
  onUpdateOverride: (path: string, patch: Partial<TrackOverride>) => void;
  onRemoveOverrideField: (path: string, field: keyof TrackOverride) => void;
};

export function AudioConvertTrackList({
  tracks,
  overrides,
  globals,
  inheritItems,
  expanded,
  failuresOpen,
  exporting,
  canceled,
  previewState,
  onToggleExpanded,
  onToggleFailures,
  onOpenFolder,
  onRequestRemove,
  onTogglePreview,
  onUpdateOverride,
  onRemoveOverrideField,
}: AudioConvertTrackListProps) {
  const { t } = useTranslation();
  const [viewport, setViewport] = useState<HTMLElement | null>(null);

  const virtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => viewport,
    // 折叠时只有标题行（约 40），展开后还有参数行（约 96）；实际高度仍由 measureElement 测量。
    estimateSize: (index) => {
      const track = tracks[index];
      return track && expanded.includes(track.path) ? 96 : 40;
    },
    getItemKey: (index) => tracks[index]?.path ?? index,
    overscan: 8,
  });

  if (!tracks.length) {
    return (
      <ToolEmptyState
        icon={emptyStateIcon}
        title={t('audioConvertTool.emptyTitle')}
        hint={t('audioConvertTool.emptyHint')}
      />
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1" onViewport={setViewport}>
      <ul
        className="relative m-0 min-w-0 list-none p-0"
        style={{ height: virtualizer.getTotalSize() }}
        aria-label={t('audioConvertTool.sources')}
      >
        {virtualizer.getVirtualItems().map((row) => {
          const track = tracks[row.index];
          if (!track) return null;
          const override = overrides[track.path] ?? {};
          const changedFieldCount = Object.keys(override).length;
          const effective = resolveTrackSettings(track, override, globals);
          const trackLossless = isLossless(effective.format);
          const failures = track.result?.failures ?? [];
          const failureLines = failures.map((failure) =>
            t('audioConvertTool.failureLine', {
              path: failure.relativePath,
              reason: failure.reason,
            }),
          );
          const isExpanded = expanded.includes(track.path);
          const fieldForTrack = (field: string, overridden = false) =>
            t(
              overridden
                ? 'audioConvertTool.fieldForTrackOverridden'
                : 'audioConvertTool.fieldForTrack',
              { name: track.name, field },
            );

          return (
            <AudioTrackRow
              key={track.path}
              index={row.index}
              start={row.start}
              measureRef={virtualizer.measureElement}
              name={track.name}
              relativePath={track.root ? track.relativePath : ''}
              path={track.path}
              status={getTrackStatusLabel(t, track, exporting, canceled)}
              statusTone={
                failures.length
                  ? 'failed'
                  : track.result?.outputPath && !exporting
                    ? 'succeeded'
                    : track.progress || exporting
                      ? 'progress'
                      : 'idle'
              }
              failureLines={failureLines}
              failuresExpanded={failuresOpen.includes(track.path)}
              onToggleFailures={() => onToggleFailures(track.path)}
              onOpenFolder={() => onOpenFolder(track.root || track.path)}
              onRemove={() => onRequestRemove(track)}
              removeDisabled={exporting}
              removeLabel={t('audioConvertTool.removeSource', { name: track.name })}
              failureDetailsLabel={t('audioConvertTool.failureDetails', {
                total: failures.length,
              })}
              openFolderLabel={t('audioConvertTool.openSourceFolder', {
                name: track.name,
              })}
              labels={{
                format: t('audioConvertTool.format'),
                bitrate: t('audioConvertTool.bitrate'),
                sampleRate: t('audioConvertTool.sampleRate'),
                channels: t('audioConvertTool.channels'),
                volume: t('audioConvertTool.volume'),
              }}
              preview={{
                mode: previewState.path === track.path ? previewState.mode : null,
                playing: previewState.path === track.path && previewState.playing,
                preparing: previewState.path === track.path && previewState.preparing,
                progress: previewState.path === track.path ? previewState.progress : 0,
                labels: {
                  playSource: t('audioConvertTool.previewPlaySource', {
                    name: track.name,
                  }),
                  playAdjusted: t('audioConvertTool.previewPlayAdjusted', {
                    name: track.name,
                  }),
                  pauseSource: t('audioConvertTool.previewPauseSource', {
                    name: track.name,
                  }),
                  pauseAdjusted: t('audioConvertTool.previewPauseAdjusted', {
                    name: track.name,
                  }),
                  preparingSource: t('audioConvertTool.previewPreparingSource', {
                    name: track.name,
                  }),
                  preparingAdjusted: t('audioConvertTool.previewPreparingAdjusted', {
                    name: track.name,
                  }),
                  source: t('audioConvertTool.previewSourceLabel'),
                  adjusted: t('audioConvertTool.previewAdjustedLabel'),
                },
                // 试听用当前生效参数；转码阶段不叠音量滤镜，音量交给前端增益。
                onToggle: (mode) => onTogglePreview(buildPreviewRequest(track, effective, mode)),
              }}
              expanded={isExpanded}
              onToggleExpanded={() => onToggleExpanded(track.path)}
              expandLabel={t('audioConvertTool.expandTrack', { name: track.name })}
              collapseLabel={t('audioConvertTool.collapseTrack', { name: track.name })}
              changedFields={changedFieldCount}
              changedFieldsLabel={t('audioConvertTool.changedFields', {
                total: changedFieldCount,
              })}
              volume={buildVolumeControl(t, {
                value: effective.volume,
                globalValue: globals.volume,
                inherited: override.volume === undefined,
                disabled: exporting,
                ariaLabel: fieldForTrack(
                  t('audioConvertTool.volume'),
                  override.volume !== undefined,
                ),
                trackName: track.name,
                overridden: override.volume !== undefined,
                onChange: (value) => onUpdateOverride(track.path, { volume: value }),
                onReset: () => onRemoveOverrideField(track.path, 'volume'),
              })}
              fields={{
                format: {
                  value: override.format ?? INHERIT_VALUE,
                  display: formatOptionLabel(t, effective.format),
                  inherited: override.format === undefined,
                  disabled: exporting,
                  items: inheritItems.format,
                  ariaLabel: fieldForTrack(
                    t('audioConvertTool.format'),
                    override.format !== undefined,
                  ),
                  onChange: (value) => {
                    if (value === INHERIT_VALUE) {
                      onRemoveOverrideField(track.path, 'format');
                      return;
                    }
                    onUpdateOverride(track.path, {
                      format: value as AudioConvertFormat,
                    });
                  },
                },
                bitrate: {
                  value:
                    override.bitrate === undefined ? INHERIT_VALUE : String(override.bitrate),
                  display: trackLossless
                    ? t('audioConvertTool.notApplicable')
                    : t('audioConvertTool.bitrateValue', { value: effective.bitrate }),
                  inherited: override.bitrate === undefined,
                  disabled: exporting || trackLossless,
                  items: inheritItems.bitrate,
                  ariaLabel: fieldForTrack(
                    t('audioConvertTool.bitrate'),
                    override.bitrate !== undefined,
                  ),
                  onChange: (value) => {
                    if (value === INHERIT_VALUE) {
                      onRemoveOverrideField(track.path, 'bitrate');
                      return;
                    }
                    onUpdateOverride(track.path, { bitrate: Number(value) });
                  },
                },
                sampleRate: {
                  value: override.sampleRate ?? INHERIT_VALUE,
                  display: sampleRateOptionLabel(t, effective.sampleRate),
                  inherited: override.sampleRate === undefined,
                  disabled: exporting,
                  items: inheritItems.sampleRate,
                  ariaLabel: fieldForTrack(
                    t('audioConvertTool.sampleRate'),
                    override.sampleRate !== undefined,
                  ),
                  onChange: (value) => {
                    if (value === INHERIT_VALUE) {
                      onRemoveOverrideField(track.path, 'sampleRate');
                      return;
                    }
                    onUpdateOverride(track.path, { sampleRate: value });
                  },
                },
                channels: {
                  value: override.channels ?? INHERIT_VALUE,
                  display: channelsOptionLabel(t, effective.channels),
                  inherited: override.channels === undefined,
                  disabled: exporting,
                  items: inheritItems.channels,
                  ariaLabel: fieldForTrack(
                    t('audioConvertTool.channels'),
                    override.channels !== undefined,
                  ),
                  onChange: (value) => {
                    if (value === INHERIT_VALUE) {
                      onRemoveOverrideField(track.path, 'channels');
                      return;
                    }
                    onUpdateOverride(track.path, { channels: value });
                  },
                },
              }}
            />
          );
        })}
      </ul>
    </ScrollArea>
  );
}
