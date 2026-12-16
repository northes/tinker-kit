import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { Config as Settings } from '../../../bindings/tinkerkit/models';
import {
  WINDOW_OPACITY_MAX,
  WINDOW_OPACITY_MIN,
  applyWindowOpacity,
  clampWindowOpacity,
  hostOS,
  setWindowOpacityPreview,
} from '../../app/window-appearance';
import { THEME_MODE_OPTIONS, type ThemeMode } from '../../theme';
import { Slider } from '../ui/slider';
import { ChoiceGroup, Setting, SettingsGroup, SettingSwitch } from './SettingsControls';
import {
  settingHintClass,
  sliderNumber,
  TAB_WIDTH_PRESETS,
  type TabWidthMode,
  type TabWidthPreset,
} from './constants';

/** macOS 窗口透明度与毛玻璃效果设置。 */
function WindowAppearanceSettings({
  settings,
  setSettings,
}: {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
}) {
  const { t } = useTranslation();
  const [opacityPreview, setOpacityPreview] = useState<number | null>(null);
  const savedOpacityRef = useRef(settings.windowOpacity);
  savedOpacityRef.current = settings.windowOpacity;

  useEffect(() => {
    return () => {
      setOpacityPreview(null);
      setWindowOpacityPreview(null);
      applyWindowOpacity(savedOpacityRef.current);
    };
  }, []);

  const opacity = opacityPreview ?? clampWindowOpacity(settings.windowOpacity);
  const previewOpacity = (value: number | readonly number[]) => {
    const next = sliderNumber(value);
    if (next == null) return;
    setOpacityPreview(next);
    setWindowOpacityPreview(next);
    applyWindowOpacity(settings.windowOpacity);
  };
  const commitOpacity = (value: number | readonly number[]) => {
    const next = sliderNumber(value);
    setOpacityPreview(null);
    setWindowOpacityPreview(null);
    if (next == null) return;
    setSettings((current) => ({ ...current, windowOpacity: clampWindowOpacity(next) }));
  };

  return (
    <>
      <Setting label={t('settings.windowOpacity')}>
        <div className="flex w-52 max-w-full items-center gap-3">
          <Slider
            aria-label={t('settings.windowOpacity')}
            className="w-36"
            min={WINDOW_OPACITY_MIN}
            max={WINDOW_OPACITY_MAX}
            step={1}
            value={[opacity]}
            onValueChange={previewOpacity}
            onValueCommitted={commitOpacity}
          />
          <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
            {t('settings.windowOpacityValue', { value: opacity })}
          </span>
        </div>
      </Setting>
      <Setting label={t('settings.windowBlur')}>
        <SettingSwitch
          selected={settings.windowBlur !== false}
          onChange={(windowBlur) => setSettings((current) => ({ ...current, windowBlur }))}
        />
      </Setting>
    </>
  );
}

/** 外观与标签页设置面板。 */
export function AppearanceSettings({
  settings,
  setSettings,
  setThemeMode: setThemeModeWithTransition,
}: {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  setThemeMode: (update: SetStateAction<Settings>) => void;
}) {
  const { t } = useTranslation();

  const setThemeMode = (value: ThemeMode) =>
    setThemeModeWithTransition((current) => ({ ...current, themeMode: value }));

  const themeModeOptions = THEME_MODE_OPTIONS.map(({ id, labelKey }) => ({
    id,
    label: t(labelKey),
  }));
  const tabWidthMode: TabWidthMode = settings.tabWidthMode === 'auto' ? 'auto' : 'fixed';
  const tabWidthPreset = (TAB_WIDTH_PRESETS as readonly number[]).includes(settings.tabWidth)
    ? (settings.tabWidth as TabWidthPreset)
    : 128;
  const tabWidthOptions = TAB_WIDTH_PRESETS.map((size) => ({
    id: size,
    label: `${size}px`,
  }));

  return (
    <>
      <SettingsGroup divider={false} title={t('settings.appearance')}>
        <div className="flex flex-col gap-3">
          <ChoiceGroup
            label={t('settings.themeMode')}
            value={settings.themeMode as ThemeMode}
            options={themeModeOptions}
            onChange={setThemeMode}
          />
          {hostOS === 'darwin' ? (
            <WindowAppearanceSettings settings={settings} setSettings={setSettings} />
          ) : null}
        </div>
      </SettingsGroup>
      <SettingsGroup title={t('settings.tabs')}>
        <div className="flex flex-col gap-3">
          <ChoiceGroup
            label={t('settings.tabCloseActivation')}
            value={
              settings.tabCloseActivation === 'previous' || settings.tabCloseActivation === 'next'
                ? settings.tabCloseActivation
                : 'recent'
            }
            options={[
              { id: 'previous', label: t('settings.tabCloseActivationPrevious') },
              { id: 'next', label: t('settings.tabCloseActivationNext') },
              { id: 'recent', label: t('settings.tabCloseActivationRecent') },
            ]}
            onChange={(tabCloseActivation) =>
              setSettings((current) => ({ ...current, tabCloseActivation }))
            }
          />
          <ChoiceGroup
            label={t('settings.tabCloseButton')}
            value={
              settings.tabCloseButton === 'hover' || settings.tabCloseButton === 'never'
                ? settings.tabCloseButton
                : 'always'
            }
            options={[
              { id: 'always', label: t('settings.tabCloseButtonAlways') },
              { id: 'hover', label: t('settings.tabCloseButtonHover') },
              { id: 'never', label: t('settings.tabCloseButtonNever') },
            ]}
            onChange={(tabCloseButton) =>
              setSettings((current) => ({ ...current, tabCloseButton }))
            }
          />
          <Setting label={t('settings.showTabIcons')}>
            <SettingSwitch
              selected={settings.showTabIcons === true}
              onChange={(showTabIcons) => setSettings((current) => ({ ...current, showTabIcons }))}
            />
          </Setting>
          <ChoiceGroup
            label={t('settings.tabWidthMode')}
            value={tabWidthMode}
            options={[
              { id: 'fixed', label: t('settings.tabWidthModeFixed') },
              { id: 'auto', label: t('settings.tabWidthModeAuto') },
            ]}
            onChange={(mode) => setSettings((current) => ({ ...current, tabWidthMode: mode }))}
          />
          <div className="flex flex-col gap-0.5">
            <ChoiceGroup
              label={t('settings.tabWidth')}
              value={tabWidthPreset}
              options={tabWidthOptions}
              isDisabled={tabWidthMode === 'auto'}
              onChange={(tabWidth) => setSettings((current) => ({ ...current, tabWidth }))}
            />
            <p className={cn('m-0', settingHintClass)}>{t('settings.tabWidthWithIconsHint')}</p>
          </div>
        </div>
      </SettingsGroup>
    </>
  );
}
