import type { Icon, ToolId } from '../shared';

// 与 Go 配置规范化和前端初始设置保持同步。
export const TRAY_MATCHABLE_TOOLS: readonly ToolId[] = [
  'json',
  'time-convert',
  'text',
  'base64',
  'diff',
  'jwt',
  'url',
];

export const DIFF_CLIPBOARD_TARGET_MODES = ['off', 'alternate', 'before', 'after'] as const;
export type DiffClipboardTargetMode = (typeof DIFF_CLIPBOARD_TARGET_MODES)[number];

export const TAB_WIDTH_PRESETS = [112, 128, 148, 168, 196] as const;
export type TabWidthPreset = (typeof TAB_WIDTH_PRESETS)[number];

export const TAB_WIDTH_MODES = ['fixed', 'auto'] as const;
export type TabWidthMode = (typeof TAB_WIDTH_MODES)[number];

export const settingRowClass = 'flex min-h-8 items-center justify-between gap-5';
export const settingLabelClass = 'text-xs leading-[1.4] font-medium text-foreground';
export const settingHintClass = 'text-[10px] leading-[1.4] text-muted-foreground';

export type ToolDefinition = {
  id: ToolId;
  nameKey: string;
  descriptionKey: string;
  icon: Icon;
  keywords: string;
};

export type BooleanSettingKey = 'trayMatchEnabled' | 'autoCheckUpdates';
export type ChoiceOption<T extends string | number> = { id: T; label: string };

export type SettingsCategory =
  | 'preferences'
  | 'appearance'
  | 'trayRecognition'
  | 'notifications'
  | 'connections'
  | 'data'
  | 'about';

export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  'preferences',
  'appearance',
  'trayRecognition',
  'notifications',
  'connections',
  'data',
  'about',
];

/** 将配置中的托盘可匹配工具列表转换为 ToolId 集合。 */
export function trayMatchToolSet(toolIds: string[] | null | undefined) {
  return new Set((toolIds ?? TRAY_MATCHABLE_TOOLS) as ToolId[]);
}

/** 从 Slider 回调参数中提取单个数值。 */
export function sliderNumber(value: number | readonly number[]): number | null {
  const next = Array.isArray(value) ? value[0] : value;
  return typeof next === 'number' ? next : null;
}
