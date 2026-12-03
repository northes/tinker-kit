import { Events } from '@wailsio/runtime';

import {
  CancelExport,
  ConvertExport,
  ListAudios,
  OpenConvertFolder,
  ProbeTools,
} from '../../bindings/tinkerkit/audioconvertservice';
import type {
  AudioExportFailure,
  AudioExportItemResult,
  AudioExportResult,
  AudioSourceFile,
} from '../../bindings/tinkerkit/models';

export const AUDIO_CONVERT_PROGRESS_EVENT = 'audio-convert:progress';

export type AudioConvertFormat =
  'mp3' | 'm4a' | 'wav' | 'flac' | 'ogg' | 'opus' | 'aiff' | 'alac' | 'ac3' | 'wma';

export type AudioConvertToolsStatus = {
  ffmpeg: boolean;
  ffprobe: boolean;
};

// 列表单位是单个音频文件，导入文件夹时由 ListAudios 展开。
export type AudioConvertTrack = {
  path: string;
  root: string;
  relativePath: string;
  name: string;
};

// 逐条导出的最终参数；继承已在配置层解析完成。
export type AudioConvertExportItem = {
  path: string;
  root: string;
  format: AudioConvertFormat;
  bitrateKbps: number;
  sampleRate: number;
  channels: number;
  // 百分比，100 为原始音量，0 为静音；前端总是传解析后的整数。
  volume: number;
};

export type AudioConvertExportRequest = {
  runID: string;
  items: AudioConvertExportItem[];
  outputDir: string;
  keepStructure: boolean;
};

export type AudioConvertItemResult = {
  path: string;
  total: number;
  processed: number;
  outputPath?: string;
  renamed: boolean;
  failures: AudioExportFailure[];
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
  listAudios: (path: string) => Promise<AudioConvertTrack[]>;
  convertExport: (request: AudioConvertExportRequest) => Promise<AudioConvertExportResult>;
  cancelExport: (runID: string) => Promise<void>;
  openFolder: (path: string) => Promise<void>;
};

function normalizeTrack(item: AudioSourceFile): AudioConvertTrack {
  return {
    path: item.path,
    root: item.root,
    relativePath: item.relativePath,
    name: item.name,
  };
}

function normalizeItemResult(item: AudioExportItemResult): AudioConvertItemResult {
  return {
    path: item.path,
    total: item.total,
    processed: item.processed,
    outputPath: item.outputPath,
    renamed: item.renamed,
    failures: item.failures ?? [],
  };
}

function normalizeExportResult(result: AudioExportResult): AudioConvertExportResult {
  return {
    cancelled: result.cancelled,
    items: (result.items ?? []).map(normalizeItemResult),
  };
}

const backend: AudioConvertBackend = {
  probeTools: async () => {
    const status = await ProbeTools();
    return { ffmpeg: status.ffmpeg, ffprobe: status.ffprobe };
  },
  listAudios: async (path) => {
    const items = await ListAudios(path);
    return (items ?? []).map(normalizeTrack);
  },
  convertExport: async (request) =>
    normalizeExportResult(
      await ConvertExport({
        runID: request.runID,
        items: request.items,
        outputDir: request.outputDir,
        keepStructure: request.keepStructure,
      }),
    ),
  cancelExport: (runID) => CancelExport(runID),
  openFolder: (path) => OpenConvertFolder(path),
};

export function getAudioConvertBackend(): Promise<AudioConvertBackend> {
  return Promise.resolve(backend);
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
