import type {ImageOutputFormat} from '../../lib/image-output';

export type SizeMode = 'crop' | 'expand';
export type Rect = { x: number; y: number; w: number; h: number };
export type Fit = Rect & { scale: number };
export type EdgeHandle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'se' | 'sw';
export type ExpandCanvas = { width: number; height: number; imageX: number; imageY: number };

export type SizeSession =
    | { mode: 'crop'; sizeMode: SizeMode; crop: Rect }
    | {
    mode: 'expand';
    sizeMode: SizeMode;
    expand: ExpandCanvas;
    fillTransparent: boolean;
    fillColor: string;
};

export type SourceImage = {
    name: string;
    mime: string;
    dataUrl: string;
    width: number;
    height: number;
};

export type EncodedOutput = {
    key: string;
    bytes: number;
    url: string | null;
    error: 'webp' | 'failed' | null;
};

export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_OUTPUT = 8192;
export const MIN_CROP = 8;
export const OPEN_PATTERN = '*.png;*.jpg;*.jpeg;*.svg;*.webp';
export const OUTPUT_FORMATS: ImageOutputFormat[] = ['jpg', 'png', 'webp', 'ico', 'svg'];

export const FORMAT_LABEL_KEY: Record<ImageOutputFormat, string> = {
    jpg: 'imageTool.formatJpg',
    png: 'imageTool.formatPng',
    webp: 'imageTool.formatWebp',
    ico: 'imageTool.formatIco',
    svg: 'imageTool.formatSvg',
};

export const FORMAT_FILTER_KEY: Record<ImageOutputFormat, string> = {
    jpg: 'imageTool.filterJpg',
    png: 'imageTool.filterPng',
    webp: 'imageTool.filterWebp',
    ico: 'imageTool.filterIco',
    svg: 'imageTool.filterSvg',
};

export const EDGE_HANDLES: EdgeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export const HANDLE_CURSOR: Record<EdgeHandle, string> = {
    n: 'ns-resize',
    s: 'ns-resize',
    e: 'ew-resize',
    w: 'ew-resize',
    nw: 'nwse-resize',
    se: 'nwse-resize',
    ne: 'nesw-resize',
    sw: 'nesw-resize',
};

export const HANDLE_POS: Record<EdgeHandle, { left: string; top: string }> = {
    nw: {left: '0%', top: '0%'},
    n: {left: '50%', top: '0%'},
    ne: {left: '100%', top: '0%'},
    e: {left: '100%', top: '50%'},
    se: {left: '100%', top: '100%'},
    s: {left: '50%', top: '100%'},
    sw: {left: '0%', top: '100%'},
    w: {left: '0%', top: '50%'},
};

export const HANDLE_KEY: Record<EdgeHandle, string> = {
    nw: 'imageTool.handleNw',
    n: 'imageTool.handleN',
    ne: 'imageTool.handleNe',
    e: 'imageTool.handleE',
    se: 'imageTool.handleSe',
    s: 'imageTool.handleS',
    sw: 'imageTool.handleSw',
    w: 'imageTool.handleW',
};
