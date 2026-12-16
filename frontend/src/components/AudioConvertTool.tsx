import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatBackendError } from '../lib/backend-error';
import {
  type AudioConvertFormat,
  getAudioConvertBackend,
  listenAudioConvertProgress,
} from '../lib/audioConvertBackend';
import { useAudioPreview } from '../lib/audioPreview';
import { AudioExportDialog } from './AudioExportDialog';
import { AUDIO_VOLUME_DEFAULT } from './AudioTrackRow';
import { ConfirmDialog } from './ConfirmDialog';
import { useFileDrop } from './fileDrop';
import { ToolLayout, ToolLayoutContent } from './shared';
import { toast } from './ui/toast';
import { AudioConvertFooter } from './audio-convert/AudioConvertFooter';
import { AudioConvertToolbar } from './audio-convert/AudioConvertToolbar';
import { AudioConvertTrackList } from './audio-convert/AudioConvertTrackList';
import {
  baseName,
  buildBaseSelectItems,
  buildExportItems,
  buildInheritSelectItems,
  buildPreviewRequest,
  DEFAULT_BITRATE,
  type EffectiveTrackSettings,
  MAX_RECENT_DIRS,
  resolveTrackSettings,
  SOURCE_VALUE,
  type TrackItem,
  type TrackOverride,
} from './audio-convert/audioConvertModel';
import { FfmpegMissingAlert } from './audio-convert/FfmpegMissingAlert';

export { AUDIO_CONVERT_BITRATES, AUDIO_CONVERT_FORMATS } from './audio-convert/audioConvertModel';

export default function AudioConvertTool({ active }: { active?: boolean }) {
  const { t } = useTranslation();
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

  const toolsAvailable = toolsReady === true;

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
    const items = buildExportItems(tracks, overrides, globals);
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

  const baseItems = useMemo(() => buildBaseSelectItems(t), [t]);
  const inheritItems = useMemo(
    () => buildInheritSelectItems(t, baseItems, { format, bitrate, sampleRate, channels }),
    [baseItems, bitrate, channels, format, sampleRate, t],
  );
  const globals: EffectiveTrackSettings = useMemo(
    () => ({ format, bitrate, sampleRate, channels, volume }),
    [bitrate, channels, format, sampleRate, volume],
  );

  return (
    <ToolLayout>
      <AudioConvertToolbar
        format={format}
        bitrate={bitrate}
        sampleRate={sampleRate}
        channels={channels}
        volume={volume}
        baseItems={baseItems}
        hasTracks={tracks.length > 0}
        importing={importing}
        exporting={exporting}
        toolsAvailable={toolsAvailable}
        onPickFiles={() => void fileDrop.pick()}
        onRequestClear={() => setConfirmClear(true)}
        onFormatChange={setFormat}
        onBitrateChange={setBitrate}
        onSampleRateChange={setSampleRate}
        onChannelsChange={setChannels}
        onVolumeChange={setVolume}
        onOpenExportDialog={() => setExportDialogOpen(true)}
      />

      <ToolLayoutContent>
        <div
          className={`flex h-full min-h-0 min-w-0 flex-col gap-2 rounded-lg ${
            fileDrop.over ? 'ring-1 ring-ring/40' : ''
          }`}
          {...fileDrop.dropProps}
        >
          {toolsReady === false ? (
            <FfmpegMissingAlert onCopyCommand={(command) => void copyInstallCommand(command)} />
          ) : null}
          {frontendError ? (
            <p role="alert" className="m-0 px-1 text-[11px] text-destructive">
              {frontendError}
            </p>
          ) : null}
          <AudioConvertTrackList
            tracks={tracks}
            overrides={overrides}
            globals={globals}
            inheritItems={inheritItems}
            expanded={expanded}
            failuresOpen={failuresOpen}
            exporting={exporting}
            canceled={canceled}
            previewState={preview.state}
            onToggleExpanded={toggleExpanded}
            onToggleFailures={toggleFailures}
            onOpenFolder={(path) => void openFolder(path)}
            onRequestRemove={setPendingRemove}
            onTogglePreview={togglePreview}
            onUpdateOverride={updateOverride}
            onRemoveOverrideField={removeOverrideField}
          />
        </div>
      </ToolLayoutContent>

      <AudioConvertFooter
        trackCount={tracks.length}
        exportProgress={exportProgress}
        importing={importing}
        exporting={exporting}
        canceled={canceled}
        exportFolder={exportFolder}
        onOpenExportFolder={(folder) => void openFolder(folder)}
        onCancelExport={() => void cancelExport()}
      />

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
