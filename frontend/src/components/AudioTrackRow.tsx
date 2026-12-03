import { FolderOpen, MusicNotes, Trash, WarningCircle } from '@phosphor-icons/react';
import { useId } from 'react';

import { Button } from './ui/button';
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

export type TrackFieldControl = {
  value: string;
  display: string;
  inherited: boolean;
  disabled: boolean;
  items: TrackFieldOption[];
  ariaLabel: string;
  onChange: (value: string) => void;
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
  };
  fields: {
    format: TrackFieldControl;
    bitrate: TrackFieldControl;
    sampleRate: TrackFieldControl;
    channels: TrackFieldControl;
  };
};

const STATUS_TONE_CLASS: Record<AudioTrackRowProps['statusTone'], string> = {
  idle: 'text-muted-foreground',
  progress: 'text-muted-foreground',
  succeeded: 'text-emerald-600 dark:text-emerald-400',
  failed: 'text-destructive',
};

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
          {/* 继承状态下仍显示生效值，只用弱化颜色与覆盖值区分。 */}
          <SelectValue className={control.inherited ? 'text-muted-foreground' : undefined}>
            {control.display}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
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
}: AudioTrackRowProps) {
  const fieldId = useId();

  return (
    <li
      ref={measureRef}
      data-index={index}
      className={`absolute inset-x-0 top-0 flex min-w-0 flex-col gap-1.5 rounded-md px-3 py-2 transition-colors hover:bg-muted/50 ${
        index % 2 === 1 ? 'bg-muted/30' : ''
      }`}
      style={{ transform: `translateY(${start}px)` }}
      data-audio-path={path}
    >
      <div className="flex min-w-0 items-center gap-2">
        <MusicNotes className="size-3.5 flex-none text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="min-w-0 truncate text-[11px] font-medium text-foreground" title={path}>
            {name}
          </span>
          {relativePath ? (
            <span
              className="min-w-0 truncate text-[10px] text-muted-foreground"
              title={relativePath}
            >
              {relativePath}
            </span>
          ) : null}
        </div>
        <span
          className={`flex-none text-[10px] tabular-nums ${STATUS_TONE_CLASS[statusTone]}`}
          title={status}
        >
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
      </div>

      <div className="flex min-w-0 flex-wrap items-end gap-2 pl-[22px]">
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
      </div>

      {failureLines.length && failuresExpanded ? (
        <ul className="m-0 grid list-none gap-0.5 pl-[22px] text-[10px] text-destructive">
          {failureLines.map((line, index) => (
            <li key={`${index}-${line}`} className="break-all">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
