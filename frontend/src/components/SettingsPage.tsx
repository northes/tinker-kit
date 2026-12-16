import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Application } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import type { Config as Settings } from '../../bindings/tinkerkit/models';
import { ConfirmDialog } from './ConfirmDialog';
import { AboutSettings } from './settings/AboutSettings';
import { AppearanceSettings } from './settings/AppearanceSettings';
import { ConnectionsSettings } from './settings/ConnectionsSettings';
import { DataSettings } from './settings/DataSettings';
import { NotificationsSettings } from './settings/NotificationsSettings';
import { PreferencesSettings } from './settings/PreferencesSettings';
import { TrayRecognitionSettings } from './settings/TrayRecognitionSettings';
import {
  SETTINGS_CATEGORIES,
  type BooleanSettingKey,
  type SettingsCategory,
  type ToolDefinition,
} from './settings/constants';
import { ToolLayout, ToolLayoutContent, type ToolId } from './shared';
import { ScrollArea } from './ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { toast } from './ui/toast';

export type { ToolDefinition };

/** 设置页面主容器：负责分类导航、全局退出确认及分发各设置分组面板。 */
export default function SettingsPage({
  settings,
  setSettings,
  setThemeMode: setThemeModeWithTransition,
  tools,
  toolTabCounts,
  onCloseToolTabs,
  commandRequest,
  onCommandRequestHandled,
  flushSettingsSave,
  onConfigReplaced,
}: {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  setThemeMode: (update: SetStateAction<Settings>) => void;
  tools: ToolDefinition[];
  toolTabCounts: Record<string, number>;
  onCloseToolTabs: (id: ToolId) => void;
  commandRequest: { id: number; action: 'quit' } | null;
  onCommandRequestHandled: (id: number) => void;
  flushSettingsSave: () => Promise<void>;
  onConfigReplaced: (config: Settings) => void;
}) {
  const { t } = useTranslation();
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [quitting, setQuitting] = useState(false);
  const handledCommandRef = useRef<number | null>(null);
  const [category, setCategory] = useState<SettingsCategory>('preferences');

  useEffect(() => {
    if (!commandRequest || handledCommandRef.current === commandRequest.id) return;
    handledCommandRef.current = commandRequest.id;
    setConfirmQuit(true);
    onCommandRequestHandled(commandRequest.id);
  }, [commandRequest, onCommandRequestHandled]);

  const updateBoolean = (key: BooleanSettingKey, value: boolean) =>
    setSettings((current) => ({ ...current, [key]: value }));

  const quitApp = async () => {
    setQuitting(true);
    try {
      await flushSettingsSave();
    } catch {
      setQuitting(false);
      setConfirmQuit(false);
      return;
    }
    try {
      await Application.Quit();
    } catch {
      toast.add({
        title: t('settings.quitFailed'),
        description: t('settings.quitFailedDesc'),
        type: 'error',
      });
      setQuitting(false);
    }
  };

  const categoryOptions = SETTINGS_CATEGORIES.map((id) => ({
    id,
    label: t(`settings.categories.${id}.title`),
  }));

  const renderCategoryPanel = (activeCategory: SettingsCategory) => {
    const categoryContent = (() => {
      switch (activeCategory) {
        case 'preferences':
          return (
            <PreferencesSettings
              settings={settings}
              setSettings={setSettings}
              tools={tools}
              toolTabCounts={toolTabCounts}
              onCloseToolTabs={onCloseToolTabs}
            />
          );
        case 'appearance':
          return (
            <AppearanceSettings
              settings={settings}
              setSettings={setSettings}
              setThemeMode={setThemeModeWithTransition}
            />
          );
        case 'trayRecognition':
          return (
            <TrayRecognitionSettings
              settings={settings}
              setSettings={setSettings}
              tools={tools}
              onUpdateBoolean={updateBoolean}
            />
          );
        case 'notifications':
          return <NotificationsSettings settings={settings} setSettings={setSettings} />;
        case 'connections':
          return <ConnectionsSettings />;
        case 'data':
          return <DataSettings onConfigReplaced={onConfigReplaced} />;
        case 'about':
          return (
            <AboutSettings
              settings={settings}
              onUpdateBoolean={updateBoolean}
              onRequestQuit={() => setConfirmQuit(true)}
            />
          );
      }
    })();

    return (
      <TabsContent value={activeCategory} className="h-full min-h-0 min-w-0">
        <ScrollArea
          className="h-full min-h-0 min-w-0 [padding-inline-end:var(--overlay-scrollbar-size)]"
          options={{ overflow: { x: 'hidden' } }}
        >
          <div className="min-w-0 max-w-[820px] px-1 pb-4">{categoryContent}</div>
        </ScrollArea>
      </TabsContent>
    );
  };

  return (
    <div className="h-full min-h-0">
      <ToolLayout>
        <ToolLayoutContent className="px-0">
          <Tabs
            orientation="vertical"
            value={category}
            onValueChange={(value) => setCategory(value as SettingsCategory)}
            className="grid h-full min-h-0 min-w-0 grid-cols-[180px_minmax(0,1fr)] gap-6 max-[700px]:block"
          >
            <TabsList className="hidden w-full min-[701px]:flex">
              {categoryOptions.map((option) => (
                <TabsTrigger
                  key={option.id}
                  value={option.id}
                  className="h-8 justify-start px-2.5 text-xs"
                >
                  {option.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="flex h-full min-h-0 min-w-0 flex-col">
              <div className="mb-3 min-[701px]:hidden">
                <Select
                  value={category}
                  onValueChange={(value) => value && setCategory(value as SettingsCategory)}
                  items={categoryOptions.map(({ id, label }) => ({ value: id, label }))}
                >
                  <SelectTrigger
                    id="settings-category"
                    className="w-full"
                    aria-label={t('settings.categorySelector')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {categoryOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <div className="min-h-0 min-w-0 flex-1">{renderCategoryPanel(category)}</div>
            </div>
          </Tabs>
        </ToolLayoutContent>
      </ToolLayout>
      <ConfirmDialog
        open={confirmQuit}
        onOpenChange={(open) => {
          if (!open) setConfirmQuit(false);
        }}
        title={t('quitDialog.title')}
        description={t('quitDialog.body')}
        confirmLabel={t('quitDialog.confirm')}
        cancelLabel={t('quitDialog.cancel')}
        busy={quitting}
        onConfirm={() => void quitApp()}
      />
    </div>
  );
}
