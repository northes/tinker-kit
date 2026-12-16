import {
  cloneElement,
  isValidElement,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import {
  settingHintClass,
  settingLabelClass,
  settingRowClass,
  type ChoiceOption,
} from './constants';

/** 设置项开关控件。 */
export function SettingSwitch({
  selected,
  onChange,
  isDisabled = false,
  ariaLabel,
  id,
  describedBy,
}: {
  selected: boolean;
  onChange: (v: boolean) => void;
  isDisabled?: boolean;
  ariaLabel?: string;
  id?: string;
  describedBy?: string;
}) {
  return (
    <Switch
      id={id}
      checked={selected}
      onCheckedChange={onChange}
      disabled={isDisabled}
      aria-label={ariaLabel}
      size="sm"
      aria-describedby={describedBy}
    />
  );
}

/** 设置分组容器，左侧展示分组标题，右侧展示设置项列表。 */
export function SettingsGroup({
  title,
  children,
  divider = true,
}: {
  title: string;
  children: ReactNode;
  divider?: boolean;
}) {
  return (
    <section
      className={cn(
        'grid grid-cols-[10rem_minmax(0,1fr)] gap-5 py-3.5 max-[700px]:grid-cols-1 max-[700px]:gap-2',
        divider && 'border-t border-border',
      )}
    >
      <div>
        <h2 className="m-0 text-xs leading-[1.25] font-semibold tracking-[.01em] text-foreground">
          {title}
        </h2>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** 单条设置行，自动处理开关标签关联与无障碍属性。 */
export function Setting({
  label,
  description,
  children,
}: {
  label?: string;
  description?: string;
  children: ReactNode;
}) {
  const controlId = useId();
  const isSwitch = isValidElement(children) && children.type === SettingSwitch;
  const switchProps = isSwitch
    ? (children.props as { isDisabled?: boolean; describedBy?: string })
    : undefined;
  const switchDisabled = Boolean(switchProps?.isDisabled);
  const copy = label ? (
    <span className="flex min-w-0 flex-col gap-0.5">
      <strong className={settingLabelClass}>{label}</strong>
      {description ? <small className={settingHintClass}>{description}</small> : null}
    </span>
  ) : null;
  if (isSwitch) {
    const control = cloneElement(children as ReactElement<{ id?: string; describedBy?: string }>, {
      id: controlId,
      describedBy: switchProps?.describedBy,
    });
    if (label) {
      return (
        <div className={settingRowClass}>
          <label
            htmlFor={controlId}
            className={cn('min-w-0', switchDisabled ? 'cursor-not-allowed' : 'cursor-pointer')}
          >
            {copy}
          </label>
          {control}
        </div>
      );
    }
    if (description) {
      return (
        <div className={settingRowClass}>
          <span className="min-w-0 flex-1 text-xs leading-[1.4] text-muted-foreground">
            {description}
          </span>
          {control}
        </div>
      );
    }
    return <div className={cn(settingRowClass, 'justify-end')}>{control}</div>;
  }
  return (
    <div className={cn(settingRowClass, !copy && 'justify-end')}>
      {copy}
      {children}
    </div>
  );
}

/** 分段单选按钮组，支持键盘方向键切换。 */
export function ChoiceGroup<T extends string | number>({
  label,
  value,
  options,
  onChange,
  hideLabel = false,
  fill = false,
  isDisabled = false,
}: {
  label: string;
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
  hideLabel?: boolean;
  fill?: boolean;
  isDisabled?: boolean;
}) {
  const labelId = useId();
  const radiosRef = useRef<Array<HTMLElement | null>>([]);
  const selectedIndex = options.findIndex((option) => option.id === value);
  const focusIndex = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.id);
    radiosRef.current[index]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    const last = options.length - 1;
    if (last < 0) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusIndex(index === last ? 0 : index + 1);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusIndex(index === 0 ? last : index - 1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusIndex(last);
    }
  };
  const alignControlEnd = hideLabel && !fill;
  return (
    <div
      className={cn(
        settingRowClass,
        alignControlEnd && 'w-full justify-end',
        fill && 'w-full flex-col items-stretch gap-2',
        'max-[700px]:flex-col max-[700px]:items-start max-[700px]:gap-2',
        alignControlEnd && 'max-[700px]:justify-start',
      )}
    >
      {!hideLabel ? (
        <strong id={labelId} className={cn(settingLabelClass, 'shrink-0')}>
          {label}
        </strong>
      ) : null}
      <div
        role="radiogroup"
        aria-labelledby={hideLabel ? undefined : labelId}
        aria-label={hideLabel ? label : undefined}
        className={cn(
          'flex min-w-0 flex-wrap items-center gap-0.5 rounded-lg bg-muted/60 p-0.5',
          fill ? 'w-full' : 'flex-none',
        )}
      >
        {options.map((option, index) => {
          const checked = option.id === value;
          return (
            <Button
              key={String(option.id)}
              type="button"
              role="radio"
              variant="ghost"
              size="xs"
              aria-checked={checked}
              tabIndex={checked || (selectedIndex < 0 && index === 0) ? 0 : -1}
              className={cn(
                'min-w-[3.5rem] flex-none text-xs',
                fill && 'flex-1',
                checked
                  ? 'bg-background text-foreground hover:bg-background hover:text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              disabled={isDisabled}
              onClick={() => onChange(option.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              ref={(node) => {
                radiosRef.current[index] = node;
              }}
            >
              {option.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
