import {type PointerEvent as ReactPointerEvent, type RefObject} from 'react';
import {Image as ImageIcon, UploadSimple} from '@phosphor-icons/react';
import {useTranslation} from 'react-i18next';

import {Button} from '../ui/button';
import FileDropEmpty, {type useFileDrop} from '../fileDrop';
import {clampExpand, fromPoints, moveRect, pointInFit, resizeRect} from './image-utils';
import {
    EDGE_HANDLES,
    type EdgeHandle,
    type EncodedOutput,
    type ExpandCanvas,
    type Fit,
    HANDLE_CURSOR,
    HANDLE_KEY,
    HANDLE_POS,
    type Rect,
    type SizeMode,
    type SourceImage,
} from './types';

type ImageStageProps = {
    previewRef: RefObject<HTMLDivElement | null>;
    emptyRef: RefObject<HTMLButtonElement | null>;
    source: SourceImage | null;
    over: boolean;
    dropProps: ReturnType<typeof useFileDrop>['dropProps'];
    onPickFile: () => void;
    dragging: boolean;
    sizeMode: SizeMode;
    cropEditing: boolean;
    expandEditing: boolean;
    crop: Rect;
    expand: ExpandCanvas;
    fit: Fit;
    fillTransparent: boolean;
    fillColor: string;
    imageSelected: boolean;
    showEncodedPreview: boolean;
    encodedOutput: EncodedOutput | null;
    onClearSelection: () => void;
    onSelectImage: () => void;
    onCropChange: (next: Rect) => void;
    onExpandChange: (next: ExpandCanvas) => void;
    startGeometry: (
        event: ReactPointerEvent,
        onMoveFn: (e: PointerEvent) => void,
        onEnd: (canceled: boolean) => void,
    ) => void;
};

function stagePoint(event: PointerEvent, origin: DOMRect, snapped: Fit) {
    return pointInFit(event.clientX, event.clientY, origin, snapped);
}

export function ImageStage({
    previewRef,
    emptyRef,
    source,
    over,
    dropProps,
    onPickFile,
    dragging,
    sizeMode,
    cropEditing,
    expandEditing,
    crop,
    expand,
    fit,
    fillTransparent,
    fillColor,
    imageSelected,
    showEncodedPreview,
    encodedOutput,
    onClearSelection,
    onSelectImage,
    onCropChange,
    onExpandChange,
    startGeometry,
}: ImageStageProps) {
    const {t} = useTranslation();

    const beginCropDraw = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!source || !cropEditing) return;
        const origin = event.currentTarget.getBoundingClientRect();
        const snapped = {...fit};
        const start = stagePoint(event.nativeEvent, origin, snapped);
        const prev = crop;
        const live = {...prev};
        onClearSelection();
        startGeometry(
            event,
            (move) => {
                const p = stagePoint(move, origin, snapped);
                live.w = Math.abs(p.x - start.x);
                live.h = Math.abs(p.y - start.y);
                onCropChange(fromPoints(start.x, start.y, p.x, p.y, source.width, source.height));
            },
            (canceled) => {
                if (canceled || live.w < 2 || live.h < 2) onCropChange(prev);
            },
        );
    };

    const beginCropMove = (event: ReactPointerEvent) => {
        if (!source || !cropEditing) return;
        event.stopPropagation();
        const origin = previewRef.current?.getBoundingClientRect();
        if (!origin) return;
        const snapped = {...fit};
        const start = stagePoint(event.nativeEvent, origin, snapped);
        const prev = crop;
        onClearSelection();
        startGeometry(
            event,
            (move) => {
                const p = stagePoint(move, origin, snapped);
                onCropChange(moveRect(prev, p.x - start.x, p.y - start.y, source.width, source.height));
            },
            (canceled) => {
                if (canceled) onCropChange(prev);
            },
        );
    };

    const beginCropResize = (event: ReactPointerEvent, handle: EdgeHandle) => {
        if (!source || !cropEditing) return;
        event.stopPropagation();
        const origin = previewRef.current?.getBoundingClientRect();
        if (!origin) return;
        const snapped = {...fit};
        const prev = crop;
        startGeometry(
            event,
            (move) => {
                const p = stagePoint(move, origin, snapped);
                onCropChange(resizeRect(prev, handle, p.x, p.y, source.width, source.height));
            },
            (canceled) => {
                if (canceled) onCropChange(prev);
            },
        );
    };

    const beginExpand = (event: ReactPointerEvent, handle: EdgeHandle) => {
        if (!source || !expandEditing) return;
        event.stopPropagation();
        const origin = previewRef.current?.getBoundingClientRect();
        if (!origin) return;
        const snapped = {...fit};
        const prev = expand;
        startGeometry(
            event,
            (move) => {
                const p = stagePoint(move, origin, snapped);
                const next = {...prev};
                if (handle.includes('e')) next.width = p.x;
                if (handle.includes('s')) next.height = p.y;
                if (handle.includes('w')) {
                    next.width = prev.width - p.x;
                    next.imageX = prev.imageX - p.x;
                }
                if (handle.includes('n')) {
                    next.height = prev.height - p.y;
                    next.imageY = prev.imageY - p.y;
                }
                onExpandChange(clampExpand(next, source.width, source.height));
            },
            (canceled) => {
                if (canceled) onExpandChange(prev);
            },
        );
    };

    const beginImageMove = (event: ReactPointerEvent) => {
        if (!source || !expandEditing) return;
        event.stopPropagation();
        const origin = previewRef.current?.getBoundingClientRect();
        if (!origin) return;
        const snapped = {...fit};
        const start = stagePoint(event.nativeEvent, origin, snapped);
        const prev = expand;
        onSelectImage();
        startGeometry(
            event,
            (move) => {
                const p = stagePoint(move, origin, snapped);
                onExpandChange(
                    clampExpand(
                        {
                            ...prev,
                            imageX: prev.imageX + p.x - start.x,
                            imageY: prev.imageY + p.y - start.y,
                        },
                        source.width,
                        source.height,
                    ),
                );
            },
            (canceled) => {
                if (canceled) onExpandChange(prev);
            },
        );
    };

    const cropStyle =
        source && cropEditing
            ? {
                left: fit.x + crop.x * fit.scale,
                top: fit.y + crop.y * fit.scale,
                width: crop.w * fit.scale,
                height: crop.h * fit.scale,
            }
            : null;

    const canvasStyle =
        source && (sizeMode === 'expand' || (sizeMode === 'crop' && !cropEditing))
            ? {left: fit.x, top: fit.y, width: fit.w, height: fit.h}
            : null;

    const imageStyle =
        source && sizeMode === 'expand'
            ? {
                left: expand.imageX * fit.scale,
                top: expand.imageY * fit.scale,
                width: source.width * fit.scale,
                height: source.height * fit.scale,
            }
            : source && cropEditing
                ? {left: fit.x, top: fit.y, width: fit.w, height: fit.h}
                : source && sizeMode === 'crop'
                    ? {
                        left: -crop.x * fit.scale,
                        top: -crop.y * fit.scale,
                        width: source.width * fit.scale,
                        height: source.height * fit.scale,
                    }
                    : null;

    return (
        <div className="flex h-full min-h-0 min-w-0 flex-col">
            <div
                ref={previewRef}
                tabIndex={source ? 0 : -1}
                aria-label={t('imageTool.preview')}
                data-empty={source ? undefined : 'true'}
                data-over={over ? 'true' : undefined}
                data-dragging={dragging ? 'true' : undefined}
                {...dropProps}
                className="image-tool-stage relative min-h-0 flex-1 overflow-hidden outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ring-inset"
            >
                {over ? (
                    <span className="sr-only" role="status">
                        {t('fileDrop.release')}
                    </span>
                ) : null}
                {!source ? (
                    <FileDropEmpty
                        icon={ImageIcon}
                        title={t('imageTool.emptyTitle')}
                        desc={t('imageTool.emptyHint')}
                        actionLabel={t('imageTool.chooseFile')}
                        onChooseFile={onPickFile}
                        actionRef={emptyRef}
                        over={over}
                        framed={false}
                        announce={false}
                    />
                ) : (
                    <>
                        {sizeMode === 'expand' && canvasStyle ? (
                            <div
                                className="absolute z-[1]"
                                style={canvasStyle}
                                onPointerDown={() => onClearSelection()}
                            >
                                <div className="absolute inset-0 overflow-hidden">
                                    <div
                                        data-fill="true"
                                        className={`absolute inset-0 ${fillTransparent ? 'image-tool-check' : ''}`}
                                        style={fillTransparent ? undefined : {backgroundColor: fillColor}}
                                    />
                                    {imageStyle ? (
                                        <img
                                            src={source.dataUrl}
                                            alt={source.name}
                                            draggable={false}
                                            aria-label={expandEditing ? t('imageTool.moveImage') : undefined}
                                            data-selected={imageSelected ? 'true' : undefined}
                                            className={`image-tool-photo absolute max-h-none max-w-none select-none ${expandEditing ? 'cursor-move' : ''} ${showEncodedPreview ? 'opacity-0' : ''}`}
                                            style={imageStyle}
                                            onPointerDown={expandEditing ? beginImageMove : undefined}
                                        />
                                    ) : null}
                                    {showEncodedPreview && encodedOutput?.url ? (
                                        <img
                                            src={encodedOutput.url}
                                            alt=""
                                            aria-hidden
                                            draggable={false}
                                            className="pointer-events-none absolute inset-0 max-h-none max-w-none size-full"
                                        />
                                    ) : null}
                                </div>
                                {expandEditing
                                    ? EDGE_HANDLES.map((handle) => (
                                        <button
                                            key={handle}
                                            type="button"
                                            className="image-tool-handle outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ring-inset"
                                            style={{
                                                ...HANDLE_POS[handle],
                                                cursor: HANDLE_CURSOR[handle],
                                            }}
                                            aria-label={t('imageTool.expandHandle', {
                                                handle: t(HANDLE_KEY[handle]),
                                            })}
                                            onPointerDown={(event) => beginExpand(event, handle)}
                                        />
                                    ))
                                    : null}
                            </div>
                        ) : null}
                        {sizeMode === 'crop' && !cropEditing && canvasStyle ? (
                            <div className="absolute z-[1] overflow-hidden" style={canvasStyle}>
                                {imageStyle ? (
                                    <img
                                        src={source.dataUrl}
                                        alt={source.name}
                                        draggable={false}
                                        className={`absolute max-h-none max-w-none select-none ${showEncodedPreview ? 'opacity-0' : ''}`}
                                        style={imageStyle}
                                    />
                                ) : null}
                                {showEncodedPreview && encodedOutput?.url ? (
                                    <img
                                        src={encodedOutput.url}
                                        alt=""
                                        aria-hidden
                                        draggable={false}
                                        className="pointer-events-none absolute inset-0 max-h-none max-w-none size-full"
                                    />
                                ) : null}
                            </div>
                        ) : null}
                        {cropEditing && imageStyle ? (
                            <img
                                src={source.dataUrl}
                                alt={source.name}
                                draggable={false}
                                className="absolute max-h-none max-w-none select-none"
                                style={imageStyle}
                            />
                        ) : null}
                        {cropEditing ? (
                            <div
                                className="absolute inset-0 z-[1] cursor-crosshair"
                                onPointerDown={beginCropDraw}
                            />
                        ) : null}
                        {cropStyle ? (
                            <div
                                role="group"
                                aria-label={t('imageTool.moveCrop')}
                                className="image-tool-crop absolute z-[2] cursor-move border border-primary"
                                style={cropStyle}
                                onPointerDown={beginCropMove}
                            >
                                {EDGE_HANDLES.map((handle) => (
                                    <button
                                        key={handle}
                                        type="button"
                                        className="image-tool-handle outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ring-inset"
                                        style={{...HANDLE_POS[handle], cursor: HANDLE_CURSOR[handle]}}
                                        aria-label={t('imageTool.cropHandle', {
                                            handle: t(HANDLE_KEY[handle]),
                                        })}
                                        onPointerDown={(event) => beginCropResize(event, handle)}
                                    />
                                ))}
                            </div>
                        ) : null}
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            className="image-tool-replace absolute top-2 right-2 bg-background"
                            aria-label={t('imageTool.replace')}
                            onClick={onPickFile}
                        >
                            <UploadSimple weight="regular"/>
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
}
