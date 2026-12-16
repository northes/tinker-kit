import type { Dispatch, SetStateAction } from 'react';
import { lazy, memo, useCallback } from 'react';
import type { Config as Settings } from '../../bindings/tinkerkit/models';
import type { PendingAction, ToolId } from '../components/shared';
import type { DiffCompareSide, DiffCompareSourceReporter } from '../lib/diff-compare-source';
import type { resolveTheme } from '../theme';
import { BlankTabPicker } from './BlankTabPicker';
import { tools, type Romanize } from './definitions';
import type { WorkspaceTab } from './workspace-tabs';

const JsonTool = lazy(() => import('../components/JsonTool'));
const TimeTool = lazy(() => import('../components/TimeTool'));
const DateCalculatorTool = lazy(() => import('../components/DateCalculatorTool'));
const RealTimeTool = lazy(() => import('../components/RealTimeTool'));
const TextTool = lazy(() => import('../components/TextTool'));
const TextGeneratorTool = lazy(() => import('../components/TextGeneratorTool'));
const Base64Tool = lazy(() => import('../components/Base64Tool'));
const DiffTool = lazy(() => import('../components/DiffTool'));
const JwtTool = lazy(() => import('../components/JwtTool'));
const UrlTool = lazy(() => import('../components/UrlTool'));
const QrCodeTool = lazy(() => import('../components/QrCodeTool'));
const ImageTool = lazy(() => import('../components/ImageTool'));
const AudioConvertTool = lazy(() => import('../components/AudioConvertTool'));
const ImageManagerTool = lazy(() => import('../components/ImageManagerTool'));
const ServiceManagerTool = lazy(() => import('../components/ServiceManagerTool'));
const SshFilesTool = lazy(() => import('../components/SshFilesTool'));
const PortTool = lazy(() => import('../components/PortTool'));
const PortForwardTool = lazy(() => import('../components/PortForwardTool'));
const NetworkTestTool = lazy(() => import('../components/NetworkTestTool'));
const SettingsPage = lazy(() => import('../components/SettingsPage'));

const noopDiffCompareSourceReporter: DiffCompareSourceReporter = () => {};

export type WorkspaceTabBodyProps = {
  tab: WorkspaceTab;
  active: boolean;
  pending: PendingAction | null;
  theme: ReturnType<typeof resolveTheme>;
  enabledTools: typeof tools;
  romanize: Romanize;
  diffCandidates: { id: string; label: string }[];
  sshLocate: { id: number; sourceID: string; path: string } | null;
  compareSourceReporter?: DiffCompareSourceReporter;
  // 各工具所需的精细配置切片，避免无关设置变化触发所有后台标签重渲染。
  jsonAutoFormatOnFill: boolean;
  timeResultOrder: string[];
  timeHiddenResults: string[];
  timeWeekStart: 'monday' | 'sunday';
  ntpServers: string[];
  textAlwaysShowSearch: boolean;
  textGeneratorSources: NonNullable<Settings['textGeneratorSources']>;
  serviceLogHighlightLevels: boolean;
  serviceLogCollapseLines: number;
  taskNotificationMode: Settings['taskNotificationMode'];
  // 仅 ImageManagerTool / SettingsPage 需要完整 settings 对象。
  fullSettings?: Settings;
  toolTabCounts?: Record<string, number>;
  settingsCommandRequest?: { id: number; action: 'quit' } | null;
  onSelectTool: (toolId: ToolId) => WorkspaceTab;
  onOpenSettings: () => void;
  onClearPending: () => void;
  onCompareContent: (sourceId: string, side: DiffCompareSide, diffTabId: string) => boolean;
  onJsonAutoFormatChange: (value: boolean) => void;
  onTimeSaveResults: (order: string[], hidden: string[]) => void;
  onTimeWeekStartChange: (weekStart: 'monday' | 'sunday') => void;
  onNtpServersChange: (servers: string[]) => void;
  onTextAlwaysShowSearchChange: (value: boolean) => void;
  onTextGeneratorSourcesChange: (sources: NonNullable<Settings['textGeneratorSources']>) => void;
  onImageManagerSettingsChange: (
    patch: Pick<Settings, 'dockerCLIPath' | 'imageSources'>,
  ) => Promise<void>;
  onServiceLogHighlightChange: (value: boolean) => void;
  onServiceLogCollapseLinesChange: (value: number) => void;
  onSettingsChange: Dispatch<SetStateAction<Settings>>;
  onThemeModeChange: Dispatch<SetStateAction<Settings>>;
  onConfigReplaced: (config: Settings) => void;
  onCloseToolTabs: (toolId: string) => void;
  onSettingsCommandRequestHandled: (id: number) => void;
  flushSettingsSave: (target?: Settings) => Promise<void>;
};

export const WorkspaceTabBody = memo(function WorkspaceTabBody({
  tab,
  active,
  pending,
  theme,
  enabledTools,
  romanize,
  diffCandidates,
  sshLocate,
  compareSourceReporter,
  jsonAutoFormatOnFill,
  timeResultOrder,
  timeHiddenResults,
  timeWeekStart,
  ntpServers,
  textAlwaysShowSearch,
  textGeneratorSources,
  serviceLogHighlightLevels,
  serviceLogCollapseLines,
  taskNotificationMode,
  fullSettings,
  toolTabCounts,
  settingsCommandRequest,
  onSelectTool,
  onOpenSettings,
  onClearPending,
  onCompareContent,
  onJsonAutoFormatChange,
  onTimeSaveResults,
  onTimeWeekStartChange,
  onNtpServersChange,
  onTextAlwaysShowSearchChange,
  onTextGeneratorSourcesChange,
  onImageManagerSettingsChange,
  onServiceLogHighlightChange,
  onServiceLogCollapseLinesChange,
  onSettingsChange,
  onThemeModeChange,
  onConfigReplaced,
  onCloseToolTabs,
  onSettingsCommandRequestHandled,
  flushSettingsSave,
}: WorkspaceTabBodyProps) {
  const onPickCompareSource = useCallback(
    (id: string, side: DiffCompareSide) => onCompareContent(id, side, tab.id),
    [onCompareContent, tab.id],
  );
  if (tab.kind === 'blank') {
    return (
      <BlankTabPicker
        active={active}
        tools={enabledTools}
        romanize={romanize}
        onSelectTool={onSelectTool}
        onOpenSettings={onOpenSettings}
      />
    );
  }
  const toolId = tab.kind === 'settings' ? 'settings' : tab.toolId;
  switch (toolId) {
    case 'json':
      return (
        <JsonTool
          active={active}
          theme={theme}
          autoFormatOnFill={jsonAutoFormatOnFill}
          onAutoFormatOnFillChange={onJsonAutoFormatChange}
          onCompareSourceChange={compareSourceReporter ?? noopDiffCompareSourceReporter}
          pending={pending}
          clearPending={onClearPending}
        />
      );
    case 'time-convert':
      return (
        <TimeTool
          active={active}
          resultOrder={timeResultOrder}
          hiddenResults={timeHiddenResults}
          weekStart={timeWeekStart}
          onSaveResults={onTimeSaveResults}
          onWeekStartChange={onTimeWeekStartChange}
          pending={pending}
          clearPending={onClearPending}
        />
      );
    case 'date-calculator':
      return <DateCalculatorTool active={active} />;
    case 'real-time':
      return (
        <RealTimeTool
          active={active}
          ntpServers={ntpServers}
          onNtpServersChange={onNtpServersChange}
        />
      );
    case 'text':
      return (
        <TextTool
          active={active}
          theme={theme}
          alwaysShowSearch={textAlwaysShowSearch}
          onAlwaysShowSearchChange={onTextAlwaysShowSearchChange}
          onCompareSourceChange={compareSourceReporter ?? noopDiffCompareSourceReporter}
          pending={pending}
          clearPending={onClearPending}
        />
      );
    case 'text-generator':
      return (
        <TextGeneratorTool
          active={active}
          sources={textGeneratorSources}
          onSourcesChange={onTextGeneratorSourcesChange}
          pending={pending}
          clearPending={onClearPending}
        />
      );
    case 'base64':
      return (
        <Base64Tool
          active={active}
          theme={theme}
          pending={pending}
          clearPending={onClearPending}
        />
      );
    case 'diff':
      return (
        <DiffTool
          active={active}
          theme={theme}
          pending={pending}
          clearPending={onClearPending}
          compareCandidates={diffCandidates}
          onPickCompareSource={onPickCompareSource}
        />
      );
    case 'jwt':
      return <JwtTool active={active} pending={pending} clearPending={onClearPending} />;
    case 'url':
      return (
        <UrlTool active={active} theme={theme} pending={pending} clearPending={onClearPending} />
      );
    case 'qrcode':
      return <QrCodeTool active={active} pending={pending} clearPending={onClearPending} />;
    case 'image':
      return <ImageTool active={active} pending={pending} clearPending={onClearPending} />;
    case 'audio-convert':
      return <AudioConvertTool active={active} />;
    case 'image-manager':
      return fullSettings ? (
        <ImageManagerTool
          active={active}
          settings={fullSettings}
          onSettingsChange={onImageManagerSettingsChange}
          pending={pending}
          clearPending={onClearPending}
        />
      ) : null;
    case 'service-manager':
      return (
        <ServiceManagerTool
          active={active}
          highlightLevels={serviceLogHighlightLevels}
          setHighlightLevels={onServiceLogHighlightChange}
          collapseLines={serviceLogCollapseLines}
          setCollapseLines={onServiceLogCollapseLinesChange}
          taskNotificationMode={taskNotificationMode}
        />
      );
    case 'ports':
      return <PortTool active={active} />;
    case 'port-forwards':
      return <PortForwardTool active={active} />;
    case 'network-test':
      return <NetworkTestTool active={active} taskNotificationMode={taskNotificationMode} />;
    case 'ssh-files':
      return (
        <SshFilesTool
          active={active}
          locate={sshLocate}
          onCompareSourceChange={compareSourceReporter ?? noopDiffCompareSourceReporter}
        />
      );
    case 'settings':
      return fullSettings ? (
        <SettingsPage
          settings={fullSettings}
          setSettings={onSettingsChange}
          setThemeMode={onThemeModeChange}
          onConfigReplaced={onConfigReplaced}
          tools={tools}
          toolTabCounts={toolTabCounts ?? {}}
          onCloseToolTabs={onCloseToolTabs}
          commandRequest={settingsCommandRequest ?? null}
          onCommandRequestHandled={onSettingsCommandRequestHandled}
          flushSettingsSave={flushSettingsSave}
        />
      ) : null;
    default:
      return null;
  }
});
