import type { TFunction } from 'i18next';

import { hostOS } from '../../app/window-appearance';
import type {
  AudioConvertExportItem,
  AudioConvertFormat,
  AudioConvertItemResult,
  AudioConvertTrack,
} from '../../lib/audioConvertBackend';
import type { AudioPreviewMode, AudioPreviewRequest } from '../../lib/audioPreview';
import type { TrackFieldOption, TrackVolumeControl } from '../AudioTrackRow';

export type FormatOption = {
  value: AudioConvertFormat;
  lossless: boolean;
};

export const AUDIO_CONVERT_FORMATS: FormatOption[] = [
  { value: 'mp3', lossless: false },
  { value: 'm4a', lossless: false },
  { value: 'wav', lossless: true },
  { value: 'flac', lossless: true },
  { value: 'ogg', lossless: false },
  { value: 'opus', lossless: false },
  { value: 'aiff', lossless: true },
  { value: 'alac', lossless: true },
  { value: 'ac3', lossless: false },
  { value: 'wma', lossless: false },
];

export const AUDIO_CONVERT_BITRATES = [64, 96, 128, 160, 192, 256, 320] as const;
export const DEFAULT_BITRATE = 192;
export const SAMPLE_RATES = [22050, 44100, 48000, 96000] as const;
export const MAX_RECENT_DIRS = 3;

// 采样率与声道的「跟随源」全局值；行内继承用独立哨兵，两者不能混用。
export const SOURCE_VALUE = 'source';
export const INHERIT_VALUE = 'inherit';

const FFMPEG_INSTALL_MAC = 'brew install ffmpeg';
const FFMPEG_INSTALL_WINDOWS = 'winget install Gyan.FFmpeg';
const FFMPEG_INSTALL_LINUX = 'sudo apt install ffmpeg';

export type FfmpegInstallRow = {
  command: string;
  labelKey?: 'ffmpegInstallWindows' | 'ffmpegInstallLinux';
};

export function getFfmpegInstallRows(): FfmpegInstallRow[] {
  if (hostOS === 'darwin') {
    return [{ command: FFMPEG_INSTALL_MAC }];
  }
  return [
    { command: FFMPEG_INSTALL_WINDOWS, labelKey: 'ffmpegInstallWindows' },
    { command: FFMPEG_INSTALL_LINUX, labelKey: 'ffmpegInstallLinux' },
  ];
}

export type TrackOverride = {
  format?: AudioConvertFormat;
  bitrate?: number;
  sampleRate?: string;
  channels?: string;
  volume?: number;
};

export type TrackItem = AudioConvertTrack & {
  progress?: { done: number; total: number };
  result?: AudioConvertItemResult;
};

export type EffectiveTrackSettings = {
  format: AudioConvertFormat;
  bitrate: number;
  sampleRate: string;
  channels: string;
  volume: number;
};

export type AudioSelectItems = {
  format: TrackFieldOption[];
  bitrate: TrackFieldOption[];
  sampleRate: TrackFieldOption[];
  channels: TrackFieldOption[];
};

export function baseName(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function isLossless(format: AudioConvertFormat) {
  return AUDIO_CONVERT_FORMATS.find((item) => item.value === format)?.lossless ?? false;
}

export function resolveTrackSettings(
  _track: AudioConvertTrack,
  override: TrackOverride,
  globals: EffectiveTrackSettings,
): EffectiveTrackSettings {
  return {
    format: override.format ?? globals.format,
    bitrate: override.bitrate ?? globals.bitrate,
    sampleRate: override.sampleRate ?? globals.sampleRate,
    channels: override.channels ?? globals.channels,
    volume: override.volume ?? globals.volume,
  };
}

// 试听请求与导出共用同一套「生效参数 → 后端字段」映射：无损格式不带码率，跟随源用 0 表示。
export function buildPreviewRequest(
  track: AudioConvertTrack,
  effective: EffectiveTrackSettings,
  mode: AudioPreviewMode,
): AudioPreviewRequest {
  return {
    path: track.path,
    mode,
    format: effective.format,
    bitrateKbps: isLossless(effective.format) ? 0 : effective.bitrate,
    sampleRate: effective.sampleRate === SOURCE_VALUE ? 0 : Number(effective.sampleRate),
    channels: effective.channels === SOURCE_VALUE ? 0 : Number(effective.channels),
  };
}

export function buildExportItems(
  tracks: TrackItem[],
  overrides: Record<string, TrackOverride>,
  globals: EffectiveTrackSettings,
): AudioConvertExportItem[] {
  return tracks.map((track) => {
    const resolved = resolveTrackSettings(track, overrides[track.path] ?? {}, globals);
    return {
      path: track.path,
      root: track.root,
      format: resolved.format,
      bitrateKbps: isLossless(resolved.format) ? 0 : resolved.bitrate,
      sampleRate: resolved.sampleRate === SOURCE_VALUE ? 0 : Number(resolved.sampleRate),
      channels: resolved.channels === SOURCE_VALUE ? 0 : Number(resolved.channels),
      volume: resolved.volume,
    };
  });
}

export function formatOptionLabel(t: TFunction, value: AudioConvertFormat) {
  return t(`audioConvertTool.formats.${value}`);
}

export function sampleRateOptionLabel(t: TFunction, value: string) {
  return value === SOURCE_VALUE
    ? t('audioConvertTool.followSource')
    : t('audioConvertTool.sampleRateValue', { value: Number(value) / 1000 });
}

export function channelsOptionLabel(t: TFunction, value: string) {
  if (value === SOURCE_VALUE) return t('audioConvertTool.followSource');
  return value === '1' ? t('audioConvertTool.channelMono') : t('audioConvertTool.channelStereo');
}

export function buildBaseSelectItems(t: TFunction): AudioSelectItems {
  return {
    format: AUDIO_CONVERT_FORMATS.map((item) => ({
      value: item.value,
      label: t(`audioConvertTool.formats.${item.value}`),
    })),
    bitrate: AUDIO_CONVERT_BITRATES.map((value) => ({
      value: String(value),
      label: t('audioConvertTool.bitrateValue', { value }),
    })),
    sampleRate: [
      { value: SOURCE_VALUE, label: t('audioConvertTool.followSource') },
      ...SAMPLE_RATES.map((value) => ({
        value: String(value),
        label: t('audioConvertTool.sampleRateValue', { value: value / 1000 }),
      })),
    ],
    channels: [
      { value: SOURCE_VALUE, label: t('audioConvertTool.followSource') },
      { value: '1', label: t('audioConvertTool.channelMono') },
      { value: '2', label: t('audioConvertTool.channelStereo') },
    ],
  };
}

// 每行四个字段共享同一套下拉项；首项固定为「跟随全局」，label 带当前全局生效值。
export function buildInheritSelectItems(
  t: TFunction,
  baseItems: AudioSelectItems,
  globals: Pick<EffectiveTrackSettings, 'format' | 'bitrate' | 'sampleRate' | 'channels'>,
): AudioSelectItems {
  return {
    format: [
      {
        value: INHERIT_VALUE,
        label: t('audioConvertTool.followGlobalValue', {
          value: formatOptionLabel(t, globals.format),
        }),
      },
      ...baseItems.format,
    ],
    bitrate: [
      {
        value: INHERIT_VALUE,
        label: t('audioConvertTool.followGlobalValue', {
          value: t('audioConvertTool.bitrateValue', { value: globals.bitrate }),
        }),
      },
      ...baseItems.bitrate,
    ],
    sampleRate: [
      {
        value: INHERIT_VALUE,
        label: t('audioConvertTool.followGlobalValue', {
          value: sampleRateOptionLabel(t, globals.sampleRate),
        }),
      },
      ...baseItems.sampleRate,
    ],
    channels: [
      {
        value: INHERIT_VALUE,
        label: t('audioConvertTool.followGlobalValue', {
          value: channelsOptionLabel(t, globals.channels),
        }),
      },
      ...baseItems.channels,
    ],
  };
}

// 行内音量：继承时显示生效值并附带「跟随全局（xx%）」提示，覆盖后提供复位。
export function buildVolumeControl(
  t: TFunction,
  {
    value,
    globalValue,
    inherited,
    disabled,
    ariaLabel,
    trackName,
    overridden,
    onChange,
    onReset,
  }: {
    value: number;
    globalValue: number;
    inherited: boolean;
    disabled: boolean;
    ariaLabel: string;
    // 行内音量要带上文件名与覆盖状态，工具栏的全局音量不传。
    trackName?: string;
    overridden?: boolean;
    onChange: (value: number) => void;
    onReset: () => void;
  },
): TrackVolumeControl {
  const display = t('audioConvertTool.volumeValue', { value });
  return {
    value,
    display,
    inherited,
    disabled,
    ariaLabel,
    // 触发器可访问名直接带当前数值，读屏 Tab 到按钮即可听到生效音量。
    triggerAriaLabel: trackName
      ? t(
          overridden
            ? 'audioConvertTool.volumeForTrackOverridden'
            : 'audioConvertTool.volumeForTrack',
          { name: trackName, value: display },
        )
      : t('audioConvertTool.volumeCurrent', { value: display }),
    followHint: inherited ? t('audioConvertTool.followGlobalValue', { value: display }) : undefined,
    // 复位按钮显示的是当前全局音量，而不是该行已覆盖的值。
    resetLabel: t('audioConvertTool.followGlobalValue', {
      value: t('audioConvertTool.volumeValue', { value: globalValue }),
    }),
    onChange,
    onReset,
  };
}

export function getTrackStatusLabel(
  t: TFunction,
  track: TrackItem,
  exporting: boolean,
  canceled: boolean,
) {
  if (track.result && !exporting) {
    const { failures, outputPath, renamed } = track.result;
    if (failures.length) {
      return t('audioConvertTool.resultFailed', { total: failures.length });
    }
    if (!outputPath) return t('audioConvertTool.notExported');
    const parts = [t('audioConvertTool.resultSucceeded', { total: 1 })];
    if (renamed) parts.push(t('audioConvertTool.resultRenamed', { total: 1 }));
    return parts.join(' · ');
  }
  const progress = track.progress;
  if (progress && progress.total > 0) {
    return t('audioConvertTool.progress', progress);
  }
  if (exporting) return t('audioConvertTool.statusWaiting');
  if (canceled) return t('audioConvertTool.notExported');
  return t('audioConvertTool.statusReady');
}
