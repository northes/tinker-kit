import { Events } from '@wailsio/runtime';

export const AUDIO_CONVERT_PROGRESS_EVENT = 'audio-convert:progress';
export const AUDIO_CONVERT_BACKEND_MISSING = 'audio-convert-backend-missing';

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

let bindingsLoaded = false;
let bindingsMissing = false;
let impl: AudioConvertBackend | null = null;

type AudioBindings = {
  ProbeTools: () => Promise<{ FFmpeg?: boolean; FFprobe?: boolean; ffmpeg?: boolean; ffprobe?: boolean }>;
  CountAudiosInPath: (path: string) => Promise<number>;
  CountAudiosInFolder: (path: string) => Promise<number>;
  ConvertExport: (request: unknown) => Promise<AudioConvertExportResult>;
  CancelExport: (runID: string) => Promise<void>;
};

async function loadBindings(): Promise<AudioConvertBackend | null> {
  if (bindingsLoaded) return impl;
  bindingsLoaded = true;
  try {
    // bindings 生成前路径不存在；运行时由 dynamic import 解析。
    const mod = (await import(
      // @ts-expect-error audioconvertservice 由 wails generate bindings 生成
      '../../bindings/tinkerkit/audioconvertservice'
    )) as AudioBindings;
    impl = {
      probeTools: async () => {
        const status = await mod.ProbeTools();
        return {
          ffmpeg: Boolean(status.FFmpeg ?? status.ffmpeg),
          ffprobe: Boolean(status.FFprobe ?? status.ffprobe),
        };
      },
      countInPath: (path) => mod.CountAudiosInPath(path),
      countInFolder: (path) => mod.CountAudiosInFolder(path),
      convertExport: (request) =>
        mod.ConvertExport({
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
      cancelExport: (runID) => mod.CancelExport(runID),
    };
    return impl;
  } catch {
    bindingsMissing = true;
    return null;
  }
}

function missing(): never {
  throw new Error(AUDIO_CONVERT_BACKEND_MISSING);
}

export async function getAudioConvertBackend(): Promise<AudioConvertBackend> {
  const backend = await loadBindings();
  if (!backend) missing();
  return backend;
}

export function isAudioConvertBackendMissing(): boolean {
  return bindingsMissing;
}

export async function scanAudioSource(
  backend: AudioConvertBackend,
  path: string,
  kind: AudioConvertSourceKind,
): Promise<AudioConvertScanResult> {
  try {
    let resolvedKind = kind;
    let count: number;
    if (kind === 'folder') {
      count = await backend.countInFolder(path);
    } else {
      try {
        count = await backend.countInPath(path);
      } catch (firstError) {
        const message = firstError instanceof Error ? firstError.message : String(firstError);
        if (!message.includes('inputTypeInvalid')) throw firstError;
        count = await backend.countInFolder(path);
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
  backend: AudioConvertBackend,
  paths: { path: string; kind: AudioConvertSourceKind }[],
): Promise<AudioConvertScanResult[]> {
  return Promise.all(paths.map(({ path, kind }) => scanAudioSource(backend, path, kind)));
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
