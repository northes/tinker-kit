import {ArrowsOut, Crop} from '@phosphor-icons/react';
import {useTranslation} from 'react-i18next';

import {formatBytes, type ImageOutputFormat} from '../../lib/image-output';
import {Button} from '../ui/button';
import {
    ColorPicker,
    ColorPickerAlphaSlider,
    ColorPickerArea,
    ColorPickerContent,
    ColorPickerEyeDropper,
    ColorPickerFormatSelect,
    ColorPickerHueSlider,
    ColorPickerInput,
    ColorPickerSwatch,
    ColorPickerTrigger,
} from '../ui/color-picker';
import {Input} from '../ui/input';
import {Label} from '../ui/label';
import {ScrollArea} from '../ui/scroll-area';
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from '../ui/select';
import {Slider} from '../ui/slider';
import {Switch} from '../ui/switch';
import {Toggle} from '../ui/toggle';
import {isSvgSource} from './image-utils';
import {
    FORMAT_LABEL_KEY,
    MAX_OUTPUT,
    OUTPUT_FORMATS,
    type SizeMode,
    type SizeSession,
    type SourceImage,
} from './types';

type ImageControlsPanelProps = {
    source: SourceImage | null;
    sourceFormat: Exclude<ImageOutputFormat, 'ico'> | '';
    sourceBytes: number;
    sizeSession: SizeSession | null;
    sizeInput: { w: string; h: string };
    fillTransparent: boolean;
    fillColor: string;
    outputFormat: ImageOutputFormat;
    svgAllowed: boolean;
    showQuality: boolean;
    quality: number;
    targetSize: string;
    compressing: boolean;
    dragging: boolean;
    out: { w: number; h: number };
    outputSizeText: string;
    onBeginSizeEdit: (mode: SizeMode) => void;
    onCancelSizeEdit: () => void;
    onCommitSizeEdit: () => void;
    onFocusSizeInput: (field: 'w' | 'h') => void;
    onBlurSizeInput: () => void;
    onSizeInputChange: (field: 'w' | 'h', value: string) => void;
    onFillTransparentChange: (checked: boolean) => void;
    onFillColorChange: (color: string) => void;
    onOutputFormatChange: (format: ImageOutputFormat) => void;
    onQualityChange: (quality: number) => void;
    onTargetSizeChange: (value: string) => void;
    onCompressToTarget: () => void;
};

export function ImageControlsPanel({
    source,
    sourceFormat,
    sourceBytes,
    sizeSession,
    sizeInput,
    fillTransparent,
    fillColor,
    outputFormat,
    svgAllowed,
    showQuality,
    quality,
    targetSize,
    compressing,
    dragging,
    out,
    outputSizeText,
    onBeginSizeEdit,
    onCancelSizeEdit,
    onCommitSizeEdit,
    onFocusSizeInput,
    onBlurSizeInput,
    onSizeInputChange,
    onFillTransparentChange,
    onFillColorChange,
    onOutputFormatChange,
    onQualityChange,
    onTargetSizeChange,
    onCompressToTarget,
}: ImageControlsPanelProps) {
    const {t} = useTranslation();

    const formatItems = OUTPUT_FORMATS.map((format) => ({
        value: format,
        label: t(FORMAT_LABEL_KEY[format]),
    }));

    return (
        <ScrollArea
            className="image-tool-controls h-full min-h-0 min-w-0 border-border max-[700px]:border-t min-[701px]:border-l [padding-inline-end:var(--overlay-scrollbar-size)]"
            options={{overflow: {x: 'hidden'}}}>
            <div className="flex min-h-0 flex-col">
                <div className="flex flex-col gap-2 py-2.5 pl-3 max-[700px]:pl-0">
                    <dl
                        className="image-tool-meta m-0 flex min-w-0 flex-wrap items-baseline gap-y-0.5 text-[11px] leading-4 text-muted-foreground"
                        aria-label={t('imageTool.info')}
                    >
                        {source ? (
                            <>
                                <div className="flex min-w-0 items-baseline gap-1">
                                    <dt className="sr-only">{t('imageTool.infoDimensions')}</dt>
                                    <dd className="m-0 min-w-0 truncate tabular-nums">
                                        {t('imageTool.dimensions', {
                                            width: source.width,
                                            height: source.height,
                                        })}
                                    </dd>
                                </div>
                                <div className="flex min-w-0 items-baseline gap-1">
                                    <dt className="sr-only">{t('imageTool.infoFormat')}</dt>
                                    <dd className="m-0 min-w-0 truncate">
                                        {sourceFormat ? t(FORMAT_LABEL_KEY[sourceFormat]) : t('imageTool.infoEmpty')}
                                    </dd>
                                </div>
                                <div className="flex min-w-0 items-baseline gap-1">
                                    <dt className="sr-only">{t('imageTool.infoSize')}</dt>
                                    <dd className="m-0 min-w-0 truncate tabular-nums">
                                        {formatBytes(sourceBytes)}
                                    </dd>
                                </div>
                            </>
                        ) : (
                            <div className="flex min-w-0 items-baseline gap-1">
                                <dt className="sr-only">{t('imageTool.info')}</dt>
                                <dd className="m-0">{t('imageTool.infoEmpty')}</dd>
                            </div>
                        )}
                    </dl>
                    <section
                        className="flex flex-col gap-2 border-t border-border pt-2.5"
                        aria-labelledby="image-size-heading"
                    >
                        <div
                            className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                            <h2
                                id="image-size-heading"
                                className="m-0 min-w-0 font-mono text-[10px] font-medium uppercase tracking-[.04em] text-muted-foreground"
                            >
                                {t('imageTool.size')}
                            </h2>
                            <div className="image-tool-size-actions">
                                <Toggle
                                    size="sm"
                                    className="flex-none"
                                    pressed={sizeSession?.mode === 'crop'}
                                    disabled={!source}
                                    onClick={() => onBeginSizeEdit('crop')}
                                    onPressedChange={() => onBeginSizeEdit('crop')}
                                    aria-label={t('imageTool.crop')}
                                >
                                    <Crop weight="regular" data-icon="inline-start"/>
                                    {t('imageTool.crop')}
                                </Toggle>
                                <Toggle
                                    size="sm"
                                    className="flex-none"
                                    pressed={sizeSession?.mode === 'expand'}
                                    disabled={!source}
                                    onClick={() => onBeginSizeEdit('expand')}
                                    onPressedChange={() => onBeginSizeEdit('expand')}
                                    aria-label={t('imageTool.expand')}
                                >
                                    <ArrowsOut weight="regular" data-icon="inline-start"/>
                                    {t('imageTool.expand')}
                                </Toggle>
                            </div>
                        </div>
                        {sizeSession ? (
                            <>
                                <p className="m-0 text-[11px] leading-5 text-muted-foreground"
                                   role="status">
                                    {sizeSession.mode === 'crop'
                                        ? t('imageTool.cropHint')
                                        : t('imageTool.expandHint')}
                                </p>
                                <div
                                    className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-end gap-2">
                                    <Label
                                        htmlFor="image-size-width"
                                        className="flex-col items-stretch gap-1.5 text-[11px] text-muted-foreground"
                                    >
                                        {t('imageTool.width')}
                                        <Input
                                            id="image-size-width"
                                            type="number"
                                            min={1}
                                            max={MAX_OUTPUT}
                                            value={sizeInput.w}
                                            onFocus={() => onFocusSizeInput('w')}
                                            onBlur={onBlurSizeInput}
                                            onChange={(event) => onSizeInputChange('w', event.target.value)}
                                        />
                                    </Label>
                                    <Label
                                        htmlFor="image-size-height"
                                        className="flex-col items-stretch gap-1.5 text-[11px] text-muted-foreground"
                                    >
                                        {t('imageTool.height')}
                                        <Input
                                            id="image-size-height"
                                            type="number"
                                            min={1}
                                            max={MAX_OUTPUT}
                                            value={sizeInput.h}
                                            onFocus={() => onFocusSizeInput('h')}
                                            onBlur={onBlurSizeInput}
                                            onChange={(event) => onSizeInputChange('h', event.target.value)}
                                        />
                                    </Label>
                                </div>
                                {sizeSession.mode === 'expand' ? (
                                    <div
                                        className="flex flex-col gap-2"
                                        role="group"
                                        aria-label={t('imageTool.fill')}
                                    >
                                        <Label
                                            htmlFor="image-fill-transparent"
                                            className="justify-between text-[11px] text-muted-foreground"
                                        >
                                            <span>{t('imageTool.fillTransparent')}</span>
                                            <Switch
                                                id="image-fill-transparent"
                                                checked={fillTransparent}
                                                onCheckedChange={(checked) => onFillTransparentChange(checked === true)}
                                                size="sm"
                                            />
                                        </Label>
                                        {!fillTransparent ? (
                                            <Label
                                                htmlFor="image-fill-color-label"
                                                className="justify-between text-[11px] text-muted-foreground"
                                            >
                                                <span id="image-fill-color-label" className="min-w-0 truncate">
                                                    {t('imageTool.fillColor')}
                                                </span>
                                                <ColorPicker
                                                    value={fillColor}
                                                    onValueChange={onFillColorChange}
                                                    defaultFormat="hex"
                                                >
                                                    <ColorPickerTrigger
                                                        className="px-0 py-0"
                                                        aria-labelledby="image-fill-color-label"
                                                        render={<ColorPickerSwatch/>}
                                                    />
                                                    <ColorPickerContent>
                                                        <ColorPickerArea/>
                                                        <div className="flex items-center gap-2">
                                                            <ColorPickerEyeDropper/>
                                                            <div className="flex flex-1 flex-col gap-2">
                                                                <ColorPickerHueSlider/>
                                                                <ColorPickerAlphaSlider/>
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-2">
                                                            <ColorPickerFormatSelect/>
                                                            <ColorPickerInput/>
                                                        </div>
                                                    </ColorPickerContent>
                                                </ColorPicker>
                                            </Label>
                                        ) : null}
                                    </div>
                                ) : null}
                                <div className="flex flex-wrap justify-end gap-2">
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="flex-none"
                                        onClick={onCancelSizeEdit}
                                    >
                                        {t('imageTool.editCancel')}
                                    </Button>
                                    <Button
                                        variant="default"
                                        size="sm"
                                        className="flex-none"
                                        onClick={onCommitSizeEdit}
                                    >
                                        {t('imageTool.editDone')}
                                    </Button>
                                </div>
                            </>
                        ) : null}
                    </section>
                    <section
                        className="flex flex-col gap-2 border-t border-border pt-2.5"
                        aria-labelledby="image-output-heading"
                    >
                        <h2
                            id="image-output-heading"
                            className="m-0 font-mono text-[10px] font-medium uppercase tracking-[.04em] text-muted-foreground"
                        >
                            {t('imageTool.output')}
                        </h2>
                        <Label
                            htmlFor="image-output-format"
                            className="flex-col items-stretch gap-1.5 text-[11px] text-muted-foreground"
                        >
                            {t('imageTool.format')}
                            <Select
                                items={formatItems}
                                value={outputFormat}
                                disabled={!source}
                                onValueChange={(value) => {
                                    if (
                                        value === 'jpg' ||
                                        value === 'png' ||
                                        value === 'webp' ||
                                        value === 'ico' ||
                                        value === 'svg'
                                    ) {
                                        if (value === 'svg' && !svgAllowed) return;
                                        onOutputFormatChange(value);
                                    }
                                }}
                            >
                                <SelectTrigger
                                    id="image-output-format"
                                    size="sm"
                                    className="h-7 w-full min-w-0 text-[11px]"
                                    aria-label={t('imageTool.format')}
                                >
                                    <SelectValue/>
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectGroup>
                                        {OUTPUT_FORMATS.map((format) => (
                                            <SelectItem
                                                key={format}
                                                value={format}
                                                disabled={format === 'svg' && !svgAllowed}
                                            >
                                                {t(FORMAT_LABEL_KEY[format])}
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                </SelectContent>
                            </Select>
                        </Label>
                        {source && isSvgSource(source) && !svgAllowed ? (
                            <p className="m-0 text-[11px] leading-5 text-muted-foreground">
                                {t('imageTool.svgEditedHint')}
                            </p>
                        ) : null}
                        {showQuality ? (
                            <div className="flex flex-col gap-1.5">
                                <div
                                    className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                    <span id="image-quality-label">{t('imageTool.quality')}</span>
                                    <span className="tabular-nums">{t('imageTool.qualityValue', {value: quality})}</span>
                                </div>
                                <Slider
                                    min={1}
                                    max={100}
                                    step={1}
                                    value={[quality]}
                                    disabled={!source}
                                    aria-labelledby="image-quality-label"
                                    onValueChange={(value) => {
                                        const next = Array.isArray(value) ? value[0] : value;
                                        if (typeof next === 'number' && Number.isFinite(next)) onQualityChange(next);
                                    }}
                                />
                                <div
                                    className="flex items-end justify-between gap-2"
                                    role="group"
                                    aria-label={t('imageTool.compress')}
                                >
                                    <Label
                                        htmlFor="image-compress-target"
                                        className="flex min-w-0 flex-1 flex-col items-stretch gap-1.5 text-[11px] text-muted-foreground"
                                    >
                                        {t('imageTool.compressTarget')}
                                        <Input
                                            id="image-compress-target"
                                            type="number"
                                            min={1}
                                            inputMode="numeric"
                                            placeholder="1024"
                                            value={targetSize}
                                            disabled={!source}
                                            onChange={(event) => onTargetSizeChange(event.target.value)}
                                        />
                                    </Label>
                                    <div className="flex flex-none flex-col gap-1.5">
                                        <span className="h-4 text-[11px] text-muted-foreground">KB</span>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-8"
                                            disabled={!source || compressing || Boolean(sizeSession) || dragging}
                                            onClick={onCompressToTarget}
                                        >
                                            {t('imageTool.compress')}
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        ) : null}
                        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                            <dt>{t('imageTool.outputDimensions')}</dt>
                            <dd className="m-0 min-w-0 truncate text-right tabular-nums">
                                {source
                                    ? t('imageTool.dimensions', {width: out.w, height: out.h})
                                    : t('imageTool.infoEmpty')}
                            </dd>
                            <dt>{t('imageTool.outputSize')}</dt>
                            <dd className="m-0 min-w-0 truncate text-right tabular-nums" role="status" aria-live="polite">
                                {outputSizeText}
                            </dd>
                        </dl>
                    </section>
                </div>
            </div>
        </ScrollArea>
    );
}
