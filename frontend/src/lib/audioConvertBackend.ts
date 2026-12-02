import { Events } from '@wailsio/runtime';

import {
  CancelExport,
  ConvertExport,
  CountAudiosInFolder,
  CountAudiosInPath,
  ProbeTools,
} from '../../bindings/tinkerkit/audioconvertservice';
import type { AudioExportResult } from '../../bindings/tinkerkit/models';

export const AUDIO_CONVERT_PROGRESS_EVENT = 'audio-convert:progress';

export type AudioConvertFormat =
  | 'mp3'
  | 'm4a'
  | 'wav'
  | 'flac'
  | 'ogg'
  | 'opus'
  | 'aiff'
  | 'alac'
  | 'ac3'
  | 'wma';

export type AudioConvertSourceKind = 'file' | 'folder';

export type AudioConvertScanStatus = 'scanning' | 'ready' | 'empty' | 'unavailable' | 'failed';

export type AudioConvertScanResult = {
  path: string;
  kind: AudioConvertSourceKind;
  status: AudioConvertScanStatus;
  count: number;
  detail?: string;
};

export type AudioConvertToolsStatus = {
  ffmpeg: boolean;
  ffprobe: boolean;
};

export type AudioConvertExportRequest = {
  runID: string;
  items: { type: AudioConvertSourceKind; path: string }[];
  outputDir: string;
  format: AudioConvertFormat;
  bitrateKbps: number;
  sampleRate: number;
  channels: number;
};

export type AudioConvertExportFailure = {
  relativePath: string;
  reason: string;
};

export type AudioConvertExportFile = {
  relativePath: string;
  outputPath: string;
  renamed: boolean;
};

export type AudioConvertItemResult = {
  path: string;
  total: number;
  processed: number;
  outputDir?: string;
  renamed: boolean;
  files: AudioConvertExportFile[];
  failures: AudioConvertExportFailure[];
};

export type AudioConvertExportResult = {
  cancelled: boolean;
  items: AudioConvertItemResult[];
};

export type AudioConvertProgress = {
  runID: string;
  itemIndex: number;
  processed: number;
  total: number;
};

export type AudioConvertBackend = {
  probeTools: () => Promise<AudioConvertToolsStatus>;
  countInPath: (path: string) => Promise<number>;
  countInFolder: (path: string) => Promise<number>;
  convertExport: (request: AudioConvertExportRequest) => Promise<AudioConvertExportResult>;
  cancelExport: (runID: string) => Promise<void>;
};

function normalizeExportResult(result: AudioExportResult): AudioConvertExportResult {
  return {
    cancelled: result.cancelled,
    items: (result.items ?? []).map((item) => ({
      path: item.path,
      total: item.total,
      processed: item.processed,
      outputDir: item.outputDir,
      renamed: item.renamed,
      files: item.files ?? [],
      failures: item.failures ?? [],
    })),
  };
}

const backend: AudioConvertBackend = {
  probeTools: async () => {
    const status = await ProbeTools();
    return { ffmpeg: status.ffmpeg, ffprobe: status.ffprobe };
  },
  countInPath: (path) => CountAudiosInPath(path),
  countInFolder: (path) => CountAudiosInFolder(path),
  convertExport: async (request) =>
    normalizeExportResult(
      await ConvertExport({
        runID: request.runID,
        items: request.items.map((item) => ({
          type: item.type,
          path: item.path,
        })),
        outputDir: request.outputDir,
        format: request.format,
        bitrateKbps: request.bitrateKbps,
        sampleRate: request.sampleRate,
        channels: request.channels,
      }),
    ),
  cancelExport: (runID) => CancelExport(runID),
};

export function getAudioConvertBackend(): Promise<AudioConvertBackend> {
  return Promise.resolve(backend);
}

export async function scanAudioSource(
  audioBackend: AudioConvertBackend,
  path: string,
  kind: AudioConvertSourceKind,
): Promise<AudioConvertScanResult> {
  try {
    let resolvedKind = kind;
    let count: number;
    if (kind === 'folder') {
      count = await audioBackend.countInFolder(path);
    } else {
      try {
        count = await audioBackend.countInPath(path);
      } catch (firstError) {
        const message = firstError instanceof Error ? firstError.message : String(firstError);
        if (!message.includes('inputTypeInvalid')) throw firstError;
        count = await audioBackend.countInFolder(path);
        resolvedKind = 'folder';
      }
    }
    const status: AudioConvertScanStatus = count === 0 ? 'empty' : 'ready';
    return { path, kind: resolvedKind, status, count };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status: AudioConvertScanStatus = message.includes('toolsMissing') ? 'unavailable' : 'failed';
    return {
      path,
      kind,
      status,
      count: 0,
      detail: message,
    };
  }
}

export function scanAudioSources(
  audioBackend: AudioConvertBackend,
  paths: { path: string; kind: AudioConvertSourceKind }[],
): Promise<AudioConvertScanResult[]> {
  return Promise.all(paths.map(({ path, kind }) => scanAudioSource(audioBackend, path, kind)));
}

export function listenAudioConvertProgress(
  handler: (progress: AudioConvertProgress) => void,
): () => void {
  return Events.On(AUDIO_CONVERT_PROGRESS_EVENT, (event) => {
    const data = event.data as AudioConvertProgress | undefined;
    if (!data?.runID) return;
    handler(data);
  });
}

export function summarizeItemResult(item: AudioConvertItemResult) {
  const renamed =
    (item.renamed ? 1 : 0) +
    item.files.filter((file) => file.renamed).length;
  return {
    succeeded: item.files.length,
    failed: item.failures.length,
    skipped: item.total === 0 && !item.outputDir && !item.files.length && !item.failures.length ? 1 : 0,
    renamed,
    failures: item.failures.map((failure) => ({
      path: failure.relativePath,
      reason: failure.reason,
    })),
  };
}
