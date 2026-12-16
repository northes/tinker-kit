import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { useRender } from "@base-ui/react/use-render";
import type * as React from "react";

import type { Popover } from "@/components/ui/popover";

export const ROOT_NAME = "ColorPicker";
export const ROOT_IMPL_NAME = "ColorPickerImpl";
export const TRIGGER_NAME = "ColorPickerTrigger";
export const CONTENT_NAME = "ColorPickerContent";
export const AREA_NAME = "ColorPickerArea";
export const HUE_SLIDER_NAME = "ColorPickerHueSlider";
export const ALPHA_SLIDER_NAME = "ColorPickerAlphaSlider";
export const SWATCH_NAME = "ColorPickerSwatch";
export const EYE_DROPPER_NAME = "ColorPickerEyeDropper";
export const FORMAT_SELECT_NAME = "ColorPickerFormatSelect";
export const INPUT_NAME = "ColorPickerInput";

export const colorFormats = ["hex", "rgb", "hsl", "hsb"] as const;

export const COLOR_FORMAT_ITEMS = colorFormats.map((fmt) => ({
  value: fmt,
  label: fmt.toUpperCase(),
}));

export interface DivProps
  extends React.ComponentProps<"div">, useRender.ComponentProps<"div"> {}

export type RootElement = HTMLDivElement;
export type AreaElement = HTMLDivElement;
export type InputElement = HTMLInputElement;

export type PopoverChangeEventDetails = PopoverPrimitive.Root.ChangeEventDetails;

export type ColorFormat = (typeof colorFormats)[number];

/**
 * @see https://gist.github.com/bkrmendy/f4582173f50fab209ddfef1377ab31e3
 */
export interface EyeDropper {
  open: (options?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }>;
}

declare global {
  interface Window {
    EyeDropper?: {
      new (): EyeDropper;
    };
  }
}

export interface ColorValue {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface HSVColorValue {
  h: number;
  s: number;
  v: number;
  a: number;
}

export type Direction = "ltr" | "rtl";

export interface StoreState {
  color: ColorValue;
  hsv: HSVColorValue;
  open: boolean;
  format: ColorFormat;
}

export interface Store {
  subscribe: (cb: () => void) => () => void;
  getState: () => StoreState;
  setColor: (value: ColorValue) => void;
  setHsv: (value: HSVColorValue) => void;
  setOpen: (value: boolean, eventDetails?: PopoverChangeEventDetails) => void;
  setFormat: (value: ColorFormat) => void;
  notify: () => void;
}

export interface ColorPickerContextValue {
  dir: Direction;
  disabled?: boolean;
  inline?: boolean;
  readOnly?: boolean;
  required?: boolean;
}

export interface ColorPickerProps
  extends
    Omit<DivProps, "onValueChange">,
    Pick<
      React.ComponentProps<typeof Popover>,
      "defaultOpen" | "open" | "modal"
    > {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  onOpenChange?: (
    open: boolean,
    eventDetails?: PopoverChangeEventDetails,
  ) => void;
  dir?: Direction;
  format?: ColorFormat;
  defaultFormat?: ColorFormat;
  onFormatChange?: (format: ColorFormat) => void;
  name?: string;
  disabled?: boolean;
  inline?: boolean;
  readOnly?: boolean;
  required?: boolean;
}
