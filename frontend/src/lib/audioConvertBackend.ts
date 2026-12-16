import { Events } from '@wailsio/runtime';

import {
  CancelExport,
  ChooseDirectory,
  ConvertExport,
  ListAudios,
  OpenConvertFolder,
  PreparePreview,
  ProbeTools,
  ReleasePreviews,
} from '../../bindings/tinkerkit/audioconvertservice';
import type {
  ExportFailure as AudioExportFailure,
  ExportItemResult as AudioExportItemResult,
} from '../../bindings/tinkerkit/internal/audioconvert/models';
import type {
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

export type AudioPreviewMode = 'source' | 'adjusted';

// 试听请求；bitrateKbps、sampleRate、channels 传 0 表示该格式不适用或跟随源文件。
export type AudioPreviewRequest = {
  path: string;
  mode: AudioPreviewMode;
  format: AudioConvertFormat;
  bitrateKbps: number;
  sampleRate: number;
  channels: number;
};

export type AudioPreview = {
  // 同源相对路径，形如 /audio-preview/<token>。
  url: string;
  cached: boolean;
};

export type AudioConvertBackend = {
  probeTools: () => Promise<AudioConvertToolsStatus>;
  listAudios: (path: string) => Promise<AudioConvertTrack[]>;
  convertExport: (request: AudioConvertExportRequest) => Promise<AudioConvertExportResult>;
  cancelExport: (runID: string) => Promise<void>;
  openFolder: (path: string) => Promise<void>;
  // 取消返回空串，不算失败。
  chooseDirectory: () => Promise<string>;
  preparePreview: (request: AudioPreviewRequest) => Promise<AudioPreview>;
  releasePreviews: () => Promise<void>;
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
  chooseDirectory: async () => (await ChooseDirectory()) ?? '',
  preparePreview: async (request) => {
    const preview = await PreparePreview({
      path: request.path,
      mode: request.mode,
      format: request.format,
      bitrateKbps: request.bitrateKbps,
      sampleRate: request.sampleRate,
      channels: request.channels,
    });
    return { url: preview.url, cached: preview.cached };
  },
  releasePreviews: async () => {
    await ReleasePreviews();
  },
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
