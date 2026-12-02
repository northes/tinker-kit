/**
 * 占位类型：Wails 生成 `audioconvertservice.ts` 后可删除本文件。
 */
declare module '../../bindings/tinkerkit/audioconvertservice' {
  import type { CancellablePromise } from '@wailsio/runtime';

  export type AudioToolAvailability = {
    ffmpeg?: boolean;
    FFmpeg?: boolean;
    ffprobe?: boolean;
    FFprobe?: boolean;
  };

  export type AudioExportItem = {
    type: 'file' | 'folder' | '';
    path: string;
  };

  export type AudioExportRequest = {
    runID?: string;
    items: AudioExportItem[];
    outputDir: string;
    format: string;
    bitrateKbps: number;
    sampleRate: number;
    channels: number;
  };

  export type AudioExportFailure = { relativePath: string; reason: string };
  export type AudioExportFile = { relativePath: string; outputPath: string; renamed: boolean };
  export type AudioExportItemResult = {
    path: string;
    total: number;
    processed: number;
    outputDir?: string;
    renamed: boolean;
    files: AudioExportFile[];
    failures: AudioExportFailure[];
  };
  export type AudioExportResult = { cancelled: boolean; items: AudioExportItemResult[] };

  export function ProbeTools(): CancellablePromise<AudioToolAvailability>;
  export function CountAudiosInPath(path: string): CancellablePromise<number>;
  export function CountAudiosInFolder(path: string): CancellablePromise<number>;
  export function ConvertExport(request: AudioExportRequest): CancellablePromise<AudioExportResult>;
  export function CancelExport(runID: string): CancellablePromise<void>;
}
