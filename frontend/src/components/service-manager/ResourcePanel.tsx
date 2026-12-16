import {
  Asterisk,
  Copy,
  DownloadSimple,
  Eraser,
  GearSix,
  TextAa,
  TextB,
  WarningCircle,
} from '@phosphor-icons/react';
import { useId, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Clipboard } from '@wailsio/runtime';
import { useTranslation } from 'react-i18next';
import type {
  DockerContainerDetail,
  LogMonitor,
  PM2ProcessDetail,
  ServiceTarget,
  SystemdUnitDetail,
} from '../../../bindings/tinkerkit/models';
import type {
  DockerContainer,
  ServiceLogLine,
} from '../../../bindings/tinkerkit/internal/servicemanager/models';
import { ansiPlainText } from '../../lib/ansi';
import { formatBackendError } from '../../lib/backend-error';
import { SaveText } from '../../../bindings/tinkerkit/fileservice';
import { ConfirmDialog } from '../ConfirmDialog';
import { ServicePickedPerformance } from '../ServicePickedPerformance';
import { ServiceResourcePerformance } from '../ServiceResourcePerformance';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '../ui/combobox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Label } from '../ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { toast } from '../ui/toast';
import { LogList } from './LogList';
import { LogFilterHelp } from './LogFilterHelp';
import { LogFilterHistoryMenu } from './LogFilterHistory';
import {
  COLLAPSE_LINES_MAX,
  COLLAPSE_LINES_MIN,
  COLLAPSE_LINE_PRESETS,
  logTime,
  targetLabel,
  VISIBLE_LOG_LIMIT,
  type Selection,
} from './model';
import { ResourceInfoTab, ScopeInfoTab } from './ResourceInfo';

export function RuntimeError({ name, error }: { name: string; error?: string }) {
  return (
    <div className="border-b px-3 py-3 text-xs text-muted-foreground">
      <WarningCircle className="mr-1 inline size-3.5" />
      {name}: {error ? formatBackendError(error) : '—'}
    </div>
  );
}

// 折叠行数既可从预设中选择，也可直接输入任意行数；输入合法值时立即写入配置。
function CollapseLinesCombobox({
  inputId,
  label,
  value,
  onValueChange,
}: {
  inputId: string;
  label: string;
  value: number;
  onValueChange: (value: number) => void;
}) {
  const { t } = useTranslation();
  const [inputValue, setInputValue] = useState(() => String(value));
  // 把输入中的合法行数并入候选，否则输入的数字在列表里无匹配项，无法回填到已选值。
  const options = useMemo(() => {
    const values = [...COLLAPSE_LINE_PRESETS];
    const typed = Number(inputValue.trim());
    if (Number.isInteger(typed) && typed >= COLLAPSE_LINES_MIN && typed <= COLLAPSE_LINES_MAX)
      values.push(typed);
    return [...new Set(values)].sort((left, right) => left - right);
  }, [inputValue]);
  return (
    <Combobox
      items={options}
      value={value}
      onValueChange={(next) => {
        if (typeof next === 'number') onValueChange(next);
      }}
      inputValue={inputValue}
      onInputValueChange={(next) => {
        setInputValue(next);
        const typed = Number(next.trim());
        if (Number.isInteger(typed) && typed >= COLLAPSE_LINES_MIN && typed <= COLLAPSE_LINES_MAX)
          onValueChange(typed);
      }}
      itemToStringLabel={(item) => String(item)}
      filter={(item, query) => String(item).includes(query.trim())}
    >
      <ComboboxInput
        id={inputId}
        className="w-20"
        inputMode="numeric"
        aria-label={label}
        triggerLabel={label}
        onBlur={() => setInputValue(String(value))}
      />
      <ComboboxContent>
        <ComboboxList>
          {(item: number) => (
            <ComboboxItem key={item} value={item}>
              {item}
            </ComboboxItem>
          )}
        </ComboboxList>
        <ComboboxEmpty>{t('serviceManagerTool.collapseLinesNoMatch')}</ComboboxEmpty>
      </ComboboxContent>
    </Combobox>
  );
}

export function ResourcePanel({
  selection,
  targetID,
  metricsActive,
  groupContainers,
  refreshToken,
  tab,
  onTabChange,
  monitorIDs,
  lines,
  truncated,
  logDraft,
  setLogDraft,
  applyFilter,
  filterHistory,
  deleteFilterHistory,
  clearFilterHistory,
  highlightPattern,
  highlightPatterns,
  regex,
  setRegex,
  wholeWord,
  setWholeWord,
  highlightLevels,
  setHighlightLevels,
  collapseLines,
  setCollapseLines,
  caseSensitive,
  setCaseSensitive,
  onClear,
  monitors,
  targets,
  onSelectResource,
  t,
}: {
  selection: Selection;
  targetID: string;
  metricsActive: boolean;
  groupContainers: DockerContainer[];
  refreshToken: number;
  tab: string;
  onTabChange: (value: string) => void;
  monitorIDs: string[];
  lines: ServiceLogLine[];
  truncated: boolean;
  logDraft: string;
  setLogDraft: (value: string) => void;
  applyFilter: (value?: string) => void;
  filterHistory: string[];
  deleteFilterHistory: (value: string) => void;
  clearFilterHistory: () => void;
  highlightPattern: string;
  highlightPatterns: Record<string, string | undefined>;
  regex: boolean;
  setRegex: (value: boolean) => void;
  wholeWord: boolean;
  setWholeWord: (value: boolean) => void;
  highlightLevels: boolean;
  setHighlightLevels: (value: boolean) => void;
  collapseLines: number;
  setCollapseLines: (value: number) => void;
  caseSensitive: boolean;
  setCaseSensitive: (value: boolean) => void;
  onClear: () => void;
  monitors: LogMonitor[];
  targets: ServiceTarget[];
  onSelectResource: (monitor: LogMonitor) => void;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  const resource = selection.resource;
  const scope = selection.kind === 'picked' || selection.kind === 'host';
  const sourceLabels = useMemo(() => {
    if (!scope) return undefined;
    const targetNames = new Map(targets.map((item) => [item.id, targetLabel(item, t)]));
    return new Map(
      monitors.map((item) => [
        item.id,
        [
          selection.kind === 'picked'
            ? (targetNames.get(item.targetID) ?? t('serviceManagerTool.targetUnavailable'))
            : '',
          item.resource.group,
          item.resource.name || item.resource.id,
        ]
          .filter(Boolean)
          .join(' / '),
      ]),
    );
  }, [scope, monitors, targets, selection.kind, t]);
  const completionNames = useMemo(
    () => [
      ...new Set(
        monitors
          .filter((monitor) => monitorIDs.includes(monitor.id))
          .map((monitor) => monitor.resource.name)
          .filter((name): name is string => Boolean(name)),
      ),
    ],
    [monitors, monitorIDs],
  );
  const visibleLines = useMemo(
    () => lines.filter((line) => monitorIDs.includes(line.monitorID)),
    [lines, monitorIDs],
  );
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const collapseLinesInputId = useId();
  const [exportingLogs, setExportingLogs] = useState(false);
  const logText = useMemo(
    () =>
      visibleLines.length === 0
        ? ''
        : `${visibleLines
            .map((line) => {
              const source = sourceLabels?.get(line.monitorID) ?? line.name;
              return `${logTime(line)}\t${source}\t${ansiPlainText(line.text)}`;
            })
            .join('\n')}\n`,
    [sourceLabels, visibleLines],
  );
  const canExportLogs = visibleLines.length > 0;
  const exportLogFilename = () => {
    const target = targets.find((item) => item.id === targetID);
    const targetName =
      selection.kind === 'picked'
        ? t('serviceManagerTool.picked')
        : target
          ? targetLabel(target, t)
          : t('serviceManagerTool.targetUnavailable');
    const resourceName =
      selection.kind === 'picked' || selection.kind === 'host'
        ? t('serviceManagerTool.detailTabs.logs')
        : resource.name || resource.id || t('serviceManagerTool.detailTabs.logs');
    const sanitize = (value: string) =>
      value
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || t('serviceManagerTool.detailTabs.logs');
    return `${sanitize(targetName)}-${sanitize(resourceName)}-${format(new Date(), 'yyyyMMdd-HHmmss')}.log`;
  };
  const copyLogs = async () => {
    if (!canExportLogs) return;
    try {
      await Clipboard.SetText(logText);
      toast.add({
        title: t('serviceManagerTool.logsCopied', { total: visibleLines.length }),
        type: 'success',
      });
    } catch (error) {
      toast.add({
        title: t('serviceManagerTool.logsCopyFailed'),
        description: formatBackendError(error),
        type: 'error',
      });
    }
  };
  const exportLogs = async () => {
    if (!canExportLogs || exportingLogs) return;
    setExportingLogs(true);
    try {
      const path = await SaveText(logText, exportLogFilename());
      if (!path) return;
      toast.add({
        title: t('serviceManagerTool.logsExported', {
          name: path.split(/[\\/]/).pop() ?? path,
        }),
        type: 'success',
      });
    } catch (error) {
      toast.add({
        title: t('serviceManagerTool.logsExportFailed'),
        description: formatBackendError(error),
        type: 'error',
      });
    } finally {
      setExportingLogs(false);
    }
  };
  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(value) => onTabChange(value)}
        className="h-full min-h-0 gap-0"
      >
        <div className="flex items-center border-b px-4 py-2">
          <TabsList>
            <TabsTrigger value="info">{t('serviceManagerTool.detailTabs.info')}</TabsTrigger>
            <TabsTrigger value="performance">
              {t('serviceManagerTool.detailTabs.metrics')}
            </TabsTrigger>
            <TabsTrigger value="logs">{t('serviceManagerTool.detailTabs.logs')}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="info" className="flex min-h-0 flex-col overflow-hidden">
          {scope ? (
            <ScopeInfoTab selection={selection} monitors={monitors} targets={targets} t={t} />
          ) : (
            <ResourceInfoTab
              targetID={targetID}
              resource={resource}
              groupContainers={groupContainers}
              refreshToken={refreshToken}
            />
          )}
        </TabsContent>
        <TabsContent value="performance" className="flex min-h-0 flex-col overflow-hidden">
          {selection.kind === 'picked' ? (
            <ServicePickedPerformance
              enabled={metricsActive}
              monitors={monitors}
              targets={targets}
              onSelectResource={onSelectResource}
            />
          ) : (
            <ServiceResourcePerformance
              enabled={metricsActive}
              targetID={targetID}
              resource={resource}
              sampleKind={selection.kind === 'host' ? 'source' : 'resource'}
            />
          )}
        </TabsContent>
        <TabsContent value="logs" className="flex min-h-0 flex-col overflow-hidden">
          <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">
            <div className="border-b px-4 py-2">
              <div className="flex items-center gap-2">
                <LogFilterHistoryMenu
                  items={filterHistory}
                  names={completionNames}
                  value={logDraft}
                  regex={regex}
                  onChange={setLogDraft}
                  onSelect={applyFilter}
                  onDelete={deleteFilterHistory}
                  onClear={clearFilterHistory}
                >
                  <ToggleGroup
                    multiple
                    spacing={0}
                    className="h-full shrink-0"
                    size="sm"
                    value={[
                      wholeWord ? 'word' : '',
                      regex ? 'regex' : '',
                      caseSensitive ? 'case' : '',
                    ].filter(Boolean)}
                    onValueChange={(value) => {
                      setWholeWord(value.includes('word'));
                      setRegex(value.includes('regex'));
                      setCaseSensitive(value.includes('case'));
                    }}
                  >
                    <ToggleGroupItem
                      className="h-full"
                      value="word"
                      title={t('serviceManagerTool.wholeWord')}
                      aria-label={t('serviceManagerTool.wholeWord')}
                    >
                      <TextB weight="regular" />
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      className="h-full"
                      value="regex"
                      title={t('serviceManagerTool.regex')}
                      aria-label={t('serviceManagerTool.regex')}
                    >
                      <Asterisk weight="regular" />
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      className="h-full"
                      value="case"
                      title={t('serviceManagerTool.caseSensitive')}
                      aria-label={t('serviceManagerTool.caseSensitive')}
                    >
                      <TextAa weight="regular" />
                    </ToggleGroupItem>
                  </ToggleGroup>
                </LogFilterHistoryMenu>
                <LogFilterHelp />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="flex-none"
                  title={t('serviceManagerTool.advancedSettings')}
                  aria-label={t('serviceManagerTool.advancedSettings')}
                  onClick={() => setAdvancedOpen(true)}
                >
                  <GearSix weight="regular" />
                </Button>
                <div className="ml-auto flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="flex-none text-muted-foreground"
                    disabled={!canExportLogs}
                    title={t('serviceManagerTool.copyLogs')}
                    aria-label={t('serviceManagerTool.copyLogs')}
                    onClick={() => void copyLogs()}
                  >
                    <Copy weight="regular" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="flex-none text-muted-foreground"
                    disabled={!canExportLogs || exportingLogs}
                    title={t('serviceManagerTool.exportLogs')}
                    aria-label={t('serviceManagerTool.exportLogs')}
                    onClick={() => void exportLogs()}
                  >
                    <DownloadSimple weight="regular" />
                  </Button>
                  {!scope ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="flex-none text-muted-foreground hover:text-destructive"
                      disabled={!monitorIDs.length}
                      title={t('serviceManagerTool.clearLogs')}
                      aria-label={t('serviceManagerTool.clearLogs')}
                      onClick={() => setConfirmingClear(true)}
                    >
                      <Eraser weight="regular" />
                    </Button>
                  ) : null}
                </div>
              </div>
              {truncated ? (
                <p className="mt-2 text-xs text-warning-foreground">
                  {t('serviceManagerTool.logsTruncated')}
                </p>
              ) : null}
              {lines.length >= VISIBLE_LOG_LIMIT ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t('serviceManagerTool.visibleLogLimit')}
                </p>
              ) : null}
            </div>
            <LogList
              lines={visibleLines}
              query={highlightPattern}
              highlightPatterns={highlightPatterns}
              regex
              highlightLevels={highlightLevels}
              collapseLines={collapseLines}
              caseSensitive={caseSensitive}
              sourceLabels={sourceLabels}
            />
          </div>
        </TabsContent>
      </Tabs>
      <Dialog open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('serviceManagerTool.advancedSettings')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-1">
            <Label className="flex w-fit items-center gap-2">
              <Checkbox
                checked={highlightLevels}
                onCheckedChange={(checked) => setHighlightLevels(checked === true)}
              />
              {t('serviceManagerTool.highlightLevels')}
            </Label>
            <DialogDescription>
              {t('serviceManagerTool.highlightLevelsDescription')}
            </DialogDescription>
          </div>
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={collapseLinesInputId}>
                {t('serviceManagerTool.collapseLogLines')}
              </Label>
              <CollapseLinesCombobox
                inputId={collapseLinesInputId}
                label={t('serviceManagerTool.collapseLogLines')}
                value={collapseLines}
                onValueChange={setCollapseLines}
              />
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {t('serviceManagerTool.collapseLogLinesDescription')}
            </p>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmingClear}
        onOpenChange={setConfirmingClear}
        title={t('serviceManagerTool.clearLogsTitle')}
        description={t('serviceManagerTool.clearLogsConfirm')}
        confirmLabel={t('serviceManagerTool.clearLogs')}
        destructive
        onConfirm={() => {
          if (monitorIDs.length) void onClear();
          setConfirmingClear(false);
        }}
      />
    </>
  );
}

export type ContainerInfo =
  | { runtime: 'docker'; detail: DockerContainerDetail }
  | { runtime: 'pm2'; detail: PM2ProcessDetail }
  | { runtime: 'systemd'; detail: SystemdUnitDetail };
