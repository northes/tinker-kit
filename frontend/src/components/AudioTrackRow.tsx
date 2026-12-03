import {
  ArrowCounterClockwise,
  CaretRight,
  FolderOpen,
  MusicNotes,
  Pause,
  Play,
  SpinnerGap,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { useId } from 'react';

import type { AudioPreviewMode } from '../lib/audioPreview';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from './ui/popover';
import { Slider } from './ui/slider';
import { ToolHeaderField } from './shared';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';

export type TrackFieldOption = {
  value: string;
  label: string;
};

// 音量以百分比表达相对增益，100% 为原始音量；全局与行内共用同一组边界。
export const AUDIO_VOLUME_MIN = 0;
export const AUDIO_VOLUME_MAX = 200;
export const AUDIO_VOLUME_STEP = 5;
export const AUDIO_VOLUME_DEFAULT = 100;

export type TrackVolumeControl = {
  value: number;
  display: string;
  inherited: boolean;
  // 是否为逐条覆盖后的音量；工具栏的全局音量既非继承也非覆盖，显式传 false。
  // 不传时按 `!inherited` 推断，行内调用点无需额外改动。
  overridden?: boolean;
  disabled: boolean;
  // 拖拽条的可访问名，不带数值：数值交给 aria-valuetext 播报，避免重复。
  ariaLabel: string;
  // 触发器的可访问名，需带上当前生效值，读屏 Tab 到按钮即可听到数值。
  triggerAriaLabel?: string;
  // 继承时用于说明「跟随全局（xx%）」，覆盖状态下不传。
  followHint?: string;
  resetLabel?: string;
  onChange: (value: number) => void;
  onReset?: () => void;
};

export type TrackFieldControl = {
  value: string;
  display: string;
  inherited: boolean;
  disabled: boolean;
  items: TrackFieldOption[];
  ariaLabel: string;
  onChange: (value: string) => void;
};

export type TrackPreviewControl = {
  // 当前（或最近一次）试听的目标；准备中也会填好。
  mode: AudioPreviewMode | null;
  playing: boolean;
  preparing: boolean;
  // 0–1。
  progress: number;
  labels: {
    playSource: string;
    playAdjusted: string;
    pauseSource: string;
    pauseAdjusted: string;
    preparingSource: string;
    preparingAdjusted: string;
    // 按钮上的可见短标签：两枚按钮的可访问名只有在悬停/读屏时才出现，
    // 可见文字才能让两枚按钮不靠猜区分。
    source: string;
    adjusted: string;
  };
  onToggle: (mode: AudioPreviewMode) => void;
};

export type AudioTrackRowProps = {
  index: number;
  start: number;
  measureRef: (element: HTMLLIElement | null) => void;
  name: string;
  relativePath: string;
  path: string;
  status: string;
  statusTone: 'idle' | 'progress' | 'succeeded' | 'failed';
  failureLines: string[];
  failuresExpanded: boolean;
  onToggleFailures: () => void;
  onOpenFolder: () => void;
  onRemove: () => void;
  removeDisabled: boolean;
  removeLabel: string;
  failureDetailsLabel: string;
  openFolderLabel: string;
  labels: {
    format: string;
    bitrate: string;
    sampleRate: string;
    channels: string;
    volume: string;
  };
  fields: {
    format: TrackFieldControl;
    bitrate: TrackFieldControl;
    sampleRate: TrackFieldControl;
    channels: TrackFieldControl;
  };
  volume: TrackVolumeControl;
  preview: TrackPreviewControl;
  // 参数区默认折叠，仅存在组件状态里。
  expanded: boolean;
  onToggleExpanded: () => void;
  expandLabel: string;
  collapseLabel: string;
  // 已单独覆盖的字段数；0 表示全部继承，不显示徽标。
  changedFields: number;
  changedFieldsLabel: string;
};

const STATUS_TONE_CLASS: Record<AudioTrackRowProps['statusTone'], string> = {
  idle: 'text-muted-foreground',
  progress: 'text-muted-foreground',
  succeeded: 'text-emerald-600 dark:text-emerald-400',
  failed: 'text-destructive',
};

// 行点击是展开/收起的便捷方式；行内的按钮、输入与滑块有自己的动作，不参与折叠。
function isInteractiveTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest(
      'button, a, input, select, textarea, [role="slider"], [role="checkbox"], [role="menuitem"], [data-row-toggle="ignore"]',
    )
  );
}

function TrackFieldSelect({
  id,
  label,
  control,
}: {
  id: string;
  label: string;
  control: TrackFieldControl;
}) {
  return (
    <ToolHeaderField label={label} htmlFor={id}>
      <Select
        value={control.value}
        items={control.items}
        onValueChange={(value) => {
          if (!value) return;
          control.onChange(value);
        }}
      >
        <SelectTrigger
          id={id}
          size="sm"
          className="h-7 w-[116px] text-[11px]"
          aria-label={control.ariaLabel}
          disabled={control.disabled}
        >
          {/* 覆盖状态用圆点形状标记，不依赖颜色；继承时只隐藏圆点，槽位始终占位。 */}
          <span className="flex w-1.5 flex-none justify-center" aria-hidden="true">
            <span
              className={`size-1.5 rounded-full bg-primary ${control.inherited ? 'invisible' : ''}`}
            />
          </span>
          {/* 继承状态下仍显示生效值，并用弱化颜色与覆盖值区分。 */}
          <SelectValue className={control.inherited ? 'text-muted-foreground' : undefined}>
            {control.display}
          </SelectValue>
        </SelectTrigger>
        {/* 「跟随全局（…）」是句子级文案，比 116px 的触发器宽；
            固定成触发器宽度会被裁掉，这里按内容自适应，下限仍由组件默认的 min-w-36 兜住。 */}
        <SelectContent className="w-auto">
          <SelectGroup>
            {control.items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </ToolHeaderField>
  );
}

// 工具栏与行内共用：触发器显示百分比，拖拽条只在 popover 内出现。
// 覆盖状态下触发器恢复常规色并出现圆点；复位入口（跟随全局）也移入 popover。
export function AudioVolumeField({
  label,
  control,
}: {
  label: string;
  control: TrackVolumeControl;
}) {
  const showReset = !control.inherited && control.onReset && control.resetLabel;
  const overridden = control.overridden ?? !control.inherited;

  return (
    <ToolHeaderField label={label}>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 w-[64px] justify-start gap-1.5 pr-2 pl-2.5 text-[11px] font-normal tabular-nums"
              aria-label={control.triggerAriaLabel ?? control.ariaLabel}
              title={control.inherited ? control.followHint : undefined}
            />
          }
          disabled={control.disabled}
        >
          {/* 覆盖状态用圆点标记，与四个下拉保持同一套继承语言；全局音量不显示圆点。 */}
          {/* 槽位始终存在，避免覆盖状态切换时文字横向跳动。 */}
          <span className="flex w-1.5 flex-none justify-center" aria-hidden="true">
            <span className={`size-1.5 rounded-full bg-primary ${overridden ? '' : 'invisible'}`} />
          </span>
          <span className={control.inherited ? 'text-muted-foreground' : 'text-foreground'}>
            {control.display}
          </span>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60">
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle className="text-[11px] font-medium text-muted-foreground">
              {label}
            </PopoverTitle>
            <span
              className={`text-[11px] tabular-nums ${
                control.inherited ? 'text-muted-foreground' : 'text-foreground'
              }`}
              aria-hidden="true"
            >
              {control.display}
            </span>
          </div>
          <Slider
            min={AUDIO_VOLUME_MIN}
            max={AUDIO_VOLUME_MAX}
            step={AUDIO_VOLUME_STEP}
            value={[control.value]}
            disabled={control.disabled}
            aria-label={control.ariaLabel}
            aria-valuetext={control.display}
            onValueChange={(next) => {
              const value = Array.isArray(next) ? next[0] : next;
              if (typeof value !== 'number') return;
              control.onChange(Math.round(value));
            }}
          />
          {showReset ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 justify-start gap-1.5 px-2 text-[11px] font-normal text-muted-foreground hover:text-foreground"
              onClick={control.onReset}
              aria-label={control.resetLabel}
              title={control.resetLabel}
            >
              <ArrowCounterClockwise className="size-3.5" aria-hidden="true" />
              <span>{control.resetLabel}</span>
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
    </ToolHeaderField>
  );
}

// 两枚试听按钮：同一时刻只有一个目标在播放或准备，按钮形状与可访问名随之切换。
function PreviewButton({
  mode,
  preview,
}: {
  mode: AudioPreviewMode;
  preview: TrackPreviewControl;
}) {
  const source = mode === 'source';
  const active = preview.mode === mode;
  const targetLabel = source ? preview.labels.source : preview.labels.adjusted;
  const preparing = active && preview.preparing;
  const playing = active && preview.playing;
  const label = preparing
    ? source
      ? preview.labels.preparingSource
      : preview.labels.preparingAdjusted
    : playing
      ? source
        ? preview.labels.pauseSource
        : preview.labels.pauseAdjusted
      : source
        ? preview.labels.playSource
        : preview.labels.playAdjusted;

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      // 图标只表达播放状态，可见短标签表达播放的是源还是调整后；当前目标用常规色标明。
      className={`h-6 flex-none gap-1 px-1.5 text-[10px] font-normal tabular-nums ${
        active ? 'text-foreground' : 'text-muted-foreground/70'
      } hover:text-foreground`}
      aria-label={label}
      title={label}
      onClick={(event) => {
        // 按钮只负责试听，不触发整行的展开/收起。
        event.stopPropagation();
        preview.onToggle(mode);
      }}
    >
      {preparing ? (
        <SpinnerGap className="animate-spin" aria-hidden="true" />
      ) : playing ? (
        <Pause aria-hidden="true" />
      ) : (
        <Play aria-hidden="true" />
      )}
      <span aria-hidden="true">{targetLabel}</span>
    </Button>
  );
}

export function AudioTrackRow({
  index,
  start,
  measureRef,
  name,
  relativePath,
  path,
  status,
  statusTone,
  failureLines,
  failuresExpanded,
  onToggleFailures,
  onOpenFolder,
  onRemove,
  removeDisabled,
  removeLabel,
  failureDetailsLabel,
  openFolderLabel,
  labels,
  fields,
  volume,
  preview,
  expanded,
  onToggleExpanded,
  expandLabel,
  collapseLabel,
  changedFields,
  changedFieldsLabel,
}: AudioTrackRowProps) {
  const fieldId = useId();
  const paramsId = `${fieldId}-params`;
  const failuresId = `${fieldId}-failures`;
  const showProgress = preview.mode !== null && (preview.playing || preview.progress > 0);

  return (
    <li
      ref={measureRef}
      data-index={index}
      className={`absolute inset-x-0 top-0 flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-md px-3 py-2 transition-colors hover:bg-muted/50 ${
        index % 2 === 1 ? 'bg-muted/30' : ''
      }`}
      style={{ transform: `translateY(${start}px)` }}
      data-audio-path={path}
      onClick={(event) => {
        if (isInteractiveTarget(event.target)) return;
        onToggleExpanded();
      }}
    >
      <div className="relative flex min-w-0 items-center gap-2">
        <MusicNotes className="size-3.5 flex-none text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0 truncate text-[11px] font-medium text-foreground" title={path}>
            {name}
          </span>
          <div className="flex flex-none items-center gap-0.5">
            <PreviewButton mode="source" preview={preview} />
            <PreviewButton mode="adjusted" preview={preview} />
          </div>
          {relativePath ? (
            <span
              className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground"
              title={relativePath}
            >
              {relativePath}
            </span>
          ) : null}
        </div>
        {changedFields > 0 ? (
          <Badge
            variant="outline"
            className="h-4 flex-none px-1.5 text-[10px] font-normal tabular-nums text-muted-foreground"
          >
            {changedFieldsLabel}
          </Badge>
        ) : null}
        <span className={`flex-none text-[10px] tabular-nums ${STATUS_TONE_CLASS[statusTone]}`}>
          {status}
        </span>
        {failureLines.length ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="flex-none text-muted-foreground/70 hover:text-destructive"
            onClick={onToggleFailures}
            aria-label={failureDetailsLabel}
            aria-expanded={failuresExpanded}
            aria-controls={failuresId}
            title={failureLines.join('\n')}
          >
            <WarningCircle aria-hidden="true" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="flex-none text-muted-foreground/60 hover:text-foreground"
          onClick={onOpenFolder}
          aria-label={openFolderLabel}
          title={openFolderLabel}
        >
          <FolderOpen aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="flex-none text-muted-foreground/60 hover:text-destructive"
          onClick={onRemove}
          disabled={removeDisabled}
          aria-label={removeLabel}
          title={removeLabel}
        >
          <Trash aria-hidden="true" />
        </Button>
        {/* 键盘可达的折叠开关；整行点击是附加便捷方式。 */}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="flex-none text-muted-foreground/60 hover:text-foreground"
          onClick={(event) => {
            event.stopPropagation();
            onToggleExpanded();
          }}
          aria-label={expanded ? collapseLabel : expandLabel}
          aria-expanded={expanded}
          aria-controls={paramsId}
          title={expanded ? collapseLabel : expandLabel}
        >
          <CaretRight
            className={`transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
            aria-hidden="true"
          />
        </Button>
        {/* 进度线脱离文档流贴住标题行下沿：播放开始/结束时行高不变，虚拟列表不会整体位移。 */}
        {showProgress ? (
          <div
            className="absolute right-0 -bottom-1 left-[22px] h-0.5 overflow-hidden rounded-full bg-muted"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
              style={{ width: `${Math.min(Math.max(preview.progress, 0), 1) * 100}%` }}
            />
          </div>
        ) : null}
      </div>

      <div
        id={paramsId}
        className={`${expanded ? 'flex' : 'hidden'} min-w-0 flex-wrap items-end gap-2 pl-[22px]`}
      >
        <TrackFieldSelect id={`${fieldId}-format`} label={labels.format} control={fields.format} />
        <TrackFieldSelect
          id={`${fieldId}-bitrate`}
          label={labels.bitrate}
          control={fields.bitrate}
        />
        <TrackFieldSelect
          id={`${fieldId}-sample-rate`}
          label={labels.sampleRate}
          control={fields.sampleRate}
        />
        <TrackFieldSelect
          id={`${fieldId}-channels`}
          label={labels.channels}
          control={fields.channels}
        />
        <AudioVolumeField label={labels.volume} control={volume} />
      </div>

      {failureLines.length ? (
        <ul
          id={failuresId}
          className={`${failuresExpanded ? 'grid' : 'hidden'} m-0 list-none gap-0.5 pl-[22px] text-[10px] text-destructive`}
        >
          {failureLines.map((line, lineIndex) => (
            <li key={`${lineIndex}-${line}`} className="break-all">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
