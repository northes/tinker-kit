import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dialogs } from '@wailsio/runtime';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Copy,
  DownloadSimple,
  FolderOpen,
  FolderSimple,
  MusicNotes,
  SpinnerGap,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuInbox } from 'react-icons/lu';

import { formatBackendError } from '../lib/backend-error';
import {
  type AudioConvertFormat,
  type AudioConvertScanStatus,
  type AudioConvertSourceKind,
  getAudioConvertBackend,
  listenAudioConvertProgress,
  scanAudioSources,
  summarizeItemResult,
} from '../lib/audioConvertBackend';
import { hostOS } from '../app/window-appearance';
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
  extension: string;
  folderSuffix: string;
  lossless: boolean;
};

export const AUDIO_CONVERT_FORMATS: FormatOption[] = [
  { value: 'mp3', extension: 'mp3', folderSuffix: 'mp3', lossless: false },
  { value: 'm4a', extension: 'm4a', folderSuffix: 'm4a', lossless: false },
  { value: 'wav', extension: 'wav', folderSuffix: 'wav', lossless: true },
  { value: 'flac', extension: 'flac', folderSuffix: 'flac', lossless: true },
  { value: 'ogg', extension: 'ogg', folderSuffix: 'ogg', lossless: false },
  { value: 'opus', extension: 'opus', folderSuffix: 'opus', lossless: false },
  { value: 'aiff', extension: 'aiff', folderSuffix: 'aiff', lossless: true },
  { value: 'alac', extension: 'm4a', folderSuffix: 'alac', lossless: true },
  { value: 'ac3', extension: 'ac3', folderSuffix: 'ac3', lossless: false },
  { value: 'wma', extension: 'wma', folderSuffix: 'wma', lossless: false },
];

export const AUDIO_CONVERT_BITRATES = [64, 96, 128, 160, 192, 256, 320] as const;
const DEFAULT_BITRATE = 192;
const SAMPLE_RATES = [22050, 44100, 48000, 96000] as const;
const SOURCE_VALUE = 'source';

const FFMPEG_INSTALL_MAC = 'brew install ffmpeg';
const FFMPEG_INSTALL_WINDOWS = 'winget install Gyan.FFmpeg';
const FFMPEG_INSTALL_LINUX = 'sudo apt install ffmpeg';

type FfmpegInstallRow = { command: string; labelKey?: 'ffmpegInstallWindows' | 'ffmpegInstallLinux' };

function getFfmpegInstallRows(): FfmpegInstallRow[] {
  if (hostOS === 'darwin') {
    return [{ command: FFMPEG_INSTALL_MAC }];
  }
  return [
    { command: FFMPEG_INSTALL_WINDOWS, labelKey: 'ffmpegInstallWindows' },
    { command: FFMPEG_INSTALL_LINUX, labelKey: 'ffmpegInstallLinux' },
  ];
}

type SourceResult = {
  succeeded: number;
  failed: number;
  skipped: number;
  renamed: number;
  failures: { path: string; reason: string }[];
};

type SourceItem = {
  path: string;
  name: string;
  kind: AudioConvertSourceKind;
  status: AudioConvertScanStatus;
  count: number;
  detail?: string;
  progress?: { done: number; total: number };
  result?: SourceResult;
};

function baseName(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function isLossless(format: AudioConvertFormat) {
  return AUDIO_CONVERT_FORMATS.find((item) => item.value === format)?.lossless ?? false;
}

// 空态用已安装的 lucide 收件箱，避开侧栏 Waveform；ToolEmptyState 只接受 phosphor 图标。
const emptyStateIcon = (({ className }: { className?: string }) => (
  <LuInbox className={className} aria-hidden />
)) as unknown as Icon;

export default function AudioConvertTool({ active }: { active?: boolean }) {
  const { t } = useTranslation();
  const [sources, setSources] = useState<SourceItem[]>([]);
  const [format, setFormat] = useState<AudioConvertFormat>('mp3');
  const [bitrate, setBitrate] = useState<number>(DEFAULT_BITRATE);
  const [sampleRate, setSampleRate] = useState<string>(SOURCE_VALUE);
  const [channels, setChannels] = useState<string>(SOURCE_VALUE);
  const [toolsReady, setToolsReady] = useState<boolean | null>(null);
  const [frontendError, setFrontendError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportFolder, setExportFolder] = useState('');
  const [canceled, setCanceled] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const runIDRef = useRef('');
  const sourcesRef = useRef<SourceItem[]>([]);

  sourcesRef.current = sources;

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

  const scanSources = useCallback(
    async (targets: { path: string; kind: AudioConvertSourceKind }[]) => {
      if (!targets.length) return;
      const paths = targets.map((item) => item.path);
      setSources((current) =>
        current.map((item) =>
          paths.includes(item.path) ? { ...item, status: 'scanning', detail: undefined } : item,
        ),
      );
      try {
        const backend = await getAudioConvertBackend();
        const results = await scanAudioSources(backend, targets);
        const byPath = new Map(results.map((result) => [result.path, result]));
        setSources((current) =>
          current.map((item) => {
            const result = byPath.get(item.path);
            if (!result) return item;
            return {
              ...item,
              kind: result.kind,
              status: result.status,
              count: result.count,
              detail: result.detail ? formatBackendError(result.detail) : undefined,
            };
          }),
        );
      } catch (error) {
        const detail = formatBackendError(error);
        setSources((current) =>
          current.map((item) =>
            paths.includes(item.path) ? { ...item, status: 'failed', detail } : item,
          ),
        );
      }
    },
    [],
  );

  const addPaths = useCallback(
    (paths: string[]) => {
      const normalized = paths.map((path) => path.trim()).filter(Boolean);
      if (!normalized.length) return;
      const seen = new Set(sourcesRef.current.map((item) => item.path));
      const added: SourceItem[] = [];
      for (const path of normalized) {
        if (seen.has(path)) continue;
        seen.add(path);
        added.push({
          path,
          name: baseName(path),
          kind: 'file',
          status: 'scanning',
          count: 0,
        });
      }
      if (!added.length) return;
      setSources((current) => [...current, ...added]);
      void scanSources(added.map((item) => ({ path: item.path, kind: item.kind })));
    },
    [scanSources],
  );

  const fileDrop = useFileDrop({
    id: 'audio-convert-drop',
    enabled: !exporting,
    pick: {
      Title: t('audioConvertTool.selectFilesTitle'),
      CanChooseFiles: true,
      CanChooseDirectories: true,
      AllowsMultipleSelection: true,
    },
    onPaths: addPaths,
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

  const removeSource = useCallback((path: string) => {
    setSources((current) => current.filter((item) => item.path !== path));
    setExpanded((current) => current.filter((item) => item !== path));
  }, []);

  const clearSources = useCallback(() => {
    setSources([]);
    setExpanded([]);
    setCanceled(false);
  }, []);

  useEffect(() => {
    return listenAudioConvertProgress((progress) => {
      if (progress.runID !== runIDRef.current) return;
      setSources((current) =>
        current.map((item, index) => {
          if (index !== progress.itemIndex) return item;
          return {
            ...item,
            progress: { done: progress.processed, total: progress.total },
          };
        }),
      );
    });
  }, []);

  const chooseOutputDir = useCallback(async () => {
    const result = await Dialogs.OpenFile({
      Title: t('audioConvertTool.selectFolderTitle'),
      CanChooseFiles: false,
      CanChooseDirectories: true,
      CanCreateDirectories: true,
    } as Parameters<typeof Dialogs.OpenFile>[0]);
    const path = Array.isArray(result) ? result[0] : result;
    return path || '';
  }, [t]);

  const startExport = useCallback(async () => {
    if (!sources.length || exporting || !toolsAvailable) return;
    if (sources.some((item) => item.status === 'scanning')) return;
    const outputDir = await chooseOutputDir();
    if (!outputDir) return;
    setFrontendError('');
    setCanceled(false);
    setSources((current) =>
      current.map((item) => ({ ...item, result: undefined, progress: undefined })),
    );
    const runID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    runIDRef.current = runID;
    setExporting(true);
    try {
      const backend = await getAudioConvertBackend();
      const result = await backend.convertExport({
        runID,
        items: sources.map((item) => ({ type: item.kind, path: item.path })),
        outputDir,
        format,
        bitrateKbps: lossless ? 0 : bitrate,
        sampleRate: sampleRate === SOURCE_VALUE ? 0 : Number(sampleRate),
        channels: channels === SOURCE_VALUE ? 0 : Number(channels),
      });
      setExportFolder(outputDir);
      setSources((current) =>
        current.map((item, index) => {
          const row = result.items[index];
          if (!row) return item;
          const summary = summarizeItemResult(row);
          return {
            ...item,
            progress: { done: row.processed, total: row.total },
            result: summary,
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
    chooseOutputDir,
    exporting,
    format,
    lossless,
    sampleRate,
    sources,
    toolsAvailable,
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

  const virtualizer = useVirtualizer({
    count: sources.length,
    getScrollElement: () => viewport,
    estimateSize: () => 52,
    overscan: 8,
  });

  const stats = useMemo(() => {
    const folders = sources.filter((item) => item.kind === 'folder').length;
    const files = sources.length - folders;
    const totalAudio = sources.reduce((sum, item) => sum + (item.count || 0), 0);
    const scanning = sources.some((item) => item.status === 'scanning');
    return { folders, files, totalAudio, scanning };
  }, [sources]);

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

  return (
    <ToolLayout>
      <ToolLayoutToolbar
        left={
          <>
            <ToolActionButton
              label={t('audioConvertTool.selectFiles')}
              icon={MusicNotes}
              variant="secondary"
              disabled={exporting}
              onPress={() => void fileDrop.pick()}
            />
            <ToolActionButton
              label={t('audioConvertTool.clearList')}
              icon={X}
              variant="tertiary"
              disabled={exporting || !sources.length}
              onPress={clearSources}
            />
          </>
        }
        right={
          <ToolActionButton
            label={t('audioConvertTool.export')}
            icon={DownloadSimple}
            variant="primary"
            disabled={!sources.length || exporting || !toolsAvailable || stats.scanning}
            onPress={() => void startExport()}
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
          <div className="flex min-w-0 flex-wrap items-end gap-4 pb-2">
            <ToolHeaderField label={t('audioConvertTool.format')} htmlFor="audio-convert-format">
              <Select
                value={format}
                items={formatItems}
                onValueChange={(value) => {
                  if (value) setFormat(value as AudioConvertFormat);
                }}
              >
                <SelectTrigger
                  id="audio-convert-format"
                  size="sm"
                  className="h-7 w-[132px] text-[11px]"
                  aria-label={t('audioConvertTool.format')}
                  disabled={exporting}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {formatItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </ToolHeaderField>
            {lossless ? null : (
              <ToolHeaderField label={t('audioConvertTool.bitrate')} htmlFor="audio-convert-bitrate">
                <Select
                  value={String(bitrate)}
                  items={bitrateItems}
                  onValueChange={(value) => {
                    if (value) setBitrate(Number(value));
                  }}
                >
                  <SelectTrigger
                    id="audio-convert-bitrate"
                    size="sm"
                    className="h-7 w-[116px] text-[11px]"
                    aria-label={t('audioConvertTool.bitrate')}
                    disabled={exporting}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {bitrateItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </ToolHeaderField>
            )}
            <ToolHeaderField label={t('audioConvertTool.sampleRate')} htmlFor="audio-convert-sample-rate">
              <Select
                value={sampleRate}
                items={sampleRateItems}
                onValueChange={(value) => value && setSampleRate(value)}
              >
                <SelectTrigger
                  id="audio-convert-sample-rate"
                  size="sm"
                  className="h-7 w-[124px] text-[11px]"
                  aria-label={t('audioConvertTool.sampleRate')}
                  disabled={exporting}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {sampleRateItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </ToolHeaderField>
            <ToolHeaderField label={t('audioConvertTool.channels')} htmlFor="audio-convert-channels">
              <Select
                value={channels}
                items={channelItems}
                onValueChange={(value) => value && setChannels(value)}
              >
                <SelectTrigger
                  id="audio-convert-channels"
                  size="sm"
                  className="h-7 w-[116px] text-[11px]"
                  aria-label={t('audioConvertTool.channels')}
                  disabled={exporting}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {channelItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </ToolHeaderField>
          </div>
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
                      <code
                        className="min-w-0 flex-1 select-text rounded border border-border/60 bg-background/80 px-2 py-1 font-mono text-[10px] leading-4 text-foreground"
                      >
                        {row.command}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyInstallCommand(row.command)}
                        aria-label={t('audioConvertTool.copyInstallCommand', { command: row.command })}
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
          {sources.length ? (
            <ScrollArea className="min-h-0 flex-1" onViewport={setViewport}>
              <ul
                className="relative m-0 min-w-0 list-none p-0"
                style={{ height: virtualizer.getTotalSize() }}
                aria-label={t('audioConvertTool.sources')}
              >
                {virtualizer.getVirtualItems().map((row) => {
                  const item = sources[row.index];
                  if (!item) return null;
                  const isExpanded = expanded.includes(item.path);
                  const failureCount = item.result?.failures.length ?? 0;
                  return (
                    <li
                      key={item.path}
                      ref={virtualizer.measureElement}
                      data-index={row.index}
                      className={`absolute inset-x-0 top-0 flex min-w-0 flex-col gap-1 rounded-md px-3 py-2 ${
                        row.index % 2 === 1 ? 'bg-muted/30' : ''
                      } hover:bg-muted/50`}
                      style={{ transform: `translateY(${row.start}px)` }}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {item.kind === 'folder' ? (
                          <FolderSimple
                            className="size-3.5 flex-none text-muted-foreground"
                            weight="regular"
                            aria-hidden
                          />
                        ) : (
                          <MusicNotes
                            className="size-3.5 flex-none text-muted-foreground"
                            weight="regular"
                            aria-hidden
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate text-[11px] text-foreground" title={item.path}>
                          {item.name}
                        </span>
                        <span className="flex-none text-[10px] text-muted-foreground">
                          {sourceStatusLabel(item, t, exporting)}
                        </span>
                        {failureCount ? (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(item.path)}
                            className="-mx-1 -my-1 inline-flex min-h-7 flex-none items-center rounded px-2 text-[10px] text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                            aria-expanded={isExpanded}
                          >
                            {t('audioConvertTool.failureDetails', { total: failureCount })}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void openFolder(item.path)}
                          aria-label={t('audioConvertTool.openSourceFolder', {
                            name: item.name,
                          })}
                          title={t('audioConvertTool.openSourceFolder', {
                            name: item.name,
                          })}
                          className="flex size-5 flex-none items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <FolderOpen className="size-3" weight="regular" aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSource(item.path)}
                          aria-label={t('audioConvertTool.removeSource', { name: item.name })}
                          title={t('audioConvertTool.removeSource', { name: item.name })}
                          disabled={exporting}
                          className="flex size-5 flex-none items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                        >
                          <X className="size-3" weight="regular" aria-hidden />
                        </button>
                      </div>
                      {item.kind === 'folder' ? (
                        <span className="truncate pl-5 text-[10px] text-muted-foreground" title={item.path}>
                          {item.path}
                        </span>
                      ) : null}
                      {isExpanded && failureCount ? (
                        <ul className="m-0 list-none p-0 pl-5 text-[10px] leading-4 text-muted-foreground">
                          {item.result?.failures.map((failure, index) => (
                            <li key={`${failure.path}-${index}`} className="break-all">
                              {t('audioConvertTool.failureLine', {
                                path: failure.path,
                                reason: failure.reason,
                              })}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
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
            {sources.length ? <span>{t('common.itemCount', { total: sources.length })}</span> : null}
            {stats.files || stats.folders ? (
              <span>
                {t('audioConvertTool.sourceSummary', {
                  files: stats.files,
                  folders: stats.folders,
                })}
              </span>
            ) : null}
            {stats.scanning ? (
              <span className="inline-flex items-center gap-1">
                <SpinnerGap className="size-3 animate-spin" weight="regular" aria-hidden />
                {t('audioConvertTool.scanning')}
              </span>
            ) : stats.totalAudio ? (
              <span>{t('audioConvertTool.audioCount', { total: stats.totalAudio })}</span>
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
    </ToolLayout>
  );
}

function sourceStatusLabel(item: SourceItem, t: TFunction, exporting: boolean) {
  if (item.result && !exporting) {
    if (item.result.skipped && !item.result.succeeded && !item.result.failed) {
      return t('audioConvertTool.emptyFolderNote');
    }
    const parts = [t('audioConvertTool.resultSucceeded', { total: item.result.succeeded })];
    if (item.result.failed) parts.push(t('audioConvertTool.resultFailed', { total: item.result.failed }));
    if (item.result.renamed) parts.push(t('audioConvertTool.resultRenamed', { total: item.result.renamed }));
    return parts.join(' · ');
  }
  const progress = item.progress;
  if (progress && progress.total > 0) {
    return t('audioConvertTool.progress', progress);
  }
  switch (item.status) {
    case 'scanning':
      return t('audioConvertTool.scanning');
    case 'ready':
      return t('audioConvertTool.audioCount', { total: item.count });
    case 'empty':
      return t('audioConvertTool.noAudio');
    case 'unavailable':
      return t('audioConvertTool.unavailable');
    default:
      return item.detail ?? t('audioConvertTool.scanFailed');
  }
}
