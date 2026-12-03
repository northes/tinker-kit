import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Copy,
  DownloadSimple,
  FolderOpen,
  MusicNotes,
  SpinnerGap,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { LuInbox } from 'react-icons/lu';

import { formatBackendError } from '../lib/backend-error';
import {
  type AudioConvertExportItem,
  type AudioConvertFormat,
  type AudioConvertItemResult,
  type AudioConvertTrack,
  getAudioConvertBackend,
  listenAudioConvertProgress,
} from '../lib/audioConvertBackend';
import {
  useAudioPreview,
  type AudioPreviewMode,
  type AudioPreviewRequest,
} from '../lib/audioPreview';
import { hostOS } from '../app/window-appearance';
import { AudioExportDialog } from './AudioExportDialog';
import { ConfirmDialog } from './ConfirmDialog';
import {
  AUDIO_VOLUME_DEFAULT,
  AudioTrackRow,
  AudioVolumeField,
  type TrackVolumeControl,
} from './AudioTrackRow';
import { useFileDrop } from './fileDrop';
import { toast } from './ui/toast';
import {
  ToolActionButton,
  ToolEmptyState,
  ToolHeaderField,
  ToolLayout,
  ToolLayoutContent,
  ToolLayoutFooter,
  ToolLayoutToolbar,
  type Icon,
} from './shared';
import { ScrollArea } from './ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';

type FormatOption = {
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
const DEFAULT_BITRATE = 192;
const SAMPLE_RATES = [22050, 44100, 48000, 96000] as const;
const MAX_RECENT_DIRS = 3;

// 采样率与声道的「跟随源」全局值；行内继承用独立哨兵，两者不能混用。
const SOURCE_VALUE = 'source';
const INHERIT_VALUE = 'inherit';

const FFMPEG_INSTALL_MAC = 'brew install ffmpeg';
const FFMPEG_INSTALL_WINDOWS = 'winget install Gyan.FFmpeg';
const FFMPEG_INSTALL_LINUX = 'sudo apt install ffmpeg';

type FfmpegInstallRow = {
  command: string;
  labelKey?: 'ffmpegInstallWindows' | 'ffmpegInstallLinux';
};

function getFfmpegInstallRows(): FfmpegInstallRow[] {
  if (hostOS === 'darwin') {
    return [{ command: FFMPEG_INSTALL_MAC }];
  }
  return [
    { command: FFMPEG_INSTALL_WINDOWS, labelKey: 'ffmpegInstallWindows' },
    { command: FFMPEG_INSTALL_LINUX, labelKey: 'ffmpegInstallLinux' },
  ];
}

type TrackOverride = {
  format?: AudioConvertFormat;
  bitrate?: number;
  sampleRate?: string;
  channels?: string;
  volume?: number;
};

type TrackItem = AudioConvertTrack & {
  progress?: { done: number; total: number };
  result?: AudioConvertItemResult;
};

type EffectiveTrackSettings = {
  format: AudioConvertFormat;
  bitrate: number;
  sampleRate: string;
  channels: string;
  volume: number;
};

function baseName(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function isLossless(format: AudioConvertFormat) {
  return AUDIO_CONVERT_FORMATS.find((item) => item.value === format)?.lossless ?? false;
}

function resolveTrackSettings(
  track: AudioConvertTrack,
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
function buildPreviewRequest(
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

// 空态用已安装的 lucide 收件箱，避开侧栏 Waveform；ToolEmptyState 只接受 phosphor 图标。
const emptyStateIcon = (({ className }: { className?: string }) => (
  <LuInbox className={className} aria-hidden />
)) as unknown as Icon;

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

export default function AudioConvertTool({ active }: { active?: boolean }) {
  const { t } = useTranslation();
  const fieldId = useId();
  const [tracks, setTracks] = useState<TrackItem[]>([]);
  const [overrides, setOverrides] = useState<Record<string, TrackOverride>>({});
  const [format, setFormat] = useState<AudioConvertFormat>('mp3');
  const [bitrate, setBitrate] = useState<number>(DEFAULT_BITRATE);
  const [sampleRate, setSampleRate] = useState<string>(SOURCE_VALUE);
  const [channels, setChannels] = useState<string>(SOURCE_VALUE);
  const [volume, setVolume] = useState<number>(AUDIO_VOLUME_DEFAULT);
  const [toolsReady, setToolsReady] = useState<boolean | null>(null);
  const [frontendError, setFrontendError] = useState('');
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFolder, setExportFolder] = useState('');
  const [canceled, setCanceled] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  // 失败明细与参数展开互不牵连：警告按钮只控制失败原因本身。
  const [failuresOpen, setFailuresOpen] = useState<string[]>([]);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportTargetDir, setExportTargetDir] = useState('');
  const [recentDirs, setRecentDirs] = useState<string[]>([]);
  const [keepStructure, setKeepStructure] = useState(true);
  // 待确认移除的音频行；非空时弹出确认，确认后才丢弃该行与其覆盖参数。
  const [pendingRemove, setPendingRemove] = useState<TrackItem | null>(null);
  // 清空列表会连带丢掉各行的单独设置，与移除单行一样需要确认。
  const [confirmClear, setConfirmClear] = useState(false);
  const runIDRef = useRef('');
  const tracksRef = useRef<TrackItem[]>([]);

  tracksRef.current = tracks;

  const showPreviewError = useCallback(
    (error?: unknown) => {
      toast.add({
        // 后端已带 i18n key；<audio> 自身失败没有错误体，用通用文案兼容。
        title: formatBackendError(error) || t('audioConvertTool.previewFailed'),
        type: 'error',
      });
    },
    [t],
  );
  const preview = useAudioPreview(showPreviewError);
  const { setVolume: setPreviewVolume, stop: stopPreview, toggle: togglePreview } = preview;
  const previewPathRef = useRef('');
  previewPathRef.current = preview.state.path;

  // 播放中的音量取该行当前生效值：拖全局或行内滑块都立即作用到同一个增益节点。
  const previewVolume = overrides[preview.state.path]?.volume ?? volume;
  useEffect(() => {
    setPreviewVolume(previewVolume);
  }, [previewVolume, setPreviewVolume]);

  // 调整后试听的音频是按当时参数转码的；当前生效参数一变，旧音频不再代表现在的设置，
  // 直接停播并清掉进度，避免用户在过期参数下做判断。
  const previewRequest = preview.state.request;
  useEffect(() => {
    if (previewRequest?.mode !== 'adjusted') return;
    const track = tracks.find((item) => item.path === previewRequest.path);
    if (!track) return;
    const effective = resolveTrackSettings(track, overrides[track.path] ?? {}, {
      format,
      bitrate,
      sampleRate,
      channels,
      volume,
    });
    const next = buildPreviewRequest(track, effective, 'adjusted');
    if (
      next.format !== previewRequest.format ||
      next.bitrateKbps !== previewRequest.bitrateKbps ||
      next.sampleRate !== previewRequest.sampleRate ||
      next.channels !== previewRequest.channels
    ) {
      stopPreview();
    }
  }, [
    previewRequest,
    tracks,
    overrides,
    format,
    bitrate,
    sampleRate,
    channels,
    volume,
    stopPreview,
  ]);

  // 标签保持常驻挂载，卸载不会随切换发生；失去焦点时就停播并清掉本次试听临时文件。
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    // 只处理从激活到失焦的切换，避免挂载时就清掉别的标签正在用的试听文件。
    if (!wasActive || active) return;
    stopPreview();
    void getAudioConvertBackend()
      .then((backend) => backend.releasePreviews())
      .catch(() => {});
  }, [active, stopPreview]);

  const lossless = isLossless(format);
  const toolsAvailable = toolsReady === true;
  const ffmpegInstallRows = useMemo(() => getFfmpegInstallRows(), []);

  const copyInstallCommand = useCallback(
    async (command: string) => {
      try {
        await navigator.clipboard.writeText(command);
        toast.add({ title: t('toast.copied', { value: t('audioConvertTool.installCommand') }) });
      } catch {
        toast.add({ title: t('toast.copyFailed'), type: 'error' });
      }
    },
    [t],
  );

  useEffect(() => {
    let canceledRequest = false;
    void getAudioConvertBackend()
      .then((backend) => backend.probeTools())
      .then((status) => {
        if (!canceledRequest) setToolsReady(status.ffmpeg && status.ffprobe);
      })
      .catch((error) => {
        if (canceledRequest) return;
        setToolsReady(false);
        setFrontendError(formatBackendError(error));
      });
    return () => {
      canceledRequest = true;
    };
  }, []);

  const addPaths = useCallback(
    async (paths: string[]) => {
      const normalized = [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
      if (!normalized.length) return;
      setFrontendError('');
      setImporting(true);
      try {
        const backend = await getAudioConvertBackend();
        // 逐来源展开成音频行；单个来源失败不影响其它来源。
        const outcomes = await Promise.all(
          normalized.map(async (path) => {
            try {
              return { path, items: await backend.listAudios(path) };
            } catch (error) {
              return { path, error };
            }
          }),
        );
        const seen = new Set(tracksRef.current.map((track) => track.path));
        const added: TrackItem[] = [];
        for (const outcome of outcomes) {
          if ('error' in outcome) {
            toast.add({
              title: t('audioConvertTool.sourceReadFailed', { name: baseName(outcome.path) }),
              description: formatBackendError(outcome.error),
              type: 'error',
            });
            continue;
          }
          const { path, items } = outcome;
          if (!items.length) {
            toast.add({
              title: t('audioConvertTool.noAudioInSource', { name: baseName(path) }),
              type: 'warning',
            });
            continue;
          }
          for (const item of items) {
            if (seen.has(item.path)) continue;
            seen.add(item.path);
            added.push({ ...item });
          }
        }
        if (added.length) {
          setTracks((current) => [...current, ...added]);
          setCanceled(false);
        }
      } catch (error) {
        setFrontendError(formatBackendError(error));
      } finally {
        setImporting(false);
      }
    },
    [t],
  );

  const fileDrop = useFileDrop({
    id: 'audio-convert-drop',
    enabled: !exporting && !importing,
    pick: {
      Title: t('audioConvertTool.selectFilesTitle'),
      CanChooseFiles: true,
      CanChooseDirectories: true,
      AllowsMultipleSelection: true,
    },
    onPaths: (paths) => void addPaths(paths),
    onError: (error) => setFrontendError(formatBackendError(error)),
  });

  const openFolder = useCallback(
    async (path: string) => {
      try {
        const backend = await getAudioConvertBackend();
        await backend.openFolder(path);
      } catch (error) {
        toast.add({
          title: formatBackendError(error) || t('audioConvertTool.folderOpenFailed'),
          type: 'error',
        });
      }
    },
    [t],
  );

  const removeTrack = useCallback(
    (path: string) => {
      setTracks((current) => current.filter((track) => track.path !== path));
      setOverrides((current) => {
        if (!(path in current)) return current;
        const next = { ...current };
        delete next[path];
        return next;
      });
      setExpanded((current) => current.filter((item) => item !== path));
      setFailuresOpen((current) => current.filter((item) => item !== path));
      if (previewPathRef.current === path) stopPreview();
    },
    [stopPreview],
  );

  const clearTracks = useCallback(() => {
    setTracks([]);
    setOverrides({});
    setExpanded([]);
    setFailuresOpen([]);
    setCanceled(false);
    stopPreview();
  }, [stopPreview]);

  useEffect(() => {
    return listenAudioConvertProgress((progress) => {
      if (progress.runID !== runIDRef.current) return;
      setTracks((current) =>
        current.map((track, index) => {
          if (index !== progress.itemIndex) return track;
          return {
            ...track,
            progress: { done: progress.processed, total: progress.total },
          };
        }),
      );
    });
  }, []);

  const rememberOutputDir = useCallback((outputDir: string) => {
    const value = outputDir.trim();
    if (!value) return;
    setRecentDirs((current) =>
      [value, ...current.filter((item) => item !== value)].slice(0, MAX_RECENT_DIRS),
    );
  }, []);

  // 目录选择交给 Go 侧的非模态系统面板；放在渲染进程会变成窗口 sheet，在这条路径上会静默失败。
  const pickOutputDir = useCallback(async () => {
    try {
      const backend = await getAudioConvertBackend();
      const picked = (await backend.chooseDirectory()).trim();
      // 空串表示用户取消：弹窗保持原状，只给一条中性提示。
      if (!picked) {
        toast.add({ title: t('audioConvertTool.folderSelectionCanceled') });
        return;
      }
      setExportTargetDir(picked);
      rememberOutputDir(picked);
    } catch (error) {
      toast.add({
        title: t('audioConvertTool.folderPickFailed'),
        description: formatBackendError(error),
        type: 'error',
      });
    }
  }, [rememberOutputDir, t]);

  const startExport = useCallback(async () => {
    if (!tracks.length || exporting || !toolsAvailable || !exportTargetDir.trim()) return;
    const outputDir = exportTargetDir.trim();
    setFrontendError('');
    setCanceled(false);
    setExportDialogOpen(false);
    setTracks((current) =>
      current.map((track) => ({ ...track, result: undefined, progress: undefined })),
    );
    const globals: EffectiveTrackSettings = { format, bitrate, sampleRate, channels, volume };
    const items: AudioConvertExportItem[] = tracks.map((track) => {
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
    const runID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    runIDRef.current = runID;
    setExporting(true);
    try {
      const backend = await getAudioConvertBackend();
      const result = await backend.convertExport({
        runID,
        items,
        outputDir,
        keepStructure,
      });
      rememberOutputDir(outputDir);
      setExportFolder(outputDir);
      const byPath = new Map(result.items.map((item) => [item.path, item]));
      setTracks((current) =>
        current.map((track) => {
          const row = byPath.get(track.path);
          if (!row) return track;
          return {
            ...track,
            progress: { done: row.processed, total: row.total },
            result: row,
          };
        }),
      );
      if (result.cancelled) setCanceled(true);
    } catch (error) {
      setFrontendError(formatBackendError(error));
    } finally {
      setExporting(false);
    }
  }, [
    bitrate,
    channels,
    exportTargetDir,
    exporting,
    format,
    keepStructure,
    overrides,
    rememberOutputDir,
    sampleRate,
    toolsAvailable,
    tracks,
    volume,
  ]);

  const cancelExport = useCallback(async () => {
    const runID = runIDRef.current;
    if (!runID) return;
    try {
      const backend = await getAudioConvertBackend();
      await backend.cancelExport(runID);
    } catch (error) {
      setFrontendError(formatBackendError(error));
    }
  }, []);

  const toggleExpanded = useCallback((path: string) => {
    setExpanded((current) =>
      current.includes(path) ? current.filter((item) => item !== path) : [...current, path],
    );
  }, []);

  const toggleFailures = useCallback((path: string) => {
    setFailuresOpen((current) =>
      current.includes(path) ? current.filter((item) => item !== path) : [...current, path],
    );
  }, []);

  const updateOverride = useCallback((path: string, patch: Partial<TrackOverride>) => {
    setOverrides((current) => {
      const next = { ...current };
      next[path] = { ...(next[path] ?? {}), ...patch };
      return next;
    });
  }, []);

  const removeOverrideField = useCallback((path: string, field: keyof TrackOverride) => {
    setOverrides((current) => {
      const existing = current[path];
      if (!existing || existing[field] === undefined) return current;
      const record = { ...existing };
      delete record[field];
      const next = { ...current };
      if (Object.keys(record).length) next[path] = record;
      else delete next[path];
      return next;
    });
  }, []);

  // 整批进度：单条事件只有 0/1，这里按行状态聚合成「已导出 n/总数」。
  const exportProgress = useMemo(() => {
    if (!tracks.length) return null;
    const done = tracks.filter((track) => {
      if (track.result) {
        return track.result.total > 0 && track.result.processed >= track.result.total;
      }
      const progress = track.progress;
      return !!progress && progress.total > 0 && progress.done >= progress.total;
    }).length;
    if (!exporting && done === 0) return null;
    return { done, total: tracks.length };
  }, [exporting, tracks]);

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

  const formatItems = useMemo(
    () =>
      AUDIO_CONVERT_FORMATS.map((item) => ({
        value: item.value,
        label: t(`audioConvertTool.formats.${item.value}`),
      })),
    [t],
  );

  const bitrateItems = useMemo(
    () =>
      AUDIO_CONVERT_BITRATES.map((value) => ({
        value: String(value),
        label: t('audioConvertTool.bitrateValue', { value }),
      })),
    [t],
  );

  const sampleRateItems = useMemo(
    () => [
      { value: SOURCE_VALUE, label: t('audioConvertTool.followSource') },
      ...SAMPLE_RATES.map((value) => ({
        value: String(value),
        label: t('audioConvertTool.sampleRateValue', { value: value / 1000 }),
      })),
    ],
    [t],
  );

  const channelItems = useMemo(
    () => [
      { value: SOURCE_VALUE, label: t('audioConvertTool.followSource') },
      { value: '1', label: t('audioConvertTool.channelMono') },
      { value: '2', label: t('audioConvertTool.channelStereo') },
    ],
    [t],
  );

  const sampleRateLabel = useCallback(
    (value: string) =>
      value === SOURCE_VALUE
        ? t('audioConvertTool.followSource')
        : t('audioConvertTool.sampleRateValue', { value: Number(value) / 1000 }),
    [t],
  );

  const channelsLabel = useCallback(
    (value: string) => {
      if (value === SOURCE_VALUE) return t('audioConvertTool.followSource');
      return value === '1'
        ? t('audioConvertTool.channelMono')
        : t('audioConvertTool.channelStereo');
    },
    [t],
  );

  const formatLabel = useCallback(
    (value: AudioConvertFormat) => t(`audioConvertTool.formats.${value}`),
    [t],
  );

  // 行内音量：继承时显示生效值并附带「跟随全局（xx%）」提示，覆盖后提供复位。
  const buildVolumeControl = useCallback(
    ({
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
    }): TrackVolumeControl => {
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
        followHint: inherited
          ? t('audioConvertTool.followGlobalValue', { value: display })
          : undefined,
        // 复位按钮显示的是当前全局音量，而不是该行已覆盖的值。
        resetLabel: t('audioConvertTool.followGlobalValue', {
          value: t('audioConvertTool.volumeValue', { value: globalValue }),
        }),
        onChange,
        onReset,
      };
    },
    [t],
  );

  // 每行四个字段共享同一套下拉项；首项固定为「跟随全局」，label 带当前全局生效值。
  const inheritItems = useMemo(
    () => ({
      format: [
        {
          value: INHERIT_VALUE,
          label: t('audioConvertTool.followGlobalValue', { value: formatLabel(format) }),
        },
        ...formatItems,
      ],
      bitrate: [
        {
          value: INHERIT_VALUE,
          label: t('audioConvertTool.followGlobalValue', {
            value: t('audioConvertTool.bitrateValue', { value: bitrate }),
          }),
        },
        ...bitrateItems,
      ],
      sampleRate: [
        {
          value: INHERIT_VALUE,
          label: t('audioConvertTool.followGlobalValue', {
            value: sampleRateLabel(sampleRate),
          }),
        },
        ...sampleRateItems,
      ],
      channels: [
        {
          value: INHERIT_VALUE,
          label: t('audioConvertTool.followGlobalValue', {
            value: channelsLabel(channels),
          }),
        },
        ...channelItems,
      ],
    }),
    [
      bitrate,
      bitrateItems,
      channelItems,
      channels,
      channelsLabel,
      format,
      formatItems,
      formatLabel,
      sampleRate,
      sampleRateItems,
      sampleRateLabel,
      t,
    ],
  );

  const statusLabel = (track: TrackItem) => {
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
  };

  return (
    <ToolLayout>
      <ToolLayoutToolbar
        left={
          <>
            <ToolActionButton
              label={t('audioConvertTool.selectFiles')}
              icon={MusicNotes}
              variant="secondary"
              disabled={exporting || importing}
              onPress={() => void fileDrop.pick()}
            />
            <ToolActionButton
              label={t('audioConvertTool.clearList')}
              icon={X}
              variant="tertiary"
              disabled={exporting || !tracks.length}
              onPress={() => setConfirmClear(true)}
            />
            <ToolbarSelect
              id={`${fieldId}-format`}
              label={t('audioConvertTool.format')}
              value={format}
              display={formatLabel(format)}
              items={formatItems}
              disabled={exporting}
              widthClass="w-[120px]"
              onChange={(value) => setFormat(value as AudioConvertFormat)}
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
              items={bitrateItems}
              disabled={exporting || lossless}
              muted={lossless}
              widthClass="w-[112px]"
              onChange={(value) => setBitrate(Number(value))}
            />
            <ToolbarSelect
              id={`${fieldId}-sample-rate`}
              label={t('audioConvertTool.sampleRate')}
              value={sampleRate}
              display={sampleRateLabel(sampleRate)}
              items={sampleRateItems}
              disabled={exporting}
              widthClass="w-[120px]"
              onChange={setSampleRate}
            />
            <ToolbarSelect
              id={`${fieldId}-channels`}
              label={t('audioConvertTool.channels')}
              value={channels}
              display={channelsLabel(channels)}
              items={channelItems}
              disabled={exporting}
              widthClass="w-[112px]"
              onChange={setChannels}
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
                onChange: setVolume,
              }}
            />
          </>
        }
        right={
          <ToolActionButton
            label={t('audioConvertTool.export')}
            icon={DownloadSimple}
            variant="primary"
            disabled={!tracks.length || exporting || importing || !toolsAvailable}
            onPress={() => setExportDialogOpen(true)}
          />
        }
      />

      <ToolLayoutContent>
        <div
          className={`flex h-full min-h-0 min-w-0 flex-col gap-2 rounded-lg ${
            fileDrop.over ? 'ring-1 ring-ring/40' : ''
          }`}
          {...fileDrop.dropProps}
        >
          {toolsReady === false ? (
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
                        onClick={() => void copyInstallCommand(row.command)}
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
          ) : null}
          {frontendError ? (
            <p role="alert" className="m-0 px-1 text-[11px] text-destructive">
              {frontendError}
            </p>
          ) : null}
          {tracks.length ? (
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
                  const effective = resolveTrackSettings(track, override, {
                    format,
                    bitrate,
                    sampleRate,
                    channels,
                    volume,
                  });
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
                      status={statusLabel(track)}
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
                      onToggleFailures={() => toggleFailures(track.path)}
                      onOpenFolder={() => void openFolder(track.root || track.path)}
                      onRemove={() => setPendingRemove(track)}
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
                        mode: preview.state.path === track.path ? preview.state.mode : null,
                        playing: preview.state.path === track.path && preview.state.playing,
                        preparing: preview.state.path === track.path && preview.state.preparing,
                        progress: preview.state.path === track.path ? preview.state.progress : 0,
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
                        onToggle: (mode) =>
                          togglePreview(buildPreviewRequest(track, effective, mode)),
                      }}
                      expanded={isExpanded}
                      onToggleExpanded={() => toggleExpanded(track.path)}
                      expandLabel={t('audioConvertTool.expandTrack', { name: track.name })}
                      collapseLabel={t('audioConvertTool.collapseTrack', { name: track.name })}
                      changedFields={changedFieldCount}
                      changedFieldsLabel={t('audioConvertTool.changedFields', {
                        total: changedFieldCount,
                      })}
                      volume={buildVolumeControl({
                        value: effective.volume,
                        globalValue: volume,
                        inherited: override.volume === undefined,
                        disabled: exporting,
                        ariaLabel: fieldForTrack(
                          t('audioConvertTool.volume'),
                          override.volume !== undefined,
                        ),
                        trackName: track.name,
                        overridden: override.volume !== undefined,
                        onChange: (value) => updateOverride(track.path, { volume: value }),
                        onReset: () => removeOverrideField(track.path, 'volume'),
                      })}
                      fields={{
                        format: {
                          value: override.format ?? INHERIT_VALUE,
                          display: formatLabel(effective.format),
                          inherited: override.format === undefined,
                          disabled: exporting,
                          items: inheritItems.format,
                          ariaLabel: fieldForTrack(
                            t('audioConvertTool.format'),
                            override.format !== undefined,
                          ),
                          onChange: (value) => {
                            if (value === INHERIT_VALUE) {
                              removeOverrideField(track.path, 'format');
                              return;
                            }
                            updateOverride(track.path, {
                              format: value as AudioConvertFormat,
                            });
                          },
                        },
                        bitrate: {
                          value:
                            override.bitrate === undefined
                              ? INHERIT_VALUE
                              : String(override.bitrate),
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
                              removeOverrideField(track.path, 'bitrate');
                              return;
                            }
                            updateOverride(track.path, { bitrate: Number(value) });
                          },
                        },
                        sampleRate: {
                          value: override.sampleRate ?? INHERIT_VALUE,
                          display: sampleRateLabel(effective.sampleRate),
                          inherited: override.sampleRate === undefined,
                          disabled: exporting,
                          items: inheritItems.sampleRate,
                          ariaLabel: fieldForTrack(
                            t('audioConvertTool.sampleRate'),
                            override.sampleRate !== undefined,
                          ),
                          onChange: (value) => {
                            if (value === INHERIT_VALUE) {
                              removeOverrideField(track.path, 'sampleRate');
                              return;
                            }
                            updateOverride(track.path, { sampleRate: value });
                          },
                        },
                        channels: {
                          value: override.channels ?? INHERIT_VALUE,
                          display: channelsLabel(effective.channels),
                          inherited: override.channels === undefined,
                          disabled: exporting,
                          items: inheritItems.channels,
                          ariaLabel: fieldForTrack(
                            t('audioConvertTool.channels'),
                            override.channels !== undefined,
                          ),
                          onChange: (value) => {
                            if (value === INHERIT_VALUE) {
                              removeOverrideField(track.path, 'channels');
                              return;
                            }
                            updateOverride(track.path, { channels: value });
                          },
                        },
                      }}
                    />
                  );
                })}
              </ul>
            </ScrollArea>
          ) : (
            <ToolEmptyState
              icon={emptyStateIcon}
              title={t('audioConvertTool.emptyTitle')}
              hint={t('audioConvertTool.emptyHint')}
            />
          )}
        </div>
      </ToolLayoutContent>

      <ToolLayoutFooter>
        <div className="flex items-center justify-between gap-3 pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
            {tracks.length ? (
              <span>{t('audioConvertTool.audioCount', { total: tracks.length })}</span>
            ) : null}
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
                onPress={() => void openFolder(exportFolder)}
              />
            ) : null}
            {exporting ? (
              <ToolActionButton
                label={t('audioConvertTool.cancelExport')}
                variant="secondary"
                onPress={() => void cancelExport()}
              />
            ) : null}
          </div>
        </div>
      </ToolLayoutFooter>

      <AudioExportDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        outputDir={exportTargetDir}
        recentDirs={recentDirs}
        keepStructure={keepStructure}
        count={tracks.length}
        onKeepStructureChange={setKeepStructure}
        onSelectOutputDir={setExportTargetDir}
        onChooseFolder={() => void pickOutputDir()}
        onConfirm={() => void startExport()}
      />

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={t('audioConvertTool.clearConfirmTitle')}
        description={t('audioConvertTool.clearConfirmDescription', { count: tracks.length })}
        confirmLabel={t('audioConvertTool.clearConfirmAction')}
        destructive
        onConfirm={() => {
          clearTracks();
          setConfirmClear(false);
        }}
      />

      <ConfirmDialog
        open={pendingRemove !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemove(null);
        }}
        title={t('audioConvertTool.removeConfirmTitle')}
        description={
          pendingRemove
            ? t('audioConvertTool.removeConfirmDescription', { name: pendingRemove.name })
            : undefined
        }
        confirmLabel={t('audioConvertTool.removeConfirmAction')}
        destructive
        onConfirm={() => {
          if (!pendingRemove) return;
          removeTrack(pendingRemove.path);
          setPendingRemove(null);
        }}
      />
    </ToolLayout>
  );
}
