import {
    canvasToBlob,
    canvasToIco,
    ImageOutputError,
    type ImageOutputFormat,
} from '../../lib/image-output';
import {
    type EdgeHandle,
    type ExpandCanvas,
    type Fit,
    MAX_OUTPUT,
    MIN_CROP,
    type Rect,
    type SizeMode,
    type SourceImage,
} from './types';

export function clamp(n: number, min: number, max: number) {
    return Math.min(max, Math.max(min, n));
}

export function basename(path: string) {
    return path.replace(/^.*[/\\]/, '') || path;
}

export function mimeFromName(name: string) {
    const ext = name.split('.').pop()?.toLowerCase();
    if (ext === 'png') return 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'svg') return 'image/svg+xml';
    if (ext === 'webp') return 'image/webp';
    return '';
}

export function isSupportedName(name: string, mime = '') {
    return Boolean(
        mimeFromName(name) || /^(image\/png|image\/jpeg|image\/svg\+xml|image\/webp)$/.test(mime),
    );
}

export function isSvgSource(image: SourceImage) {
    return image.mime === 'image/svg+xml' || mimeFromName(image.name) === 'image/svg+xml';
}

export function sourceFormatOf(image: SourceImage): Exclude<ImageOutputFormat, 'ico'> | '' {
    const mime = image.mime || mimeFromName(image.name);
    if (mime === 'image/jpeg') return 'jpg';
    if (mime === 'image/png') return 'png';
    if (mime === 'image/webp') return 'webp';
    if (mime === 'image/svg+xml') return 'svg';
    return '';
}

export function defaultOutputFormat(image: SourceImage): ImageOutputFormat {
    const format = sourceFormatOf(image);
    return format || 'png';
}

export function isUneditedGeometry(image: SourceImage, crop: Rect, expand: ExpandCanvas) {
    return (
        crop.x === 0 &&
        crop.y === 0 &&
        Math.round(crop.w) === image.width &&
        Math.round(crop.h) === image.height &&
        expand.width === image.width &&
        expand.height === image.height &&
        expand.imageX === 0 &&
        expand.imageY === 0
    );
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return new Uint8Array();
    const header = dataUrl.slice(0, comma);
    const payload = dataUrl.slice(comma + 1);
    if (/;base64/i.test(header)) {
        const binary = atob(payload.replace(/\s/g, ''));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return bytes;
    }
    try {
        return new TextEncoder().encode(decodeURIComponent(payload));
    } catch {
        return new TextEncoder().encode(payload);
    }
}

export function flattenCanvas(source: HTMLCanvasElement, color: string) {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ctx');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0);
    return canvas;
}

export function blobQuality(quality: number) {
    return clamp(quality, 1, 100) / 100;
}

export function isWebpUnsupported(error: unknown) {
    return (
        error instanceof ImageOutputError &&
        (error.code === 'invalidBlobType' ||
            error.code === 'encodingFailed' ||
            error.code === 'unsupportedFormat')
    );
}

export function loadHtmlImage(src: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('load'));
        img.src = src;
    });
}

export function fitContain(srcW: number, srcH: number, boxW: number, boxH: number, pad = 20): Fit {
    const availW = Math.max(0, boxW - pad * 2);
    const availH = Math.max(0, boxH - pad * 2);
    if (availW <= 0 || availH <= 0 || srcW <= 0 || srcH <= 0)
        return {x: 0, y: 0, w: 0, h: 0, scale: 1};
    const scale = Math.min(availW / srcW, availH / srcH);
    const w = srcW * scale;
    const h = srcH * scale;
    return {x: (boxW - w) / 2, y: (boxH - h) / 2, w, h, scale};
}

export function pointInFit(clientX: number, clientY: number, origin: DOMRect, fit: Fit) {
    return {
        x: (clientX - origin.left - fit.x) / fit.scale,
        y: (clientY - origin.top - fit.y) / fit.scale,
    };
}

export function fromPoints(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    maxW: number,
    maxH: number,
): Rect {
    const x = clamp(Math.min(x0, x1), 0, Math.max(0, maxW - 1));
    const y = clamp(Math.min(y0, y1), 0, Math.max(0, maxH - 1));
    const r = clamp(Math.max(x0, x1), x + 1, maxW);
    const b = clamp(Math.max(y0, y1), y + 1, maxH);
    return {x, y, w: Math.max(1, r - x), h: Math.max(1, b - y)};
}

export function resizeRect(
    rect: Rect,
    handle: EdgeHandle,
    x: number,
    y: number,
    maxW: number,
    maxH: number,
): Rect {
    let {x: rx, y: ry, w, h} = rect;
    const right = rx + w;
    const bottom = ry + h;
    if (handle.includes('w')) rx = clamp(x, 0, right - MIN_CROP);
    if (handle.includes('n')) ry = clamp(y, 0, bottom - MIN_CROP);
    if (handle.includes('e')) w = clamp(x, rx + MIN_CROP, maxW) - rx;
    if (handle.includes('s')) h = clamp(y, ry + MIN_CROP, maxH) - ry;
    if (handle.includes('w')) w = right - rx;
    if (handle.includes('n')) h = bottom - ry;
    return {x: rx, y: ry, w: Math.max(1, w), h: Math.max(1, h)};
}

export function moveRect(rect: Rect, dx: number, dy: number, maxW: number, maxH: number): Rect {
    return {
        x: clamp(rect.x + dx, 0, Math.max(0, maxW - rect.w)),
        y: clamp(rect.y + dy, 0, Math.max(0, maxH - rect.h)),
        w: rect.w,
        h: rect.h,
    };
}

export function outputSize(image: SourceImage, mode: SizeMode, crop: Rect, expand: ExpandCanvas) {
    if (mode === 'crop')
        return {w: Math.max(1, Math.round(crop.w)), h: Math.max(1, Math.round(crop.h))};
    return {w: expand.width, h: expand.height};
}

export function clampExpand(next: ExpandCanvas, imgW: number, imgH: number): ExpandCanvas {
    const width = clamp(Math.round(next.width), imgW, MAX_OUTPUT);
    const height = clamp(Math.round(next.height), imgH, MAX_OUTPUT);
    return {
        width,
        height,
        imageX: clamp(Math.round(next.imageX), 0, width - imgW),
        imageY: clamp(Math.round(next.imageY), 0, height - imgH),
    };
}

export async function renderComposite(args: {
    source: SourceImage;
    sizeMode: SizeMode;
    crop: Rect;
    expand: ExpandCanvas;
    fillTransparent: boolean;
    fillColor: string;
}) {
    const img = await loadHtmlImage(args.source.dataUrl);
    const cropRect =
        args.sizeMode === 'crop'
            ? args.crop
            : {x: 0, y: 0, w: args.source.width, h: args.source.height};
    const placed =
        args.sizeMode === 'expand'
            ? clampExpand(args.expand, args.source.width, args.source.height)
            : {width: cropRect.w, height: cropRect.h, imageX: 0, imageY: 0};
    const width = Math.max(1, Math.round(placed.width));
    const height = Math.max(1, Math.round(placed.height));
    if (width > MAX_OUTPUT || height > MAX_OUTPUT) throw new Error('size');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ctx');
    if (args.sizeMode === 'expand') {
        if (args.fillTransparent) ctx.clearRect(0, 0, width, height);
        else {
            ctx.fillStyle = args.fillColor;
            ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(
            img,
            0,
            0,
            args.source.width,
            args.source.height,
            placed.imageX,
            placed.imageY,
            args.source.width,
            args.source.height,
        );
    } else {
        ctx.drawImage(
            img,
            cropRect.x,
            cropRect.y,
            cropRect.w,
            cropRect.h,
            0,
            0,
            cropRect.w,
            cropRect.h,
        );
    }
    return canvas;
}

export async function encodeRasterBlob(
    canvas: HTMLCanvasElement,
    format: Exclude<ImageOutputFormat, 'svg'>,
    quality: number,
    flattenColor: string,
) {
    if (format === 'ico') return canvasToIco(canvas);
    if (format === 'jpg') {
        return canvasToBlob(flattenCanvas(canvas, flattenColor), 'jpg', blobQuality(quality));
    }
    return canvasToBlob(canvas, format, blobQuality(quality));
}
