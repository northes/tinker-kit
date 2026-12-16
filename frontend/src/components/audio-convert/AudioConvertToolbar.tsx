import { useId } from 'react';
import { DownloadSimple, MusicNotes, X } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';

import type { AudioConvertFormat } from '../../lib/audioConvertBackend';
import { AudioVolumeField } from '../AudioTrackRow';
import { ToolActionButton, ToolHeaderField, ToolLayoutToolbar } from '../shared';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import {
  type AudioSelectItems,
  channelsOptionLabel,
  formatOptionLabel,
  isLossless,
  sampleRateOptionLabel,
} from './audioConvertModel';

function ToolbarSelect({
  id,
  label,
  value,
  display,
  items,
  disabled,
  muted,
  widthClass,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  display: string;
  items: { value: string; label: string }[];
  disabled: boolean;
  muted?: boolean;
  widthClass: string;
  onChange: (value: string) => void;
}) {
  return (
    <ToolHeaderField label={label} htmlFor={id}>
      <Select
        value={value}
        items={items}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        <SelectTrigger
          id={id}
          size="sm"
          className={`h-7 ${widthClass} text-[11px]`}
          aria-label={label}
          disabled={disabled}
        >
          <SelectValue className={muted ? 'text-muted-foreground' : undefined}>
            {display}
          </SelectValue>
        </SelectTrigger>
        {/* 窄触发器 + 句子级选项文案（如英文 Follow source）会超出触发器宽度，
            下拉按内容自适应，下限仍由组件默认的 min-w-36 兜住。 */}
        <SelectContent className="w-auto">
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </ToolHeaderField>
  );
}

export type AudioConvertToolbarProps = {
  format: AudioConvertFormat;
  bitrate: number;
  sampleRate: string;
  channels: string;
  volume: number;
  baseItems: AudioSelectItems;
  hasTracks: boolean;
  importing: boolean;
  exporting: boolean;
  toolsAvailable: boolean;
  onPickFiles: () => void;
  onRequestClear: () => void;
  onFormatChange: (value: AudioConvertFormat) => void;
  onBitrateChange: (value: number) => void;
  onSampleRateChange: (value: string) => void;
  onChannelsChange: (value: string) => void;
  onVolumeChange: (value: number) => void;
  onOpenExportDialog: () => void;
};

export function AudioConvertToolbar({
  format,
  bitrate,
  sampleRate,
  channels,
  volume,
  baseItems,
  hasTracks,
  importing,
  exporting,
  toolsAvailable,
  onPickFiles,
  onRequestClear,
  onFormatChange,
  onBitrateChange,
  onSampleRateChange,
  onChannelsChange,
  onVolumeChange,
  onOpenExportDialog,
}: AudioConvertToolbarProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const lossless = isLossless(format);

  return (
    <ToolLayoutToolbar
      left={
        <>
          <ToolActionButton
            label={t('audioConvertTool.selectFiles')}
            icon={MusicNotes}
            variant="secondary"
            disabled={exporting || importing}
            onPress={onPickFiles}
          />
          <ToolActionButton
            label={t('audioConvertTool.clearList')}
            icon={X}
            variant="tertiary"
            disabled={exporting || !hasTracks}
            onPress={onRequestClear}
          />
          <ToolbarSelect
            id={`${fieldId}-format`}
            label={t('audioConvertTool.format')}
            value={format}
            display={formatOptionLabel(t, format)}
            items={baseItems.format}
            disabled={exporting}
            widthClass="w-[120px]"
            onChange={(value) => onFormatChange(value as AudioConvertFormat)}
          />
          <ToolbarSelect
            id={`${fieldId}-bitrate`}
            label={t('audioConvertTool.bitrate')}
            value={String(bitrate)}
            display={
              lossless
                ? t('audioConvertTool.notApplicable')
                : t('audioConvertTool.bitrateValue', { value: bitrate })
            }
            items={baseItems.bitrate}
            disabled={exporting || lossless}
            muted={lossless}
            widthClass="w-[112px]"
            onChange={(value) => onBitrateChange(Number(value))}
          />
          <ToolbarSelect
            id={`${fieldId}-sample-rate`}
            label={t('audioConvertTool.sampleRate')}
            value={sampleRate}
            display={sampleRateOptionLabel(t, sampleRate)}
            items={baseItems.sampleRate}
            disabled={exporting}
            widthClass="w-[120px]"
            onChange={onSampleRateChange}
          />
          <ToolbarSelect
            id={`${fieldId}-channels`}
            label={t('audioConvertTool.channels')}
            value={channels}
            display={channelsOptionLabel(t, channels)}
            items={baseItems.channels}
            disabled={exporting}
            widthClass="w-[112px]"
            onChange={onChannelsChange}
          />
          <AudioVolumeField
            label={t('audioConvertTool.volume')}
            control={{
              value: volume,
              display: t('audioConvertTool.volumeValue', { value: volume }),
              inherited: false,
              // 全局音量不是逐条覆盖，不显示覆盖圆点。
              overridden: false,
              disabled: exporting,
              ariaLabel: t('audioConvertTool.volume'),
              onChange: onVolumeChange,
            }}
          />
        </>
      }
      right={
        <ToolActionButton
          label={t('audioConvertTool.export')}
          icon={DownloadSimple}
          variant="primary"
          disabled={!hasTracks || exporting || importing || !toolsAvailable}
          onPress={onOpenExportDialog}
        />
      }
    />
  );
}
