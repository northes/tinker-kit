import {type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Dialogs} from '@wailsio/runtime';
import {ArrowCounterClockwise, DownloadSimple, Trash} from '@phosphor-icons/react';
import {useTranslation} from 'react-i18next';

import {SaveBase64File} from '../../bindings/tinkerkit/configservice';
import {
    blobToDataUrl,
    formatBytes,
    IMAGE_OUTPUT_FORMATS,
    ImageOutputError,
    type ImageOutputFormat,
} from '../lib/image-output';
import {
    type PendingAction,
    Reveal,
    ToolActionBar,
    ToolLayout,
    ToolLayoutContent,
    ToolLayoutFooter,
} from './shared';
import {toast} from './ui/toast';
import {readLocalFile, useFileDrop} from './fileDrop';
import {ImageControlsPanel} from './image-tool/ImageControlsPanel';
import {ImageStage} from './image-tool/ImageStage';
import {
    basename,
    clamp,
    clampExpand,
    dataUrlToBytes,
    defaultOutputFormat,
    encodeRasterBlob,
    fitContain,
    isSupportedName,
    isSvgSource,
    isUneditedGeometry,
    isWebpUnsupported,
    loadHtmlImage,
    mimeFromName,
    outputSize,
    renderComposite,
    sourceFormatOf,
} from './image-tool/image-utils';
import {
    type EncodedOutput,
    type ExpandCanvas,
    FORMAT_FILTER_KEY,
    MAX_BYTES,
    MAX_OUTPUT,
    MIN_CROP,
    OPEN_PATTERN,
    type Rect,
    type SizeMode,
    type SizeSession,
    type SourceImage,
} from './image-tool/types';
import {usePointerSession} from './image-tool/usePointerSession';
import '../styles/tools/image.css';

export default function ImageTool({
                                      active,
                                      pending,
                                      clearPending,
                                  }: {
    active: boolean;
    pending: PendingAction | null;
    clearPending: () => void;
}) {
    const {t} = useTranslation();
    const consumed = useRef<PendingAction | null>(null);
    const previewRef = useRef<HTMLDivElement>(null);
    const emptyRef = useRef<HTMLButtonElement>(null);
    const pointer = usePointerSession();
    const [source, setSource] = useState<SourceImage | null>(null);
    const [sizeMode, setSizeMode] = useState<SizeMode>('crop');
    const [crop, setCrop] = useState<Rect>({x: 0, y: 0, w: 1, h: 1});
    const [expand, setExpand] = useState<ExpandCanvas>({width: 1, height: 1, imageX: 0, imageY: 0});
    const [fillTransparent, setFillTransparent] = useState(true);
    const [fillColor, setFillColor] = useState('#ffffff');
    const [quality, setQuality] = useState(92);
    const [targetSize, setTargetSize] = useState('');
    const [compressing, setCompressing] = useState(false);
    const [outputFormat, setOutputFormat] = useState<ImageOutputFormat>('png');
    const [imageSelected, setImageSelected] = useState(false);
    const [sizeInput, setSizeInput] = useState({w: '', h: ''});
    const sizeInputFocus = useRef<'w' | 'h' | null>(null);
    const [pane, setPane] = useState({w: 0, h: 0});
    const pathLoaderRef = useRef<(path: string) => void>(() => {
    });
    const fileDrop = useFileDrop({
        id: 'image-drop-zone',
        enabled: active,
        pick: {
            Title: t('imageTool.openTitle'),
            ButtonText: t('imageTool.open'),
            Filters: [{DisplayName: t('imageTool.filterImages'), Pattern: OPEN_PATTERN}],
        },
        onPaths: (paths) => {
            const path = paths[0];
            if (path) pathLoaderRef.current(path);
        },
        onError: () => toast.add({title: t('imageTool.loadFailed'), type: 'error'}),
    });
    const over = fileDrop.over;
    const [sizeSession, setSizeSession] = useState<SizeSession | null>(null);
    const [encodedOutput, setEncodedOutput] = useState<EncodedOutput | null>(null);
    const encodedUrlRef = useRef<string | null>(null);
    const encodeTaskRef = useRef(0);
    const exportRef = useRef<() => Promise<void>>(async () => {
    });
    const compressRef = useRef<() => Promise<void>>(async () => {
    });
    const cropEditing = sizeSession?.mode === 'crop';
    const expandEditing = sizeSession?.mode === 'expand';
    const svgAllowed = Boolean(
        source && isSvgSource(source) && isUneditedGeometry(source, crop, expand),
    );
    const sourceBytes = useMemo(
        () => (source ? dataUrlToBytes(source.dataUrl).byteLength : 0),
        [source],
    );
    const sourceFormat = source ? sourceFormatOf(source) : '';
    const jpgFlattenColor = sizeMode === 'expand' && !fillTransparent ? fillColor : '#ffffff';
    const showQuality = outputFormat === 'jpg' || outputFormat === 'webp';

    useEffect(() => {
        const el = previewRef.current;
        if (!el) return;
        const ro = new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect;
            if (rect) setPane({w: rect.width, h: rect.height});
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, [source]);

    const out = source ? outputSize(source, sizeMode, crop, expand) : {w: 0, h: 0};
    const fit = useMemo(
        () =>
            source
                ? sizeMode === 'crop' && cropEditing
                    ? fitContain(source.width, source.height, pane.w, pane.h)
                    : fitContain(out.w, out.h, pane.w, pane.h)
                : {x: 0, y: 0, w: 0, h: 0, scale: 1},
        [source, sizeMode, cropEditing, pane.w, pane.h, out.w, out.h],
    );

    const outputKey = source
        ? [
            source.dataUrl,
            sizeMode,
            crop.x,
            crop.y,
            crop.w,
            crop.h,
            expand.width,
            expand.height,
            expand.imageX,
            expand.imageY,
            fillTransparent ? '1' : '0',
            fillColor,
            quality,
            outputFormat,
            jpgFlattenColor,
        ].join('|')
        : '';

    const replaceEncodedOutput = useCallback((next: EncodedOutput | null) => {
        const nextUrl = next?.url ?? null;
        if (encodedUrlRef.current && encodedUrlRef.current !== nextUrl)
            URL.revokeObjectURL(encodedUrlRef.current);
        encodedUrlRef.current = nextUrl;
        setEncodedOutput(next);
    }, []);

    const invalidateEncodedOutput = useCallback(() => {
        encodeTaskRef.current += 1;
        replaceEncodedOutput(null);
    }, [replaceEncodedOutput]);

    const startGeometry = (
        event: ReactPointerEvent,
        onMoveFn: (e: PointerEvent) => void,
        onEnd: (canceled: boolean) => void,
    ) => {
        invalidateEncodedOutput();
        pointer.start(event, onMoveFn, onEnd);
    };

    const resetImage = useCallback(
        (next: SourceImage | null) => {
            pointer.stop(true);
            invalidateEncodedOutput();
            setSource(next);
            setSizeMode('crop');
            setCrop(next ? {x: 0, y: 0, w: next.width, h: next.height} : {x: 0, y: 0, w: 1, h: 1});
            setExpand(
                next
                    ? {width: next.width, height: next.height, imageX: 0, imageY: 0}
                    : {width: 1, height: 1, imageX: 0, imageY: 0},
            );
            setFillTransparent(true);
            setFillColor('#ffffff');
            setQuality(92);
            setOutputFormat(next ? defaultOutputFormat(next) : 'png');
            setImageSelected(false);
            fileDrop.clear();
            setSizeSession(null);
        },
        [fileDrop.clear, invalidateEncodedOutput, pointer.stop],
    );

    const clearSelection = () => {
        setImageSelected(false);
    };

    const applyLoaded = useCallback(
        async (dataUrl: string, name: string, mime: string) => {
            try {
                const img = await loadHtmlImage(dataUrl);
                const width = img.naturalWidth || img.width || 1;
                const height = img.naturalHeight || img.height || 1;
                resetImage({
                    name,
                    mime: mime || mimeFromName(name) || 'image/png',
                    dataUrl,
                    width,
                    height,
                });
            } catch {
                toast.add({title: t('imageTool.loadFailed'), type: 'error'});
            }
        },
        [resetImage, t],
    );

    const loadPath = useCallback(
        async (path: string) => {
            const name = basename(path);
            if (!isSupportedName(name)) {
                toast.add({title: t('imageTool.unsupported'), type: 'warning'});
                return;
            }
            try {
                const data = await readLocalFile(path, MAX_BYTES);
                await applyLoaded(data.dataURL, data.name, data.mimeType);
            } catch {
                toast.add({title: t('imageTool.loadFailed'), type: 'error'});
            }
        },
        [applyLoaded, t],
    );
    pathLoaderRef.current = loadPath;

    useEffect(() => {
        if (outputFormat === 'svg' && !svgAllowed) setOutputFormat('png');
    }, [outputFormat, svgAllowed]);

    useEffect(() => {
        if (!source) {
            replaceEncodedOutput(null);
            return;
        }
        if (pointer.dragging) return;
        const task = ++encodeTaskRef.current;
        const key = outputKey;
        let cancelled = false;
        void (async () => {
            try {
                if (outputFormat === 'svg') {
                    if (!svgAllowed) throw new ImageOutputError('unsupportedFormat');
                    if (cancelled || task !== encodeTaskRef.current) return;
                    replaceEncodedOutput({key, bytes: sourceBytes, url: null, error: null});
                    return;
                }
                const canvas = await renderComposite({
                    source,
                    sizeMode,
                    crop,
                    expand,
                    fillTransparent,
                    fillColor,
                });
                if (cancelled || task !== encodeTaskRef.current) return;
                const blob = await encodeRasterBlob(canvas, outputFormat, quality, jpgFlattenColor);
                if (cancelled || task !== encodeTaskRef.current) return;
                let url: string | null = null;
                if (outputFormat === 'jpg' || outputFormat === 'webp') {
                    url = URL.createObjectURL(blob);
                    await loadHtmlImage(url);
                    if (cancelled || task !== encodeTaskRef.current) {
                        URL.revokeObjectURL(url);
                        return;
                    }
                }
                replaceEncodedOutput({key, bytes: blob.size, url, error: null});
            } catch (error) {
                if (cancelled || task !== encodeTaskRef.current) return;
                replaceEncodedOutput({
                    key,
                    bytes: 0,
                    url: null,
                    error: outputFormat === 'webp' && isWebpUnsupported(error) ? 'webp' : 'failed',
                });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [
        source,
        pointer.dragging,
        outputKey,
        outputFormat,
        svgAllowed,
        sourceBytes,
        sizeMode,
        crop,
        expand,
        fillTransparent,
        fillColor,
        quality,
        jpgFlattenColor,
        replaceEncodedOutput,
    ]);

    useEffect(
        () => () => {
            if (encodedUrlRef.current) URL.revokeObjectURL(encodedUrlRef.current);
        },
        [],
    );

    const exportImage = async () => {
        if (sizeSession || pointer.dragging) return;
        if (!source) {
            toast.add({title: t('imageTool.noImage'), type: 'warning'});
            return;
        }
        const format = outputFormat === 'svg' && !svgAllowed ? 'png' : outputFormat;
        try {
            let dataUrl: string;
            if (format === 'svg') {
                const bytes = dataUrlToBytes(source.dataUrl);
                const buffer = new ArrayBuffer(bytes.byteLength);
                new Uint8Array(buffer).set(bytes);
                const blob = new Blob([buffer], {type: IMAGE_OUTPUT_FORMATS.svg.mime});
                dataUrl = await blobToDataUrl(blob);
            } else {
                const canvas = await renderComposite({
                    source,
                    sizeMode,
                    crop,
                    expand,
                    fillTransparent,
                    fillColor,
                });
                const blob = await encodeRasterBlob(canvas, format, quality, jpgFlattenColor);
                dataUrl = await blobToDataUrl(blob);
            }
            const info = IMAGE_OUTPUT_FORMATS[format];
            const base = source.name.replace(/\.[^.]+$/, '') || 'image';
            const filename =
                format === 'svg' ? `${base}.${info.extension}` : `${base}-edited.${info.extension}`;
            const pattern = format === 'jpg' ? '*.jpg;*.jpeg' : `*.${info.extension}`;
            const path = await Dialogs.SaveFile({
                Title: t('imageTool.exportTitle'),
                Filename: filename,
                ButtonText: t('imageTool.save'),
                CanCreateDirectories: true,
                Filters: [{DisplayName: t(FORMAT_FILTER_KEY[format]), Pattern: pattern}],
            });
            if (!path) return;
            await SaveBase64File(path, dataUrl);
            toast.add({title: t('imageTool.exported')});
        } catch (error) {
            toast.add({
                title:
                    format === 'webp' && isWebpUnsupported(error)
                        ? t('imageTool.webpUnsupported')
                        : t('imageTool.exportFailed'),
                type: 'error',
            });
        }
    };
    exportRef.current = exportImage;

    // 二分查找不超目标大小的最大质量；质量单调影响体积，仅对有损格式生效。
    const compressToTarget = async () => {
        if (compressing) return;
        if (!source) {
            toast.add({title: t('imageTool.noImage'), type: 'warning'});
            return;
        }
        if (sizeSession || pointer.dragging) return;
        if (outputFormat !== 'jpg' && outputFormat !== 'webp') return;
        const kb = Math.round(Number(targetSize));
        if (!Number.isFinite(kb) || kb <= 0) {
            toast.add({title: t('imageTool.compressTargetInvalid'), type: 'warning'});
            return;
        }
        const targetBytes = kb * 1024;
        setCompressing(true);
        try {
            const canvas = await renderComposite({
                source,
                sizeMode,
                crop,
                expand,
                fillTransparent,
                fillColor,
            });
            let lo = 1;
            let hi = 100;
            let bestQuality = -1;
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                const blob = await encodeRasterBlob(canvas, outputFormat, mid, jpgFlattenColor);
                if (blob.size <= targetBytes) {
                    bestQuality = mid;
                    lo = mid + 1;
                } else {
                    hi = mid - 1;
                }
            }
            if (bestQuality < 0) {
                toast.add({title: t('imageTool.compressTooLarge'), type: 'warning'});
                return;
            }
            setQuality(bestQuality);
            toast.add({title: t('imageTool.compressDone', {quality: bestQuality})});
        } catch (error) {
            toast.add({
                title:
                    outputFormat === 'webp' && isWebpUnsupported(error)
                        ? t('imageTool.webpUnsupported')
                        : t('imageTool.compressFailed'),
                type: 'error',
            });
        } finally {
            setCompressing(false);
        }
    };
    compressRef.current = compressToTarget;

    useEffect(() => {
        if (!pending || pending.tool !== 'image' || consumed.current === pending) return;
        consumed.current = pending;
        clearPending();
        if (pending.action === 'clear') {
            resetImage(null);
            return;
        }
        if (pending.action === 'export') {
            void exportRef.current();
            return;
        }
        if (pending.action === 'compress') {
            void compressRef.current();
        }
    }, [pending, clearPending]);

    useEffect(() => {
        if (!out.w || !out.h) return;
        setSizeInput((current) => ({
            w: sizeInputFocus.current === 'w' ? current.w : String(out.w),
            h: sizeInputFocus.current === 'h' ? current.h : String(out.h),
        }));
    }, [out.w, out.h]);

    const applySize = () => {
        if (!source || !sizeSession) return;
        const nextW = clamp(Math.round(Number(sizeInput.w) || 0), MIN_CROP, MAX_OUTPUT);
        const nextH = clamp(Math.round(Number(sizeInput.h) || 0), MIN_CROP, MAX_OUTPUT);
        if (sizeSession.mode === 'crop') {
            const w = clamp(nextW, MIN_CROP, source.width);
            const h = clamp(nextH, MIN_CROP, source.height);
            setCrop({
                x: clamp(crop.x, 0, source.width - w),
                y: clamp(crop.y, 0, source.height - h),
                w,
                h,
            });
            setSizeInput({w: String(w), h: String(h)});
            return;
        }
        const next = clampExpand(
            {...expand, width: Math.max(nextW, source.width), height: Math.max(nextH, source.height)},
            source.width,
            source.height,
        );
        setExpand(next);
        setSizeInput({w: String(next.width), h: String(next.height)});
    };

    const focusSizeInput = (field: 'w' | 'h') => {
        sizeInputFocus.current = field;
    };

    const blurSizeInput = () => {
        sizeInputFocus.current = null;
        applySize();
    };

    const beginSizeEdit = (mode: SizeMode) => {
        if (!source) return;
        if (sizeSession?.mode === mode) return;
        pointer.stop(true);
        invalidateEncodedOutput();

        let prevSizeMode = sizeMode;
        let prevCrop = crop;
        let prevExpand = expand;
        let prevFillTransparent = fillTransparent;
        let prevFillColor = fillColor;
        if (sizeSession?.mode === 'crop') {
            prevSizeMode = sizeSession.sizeMode;
            prevCrop = sizeSession.crop;
            setCrop(sizeSession.crop);
        } else if (sizeSession?.mode === 'expand') {
            prevSizeMode = sizeSession.sizeMode;
            prevExpand = sizeSession.expand;
            prevFillTransparent = sizeSession.fillTransparent;
            prevFillColor = sizeSession.fillColor;
            setExpand(sizeSession.expand);
            setFillTransparent(sizeSession.fillTransparent);
            setFillColor(sizeSession.fillColor);
        }

        setSizeMode(mode);
        setImageSelected(false);
        if (mode === 'crop') {
            setSizeSession({mode: 'crop', sizeMode: prevSizeMode, crop: {...prevCrop}});
            return;
        }
        setSizeSession({
            mode: 'expand',
            sizeMode: prevSizeMode,
            expand: {...prevExpand},
            fillTransparent: prevFillTransparent,
            fillColor: prevFillColor,
        });
    };

    const commitSizeEdit = () => {
        pointer.stop(false);
        setSizeSession(null);
        setImageSelected(false);
    };

    const cancelSizeEdit = () => {
        if (!sizeSession) return;
        pointer.stop(true);
        setSizeMode(sizeSession.sizeMode);
        if (sizeSession.mode === 'crop') setCrop(sizeSession.crop);
        else {
            setExpand(sizeSession.expand);
            setFillTransparent(sizeSession.fillTransparent);
            setFillColor(sizeSession.fillColor);
        }
        setSizeSession(null);
        setImageSelected(false);
    };

    const showEncodedPreview = Boolean(
        source &&
        encodedOutput &&
        encodedOutput.url &&
        encodedOutput.key === outputKey &&
        (outputFormat === 'jpg' || outputFormat === 'webp') &&
        !sizeSession &&
        !pointer.dragging,
    );

    const outputSizeText = !source
        ? t('imageTool.infoEmpty')
        : encodedOutput?.key !== outputKey
            ? t('imageTool.outputSizePending')
            : encodedOutput.error === 'webp'
                ? t('imageTool.webpUnsupported')
                : encodedOutput.error
                    ? t('imageTool.outputSizeUnavailable')
                    : formatBytes(encodedOutput.bytes);

    return (
        <Reveal index={0} fill active={active}>
            <ToolLayout className="image-tool">
                <ToolLayoutContent>
                    <div
                        className="grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1.2fr)_minmax(228px,0.72fr)] grid-rows-[minmax(0,1fr)] max-[700px]:grid-cols-1 max-[700px]:grid-rows-[minmax(0,1fr)_minmax(0,1fr)]">
                        <ImageStage
                            previewRef={previewRef}
                            emptyRef={emptyRef}
                            source={source}
                            over={over}
                            dropProps={fileDrop.dropProps}
                            onPickFile={() => void fileDrop.pick()}
                            dragging={pointer.dragging}
                            sizeMode={sizeMode}
                            cropEditing={cropEditing}
                            expandEditing={expandEditing}
                            crop={crop}
                            expand={expand}
                            fit={fit}
                            fillTransparent={fillTransparent}
                            fillColor={fillColor}
                            imageSelected={imageSelected}
                            showEncodedPreview={showEncodedPreview}
                            encodedOutput={encodedOutput}
                            onClearSelection={clearSelection}
                            onSelectImage={() => setImageSelected(true)}
                            onCropChange={setCrop}
                            onExpandChange={setExpand}
                            startGeometry={startGeometry}
                        />
                        <ImageControlsPanel
                            source={source}
                            sourceFormat={sourceFormat}
                            sourceBytes={sourceBytes}
                            sizeSession={sizeSession}
                            sizeInput={sizeInput}
                            fillTransparent={fillTransparent}
                            fillColor={fillColor}
                            outputFormat={outputFormat}
                            svgAllowed={svgAllowed}
                            showQuality={showQuality}
                            quality={quality}
                            targetSize={targetSize}
                            compressing={compressing}
                            dragging={pointer.dragging}
                            out={out}
                            outputSizeText={outputSizeText}
                            onBeginSizeEdit={beginSizeEdit}
                            onCancelSizeEdit={cancelSizeEdit}
                            onCommitSizeEdit={commitSizeEdit}
                            onFocusSizeInput={focusSizeInput}
                            onBlurSizeInput={blurSizeInput}
                            onSizeInputChange={(field, value) =>
                                setSizeInput((current) => ({...current, [field]: value}))
                            }
                            onFillTransparentChange={setFillTransparent}
                            onFillColorChange={setFillColor}
                            onOutputFormatChange={setOutputFormat}
                            onQualityChange={setQuality}
                            onTargetSizeChange={setTargetSize}
                            onCompressToTarget={() => void compressToTarget()}
                        />
                    </div>
                </ToolLayoutContent>
                <ToolLayoutFooter>
                    <ToolActionBar
                        label={t('imageTool.actions')}
                        actions={[
                            {
                                key: 'clear',
                                label: t('imageTool.clear'),
                                icon: Trash,
                                variant: 'tertiary',
                                disabled: !source,
                                onPress: () => resetImage(null),
                            },
                            {
                                key: 'restore',
                                label: t('imageTool.restore'),
                                icon: ArrowCounterClockwise,
                                variant: 'tertiary',
                                disabled: !source,
                                onPress: () => {
                                    if (source) resetImage(source);
                                },
                            },
                            {
                                key: 'export',
                                label: t('imageTool.export'),
                                icon: DownloadSimple,
                                variant: 'primary',
                                disabled: !source || Boolean(sizeSession) || pointer.dragging,
                                onPress: () => void exportImage(),
                            },
                        ]}
                    />
                </ToolLayoutFooter>
            </ToolLayout>
        </Reveal>
    );
}
