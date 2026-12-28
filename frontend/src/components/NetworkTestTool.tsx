import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CancelError, Events } from '@wailsio/runtime';
import { ArrowClockwise, Code, GearSix, Stop } from '@phosphor-icons/react';
import type {
  NetworkInterface,
  NetworkTestRequest,
  NetworkTestSettings,
  NetworkTestSource,
} from '../../bindings/tinkerkit/models';
import {
  CancelNetworkTest,
  ListNetworkInterfaces,
  RunNetworkTest,
} from '../../bindings/tinkerkit/networktestservice';
import {
  GetNetworkTestSettings,
  GetNetworkTestSources,
  SaveNetworkTestSettings,
  SaveNetworkTestSources,
} from '../../bindings/tinkerkit/configservice';
import { formatBackendError } from '../lib/backend-error';
import { selectAllOnFocus } from '../lib/select-all-on-focus';
import { sendSystemNotification } from '../lib/task-notification-feedback';
import { useWorkspaceTabTitle } from '../app/workspace-tab-title';
import { isLocalSource } from '../lib/local-source';
import { resolveLastSource } from '../lib/last-source';
import { automaticTarget, detectTargetProtocol } from '../lib/network-target';
import { parseCurlCommand, CurlCommandParseError } from '../lib/curl-command';
import {
  selectedUserAgent,
  userAgentSelectionFor,
  USER_AGENT_DEFAULT_SELECTION as USER_AGENT_DEFAULT,
} from '../lib/network-test-user-agent';
import {
  Reveal,
  ToolActionBar,
  ToolHeaderField,
  ToolIconButton,
  ToolLayout,
  ToolLayoutContent,
  ToolLayoutFooter,
  ToolLayoutToolbar,
  toolHeaderControlClassName,
  useFocusOnActivate,
} from './shared';
import { Input } from './ui/input';
import { toast } from './ui/toast';
import { SourceCombobox } from './SourceCombobox';
import { useSSHProfiles } from './SSHProfileManagerDialog';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { NetworkTestAdvancedDialog } from './network-test/NetworkTestAdvancedDialog';
import { NetworkTestRequestDialog } from './network-test/NetworkTestRequestDialog';
import { NetworkTestSourceDialog } from './network-test/NetworkTestSourceDialog';
import { NetworkTestTimeline } from './network-test/NetworkTestTimeline';
import {
  defaultNetworkTestOptions,
  defaultNetworkTestSettings,
  defaultNetworkTestSources,
  formatTestDuration,
  httpResponseTone,
  networkTestSourceMemory,
  networkTestTabHostName,
  protocolItems,
  sortedStages,
  toPersistedNetworkTestSettings,
  type DisplayResult,
  type NetworkTestOptions,
  type NetworkTestStage,
  type NetworkTestUpdate,
  type ProtocolSelection,
} from './network-test/types-and-utils';

export default function NetworkTestTool({
  active,
  taskNotificationMode,
}: {
  active: boolean;
  taskNotificationMode?: string;
}) {
  const { t } = useTranslation();
  const sourceLabelId = useId();
  const { profiles } = useSSHProfiles();
  const [protocolSelection, setProtocolSelection] = useState<ProtocolSelection>('auto');
  const [target, setTarget] = useState('');
  const [networkTestSources, setNetworkTestSources] = useState(defaultNetworkTestSources);
  // 发起端只活在当前标签。null 表示还没选，展示时取本次运行内本工具上次选中的来源，不写入设置。
  // 记忆在挂载时取一次快照：已打开的标签不因其它标签的选择而换发起端。
  const [sourceID, setSourceID] = useState<string | null>(null);
  const [rememberedSourceID] = useState(() => networkTestSourceMemory.current());
  const [sourceManagerOpen, setSourceManagerOpen] = useState(false);
  const [savingSources, setSavingSources] = useState(false);
  const [requestSettingsOpen, setRequestSettingsOpen] = useState(false);
  const [curlCommand, setCurlCommand] = useState('');
  // User-Agent 下拉的当前选项：它不由保存值推导（「自定义」且内容为空时无法与默认区分），
  // 而是在加载设置与恢复历史时用 userAgentSelectionFor 同步一次。
  const [userAgentSelection, setUserAgentSelection] = useState<string>(USER_AGENT_DEFAULT);
  const [networkSettings, setNetworkSettings] =
    useState<NetworkTestOptions>(defaultNetworkTestOptions);
  const [interfaces, setInterfaces] = useState<NetworkInterface[]>([]);
  const [stages, setStages] = useState<NetworkTestStage[]>([]);
  const [result, setResult] = useState<DisplayResult | null>(null);
  const [running, setRunning] = useState(false);
  const [advancedSettingsOpen, setAdvancedSettingsOpen] = useState(false);
  const [testStartedAt, setTestStartedAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const activeRunID = useRef('');
  const targetRef = useRef<HTMLInputElement>(null);
  const stageMap = useRef(new Map<string, NetworkTestStage>());
  const settingsRef = useRef(networkSettings);
  const persistedSettingsRef = useRef(defaultNetworkTestSettings);
  const settingsLoadStarted = useRef(false);
  const settingsReady = useRef(false);
  const settingsTouched = useRef(false);
  const settingsNeedSave = useRef(false);
  const pendingSettingsSave = useRef<NetworkTestSettings | null>(null);
  const settingsSaveRunning = useRef(false);

  const flushSettingsSave = () => {
    if (!settingsReady.current || settingsSaveRunning.current || !pendingSettingsSave.current)
      return;
    settingsSaveRunning.current = true;
    void (async () => {
      while (pendingSettingsSave.current) {
        const snapshot = pendingSettingsSave.current;
        pendingSettingsSave.current = null;
        try {
          await SaveNetworkTestSettings(snapshot);
        } catch (error) {
          console.error('保存网络测试设置失败', error);
        }
      }
      settingsSaveRunning.current = false;
      if (pendingSettingsSave.current) flushSettingsSave();
    })();
  };

  const updateNetworkSettings = (patch: Partial<NetworkTestOptions>, persist = true) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setNetworkSettings(next);
    settingsTouched.current = true;
    if (!persist) return;
    settingsNeedSave.current = true;
    const saved = toPersistedNetworkTestSettings(next, persistedSettingsRef.current);
    persistedSettingsRef.current = saved;
    pendingSettingsSave.current = saved;
    flushSettingsSave();
  };

  const {
    payload,
    timeoutSeconds,
    skipTLSVerify,
    maxRedirects,
    method,
    headers,
    body,
    hasBody,
    userAgent,
    proxyType,
    proxyAddress,
    dnsMode,
    dnsAddress,
    interfaceName,
  } = networkSettings;

  const httpResponseStages = result
    ? sortedStages(result.stages).filter(
        (stage) =>
          stage.id.replace(/-redirect-\d+$/, '') === 'http-response' && stage.statusCode > 0,
      )
    : [];
  const lastHTTPResponseStatus = httpResponseStages[httpResponseStages.length - 1]?.statusCode;
  const footerHTTPResponseTone =
    lastHTTPResponseStatus !== undefined ? httpResponseTone(lastHTTPResponseStatus) : null;

  const detectedProtocol = detectTargetProtocol(target);
  const effectiveProtocol = protocolSelection === 'auto' ? detectedProtocol : protocolSelection;
  // 未选择时跟随本工具上次选中的来源（仍在列表里才行），否则跟随列表首项；
  // 不要先写死 local，否则来源加载完成会覆盖用户已经做出的选择。
  const effectiveSourceID =
    sourceID && networkTestSources.some((source) => source.id === sourceID)
      ? sourceID
      : resolveLastSource(
          rememberedSourceID,
          networkTestSources.map((source) => source.id),
          networkTestSources[0]?.id ?? 'local',
        );
  const selectedSource =
    networkTestSources.find((source) => source.id === effectiveSourceID) ??
    defaultNetworkTestSources[0];
  const remoteSourceSelected = selectedSource.kind === 'ssh';
  const selectedSourceProfileMissing =
    remoteSourceSelected && !profiles.some((profile) => profile.id === selectedSource.sshProfileID);
  useWorkspaceTabTitle(networkTestTabHostName(selectedSource, profiles));
  const unsupportedRemoteProtocol =
    remoteSourceSelected && effectiveProtocol !== null && effectiveProtocol !== 'http';

  const sourceDisplayName = useCallback(
    (source: NetworkTestSource) =>
      isLocalSource(source)
        ? t('networkTestTool.source.local')
        : `${source.name}${
            source.kind === 'ssh' && !profiles.some((profile) => profile.id === source.sshProfileID)
              ? ` · ${t('networkTestTool.source.profileMissing')}`
              : ''
          }`,
    [profiles, t],
  );
  const sourceItems = useMemo(
    () =>
      networkTestSources.map((source) => ({
        value: source.id,
        label: sourceDisplayName(source),
      })),
    [networkTestSources, sourceDisplayName],
  );

  // 高级选项全部展示、不按协议过滤：字段是否生效只影响校验，不影响可见性。
  const supportsRedirectSettings =
    effectiveProtocol === 'http' ||
    effectiveProtocol === 'websocket' ||
    effectiveProtocol === 'rtsp';
  const redirectLimit = Number(maxRedirects);
  // 实际发送的 User-Agent：预设用生成的串，「自定义」用输入框文本，空值表示工具默认（后端填）。
  const effectiveUserAgent = selectedUserAgent(userAgentSelection, userAgent);
  const invalidRedirectLimit =
    supportsRedirectSettings &&
    (!maxRedirects.trim() ||
      !Number.isInteger(redirectLimit) ||
      redirectLimit < 0 ||
      redirectLimit > 10);

  const protocolOptions = [
    {
      value: 'auto',
      label: target.trim()
        ? t('networkTestTool.protocol.auto', {
            protocol: detectedProtocol
              ? t(`networkTestTool.protocol.${detectedProtocol}`)
              : t('networkTestTool.protocol.unrecognized'),
          })
        : t('networkTestTool.protocol.autoDefault'),
    },
    ...protocolItems.map((item) => ({
      value: item.value,
      label: t(item.labelKey),
    })),
  ];

  useEffect(() => {
    if (!active || settingsLoadStarted.current) return;
    settingsLoadStarted.current = true;
    let cancelled = false;
    void Promise.all([
      GetNetworkTestSettings(),
      GetNetworkTestSources().catch(() => defaultNetworkTestSources),
    ])
      .then(([savedSettings, savedSources]) => {
        if (cancelled) return;
        const sources = savedSources?.length ? savedSources : defaultNetworkTestSources;
        setNetworkTestSources(sources);
        // 只修正已经选中、但不在新列表里的发起端。还没选（null）时保持不动，等渲染取首项。
        setSourceID((current) => {
          if (current == null) return current;
          return sources.some((source) => source.id === current) ? current : 'local';
        });
        const saved = { ...defaultNetworkTestSettings, ...savedSettings };
        persistedSettingsRef.current = saved;
        if (!settingsTouched.current) {
          const loadedOptions: NetworkTestOptions = {
            ...saved,
            timeoutSeconds: String(saved.timeoutSeconds),
            maxRedirects: String(saved.maxRedirects),
          };
          settingsRef.current = loadedOptions;
          setNetworkSettings(loadedOptions);
          setUserAgentSelection(userAgentSelectionFor(loadedOptions.userAgent));
        } else if (settingsNeedSave.current) {
          const latest = toPersistedNetworkTestSettings(settingsRef.current, saved);
          persistedSettingsRef.current = latest;
          pendingSettingsSave.current = latest;
        }
      })
      .catch((error) => {
        if (!cancelled) console.error('读取网络测试设置失败', error);
      })
      .finally(() => {
        if (cancelled) return;
        settingsReady.current = true;
        flushSettingsSave();
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  useEffect(() => {
    return () => {
      if (activeRunID.current) {
        const runID = activeRunID.current;
        activeRunID.current = '';
        void CancelNetworkTest(runID).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    void ListNetworkInterfaces()
      .then((items) => setInterfaces(items ?? []))
      .catch(() => setInterfaces([]));
  }, [active]);

  // 新开标签时聚焦目标地址输入框：返回 false 表示节点还没挂载、需要重试；
  // 返回 true 表示已聚焦，或节点在但不可见（放弃聚焦）。
  useFocusOnActivate(active, () => {
    const el = targetRef.current;
    if (!el) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return true;
    el.focus();
    return true;
  });

  useEffect(() => {
    const off = Events.On('network-test:update', (event) => {
      const update = event.data as NetworkTestUpdate;
      if (!update?.runID || update.runID !== activeRunID.current || !update.stage?.id) return;
      stageMap.current.set(update.stage.id, update.stage);
      setStages(sortedStages([...stageMap.current.values()]));
    });
    return () => off();
  }, []);

  useEffect(() => {
    if (!active || !running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 150);
    return () => window.clearInterval(timer);
  }, [active, running]);

  const startTest = async () => {
    const duration = Number(timeoutSeconds);
    if (
      !target.trim() ||
      !effectiveProtocol ||
      !Number.isFinite(duration) ||
      duration < 1 ||
      duration > 300 ||
      invalidRedirectLimit ||
      selectedSourceProfileMissing ||
      unsupportedRemoteProtocol
    )
      return;
    if (effectiveProtocol === 'udp' && !payload.length) return;
    if (
      !remoteSourceSelected &&
      (proxyType === 'http' || proxyType === 'socks5') &&
      !proxyAddress.trim()
    )
      return;
    if (!remoteSourceSelected && dnsMode === 'custom' && !dnsAddress.trim()) return;
    const startedAt = Date.now();
    const request: NetworkTestRequest = {
      runID: crypto.randomUUID(),
      protocol: effectiveProtocol,
      target:
        protocolSelection === 'auto' ? automaticTarget(target, effectiveProtocol) : target.trim(),
      payload,
      method,
      headers,
      body,
      hasBody,
      sourceID: selectedSource.id,
      userAgent: effectiveUserAgent,
      timeoutMillis: Math.round(duration * 1000),
      skipTLSVerify,
      maxRedirects: redirectLimit,
      proxyType,
      proxyAddress: proxyAddress.trim(),
      dnsAddress: dnsMode === 'custom' ? dnsAddress.trim() : '',
      dnsMode,
      interfaceName,
    };
    activeRunID.current = request.runID;
    stageMap.current = new Map();
    setStages([]);
    setResult(null);
    setTestStartedAt(startedAt);
    setNow(startedAt);
    setRunning(true);
    const notifyFinished = (status: string, detail?: string) => {
      if (status === 'canceled') return;
      const trimmed = status === 'success' ? '' : detail?.trim();
      sendSystemNotification({
        mode: taskNotificationMode,
        id: `network-test:${request.runID}`,
        title: t(
          status === 'success'
            ? 'networkTestTool.notificationSucceeded'
            : status === 'timeout'
              ? 'networkTestTool.notificationTimeout'
              : 'networkTestTool.notificationFailed',
        ),
        body: trimmed
          ? t('networkTestTool.notificationDetailBody', {
              target: request.target,
              detail: trimmed,
            })
          : t('networkTestTool.notificationBody', { target: request.target }),
      });
    };
    try {
      const finalResult = await RunNetworkTest(request);
      if (activeRunID.current !== request.runID) return;
      const complete: DisplayResult = {
        ...finalResult,
        stages: sortedStages(finalResult.stages ?? [...stageMap.current.values()]),
      };
      setResult(complete);
      setStages(complete.stages);
      setRunning(false);
      notifyFinished(complete.status, complete.error);
    } catch (error) {
      if (activeRunID.current !== request.runID) return;
      if (error instanceof CancelError) {
        setRunning(false);
        return;
      }
      // footer 只显示状态与耗时：调用层失败（没有任何阶段）时用 toast 说明原因，
      // 避免出现「只有失败状态、看不到原因」的静默失败。
      const failureMessage = formatBackendError(error);
      toast.add({
        title: t('networkTestTool.runFailed', { error: failureMessage }),
        type: 'error',
      });
      const failed: DisplayResult = {
        runID: request.runID,
        protocol: effectiveProtocol,
        target: request.target,
        status: 'error',
        startedAt,
        finishedAt: Date.now(),
        durationMillis: Date.now() - startedAt,
        error: formatBackendError(error),
        stages: sortedStages([...stageMap.current.values()]),
      };
      setResult(failed);
      setRunning(false);
      notifyFinished('error', failureMessage);
    }
  };

  const cancelTest = () => {
    if (activeRunID.current) void CancelNetworkTest(activeRunID.current).catch(() => {});
  };

  const openSourceManager = () => {
    setSourceManagerOpen(true);
  };

  const saveNetworkSources = async (nextSources: NetworkTestSource[]) => {
    if (savingSources) return;
    setSavingSources(true);
    try {
      await SaveNetworkTestSources(nextSources);
      const sources = (await GetNetworkTestSources()) ?? defaultNetworkTestSources;
      const available = sources.length ? sources : defaultNetworkTestSources;
      setNetworkTestSources(available);
      setSourceID((current) => {
        const fallback = available[0]?.id ?? 'local';
        return current && available.some((source) => source.id === current) ? current : fallback;
      });
    } finally {
      setSavingSources(false);
    }
  };

  const importCurlCommand = () => {
    try {
      const parsed = parseCurlCommand(curlCommand);
      setTarget(parsed.target);
      setProtocolSelection('http');
      updateNetworkSettings({
        method: parsed.method,
        headers: parsed.headers,
        body: parsed.body,
        hasBody: parsed.hasBody,
        maxRedirects: String(parsed.maxRedirects),
        skipTLSVerify: parsed.skipTLSVerify,
        ...(parsed.timeoutSeconds === undefined
          ? {}
          : { timeoutSeconds: String(parsed.timeoutSeconds) }),
      });
      toast.add({ title: t('networkTestTool.curl.imported'), type: 'success' });
    } catch (error) {
      const parseError =
        error instanceof CurlCommandParseError ? error : new CurlCommandParseError('syntax');
      toast.add({
        title: t(`networkTestTool.curl.errors.${parseError.code}`, { option: parseError.option }),
        type: 'error',
      });
    }
  };

  const submitOnEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || running) return;
    event.preventDefault();
    void startTest();
  };

  const elapsed =
    running && testStartedAt ? Math.max(0, now - testStartedAt) : (result?.durationMillis ?? 0);
  const timelineDuration = Math.max(
    1,
    elapsed,
    ...stages.map((stage) => stage.finishedAt - (testStartedAt || stage.startedAt)),
  );

  return (
    <>
      <Reveal fill active={active}>
        <ToolLayout>
          <ToolLayoutToolbar
            left={
              <>
                <ToolHeaderField
                  label={t('networkTestTool.protocol.label')}
                  labelId="network-test-protocol-label"
                >
                  <Select
                    value={protocolSelection}
                    onValueChange={(value) =>
                      value && setProtocolSelection(value as ProtocolSelection)
                    }
                    items={protocolOptions}
                  >
                    <SelectTrigger
                      disabled={running}
                      aria-labelledby="network-test-protocol-label"
                      className={toolHeaderControlClassName}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {protocolOptions.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </ToolHeaderField>
                <ToolHeaderField
                  label={t('networkTestTool.source.label')}
                  labelId={sourceLabelId}
                >
                  <SourceCombobox
                    label={t('networkTestTool.source.label')}
                    labelId={sourceLabelId}
                    className={toolHeaderControlClassName}
                    disabled={running}
                    items={sourceItems}
                    value={effectiveSourceID}
                    onValueChange={(value) => {
                      if (value) {
                        networkTestSourceMemory.remember(value);
                        setSourceID(value);
                      }
                    }}
                    manage={{ label: t('networkTestTool.source.manage'), onClick: openSourceManager }}
                  />
                  {selectedSourceProfileMissing ? (
                    <p className="m-0 text-[10px] leading-relaxed text-destructive">
                      {t('networkTestTool.source.profileMissing')}
                    </p>
                  ) : unsupportedRemoteProtocol ? (
                    <p className="m-0 text-[10px] leading-relaxed text-muted-foreground">
                      {t('networkTestTool.source.httpOnly')}
                    </p>
                  ) : null}
                </ToolHeaderField>
                <ToolHeaderField
                  label={t('networkTestTool.target.label')}
                  className="min-w-[280px] flex-1"
                >
                  <Input
                    ref={targetRef}
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                    onFocus={selectAllOnFocus}
                    onMouseDown={selectAllOnFocus}
                    onMouseUp={selectAllOnFocus}
                    onKeyDown={submitOnEnter}
                    disabled={running}
                    placeholder={t(
                      `networkTestTool.target.placeholder.${protocolSelection === 'auto' ? 'auto' : (effectiveProtocol ?? 'auto')}`,
                    )}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label={t('networkTestTool.target.label')}
                    className="font-mono text-sm"
                  />
                </ToolHeaderField>
                <ToolHeaderField label={t('networkTestTool.timeout.label')}>
                  <Input
                    type="number"
                    min={1}
                    max={300}
                    step={1}
                    value={timeoutSeconds}
                    onChange={(event) =>
                      updateNetworkSettings({ timeoutSeconds: event.target.value })
                    }
                    onKeyDown={submitOnEnter}
                    disabled={running}
                    className="w-[88px] font-mono text-sm"
                    aria-label={t('networkTestTool.timeout.label')}
                  />
                </ToolHeaderField>
              </>
            }
            right={
              <>
                <ToolIconButton
                  label={t('networkTestTool.requestSettings.title')}
                  icon={Code}
                  onPress={() => setRequestSettingsOpen(true)}
                />
                <ToolIconButton
                  label={t('networkTestTool.advanced.title')}
                  icon={GearSix}
                  onPress={() => setAdvancedSettingsOpen(true)}
                />
              </>
            }
          />
          <ToolLayoutContent className="px-2">
            <NetworkTestTimeline
              stages={stages}
              result={result}
              running={running}
              testStartedAt={testStartedAt}
              now={now}
              timelineDuration={timelineDuration}
            />
          </ToolLayoutContent>
          <ToolLayoutFooter>
            <div className="flex items-center justify-between gap-3 pt-3">
              {result ? (
                <div className="flex min-w-0 flex-1 items-center gap-x-3 text-xs">
                  <span
                    className={`shrink-0 font-medium ${result.status === 'success' ? (footerHTTPResponseTone?.text ?? 'text-success') : result.status === 'canceled' ? 'text-muted-foreground' : 'text-destructive'}`}
                  >
                    {t(`networkTestTool.status.${result.status}`)}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatTestDuration(t, result.durationMillis)}
                  </span>
                </div>
              ) : running ? (
                <div
                  className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground"
                  aria-live="polite"
                >
                  <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
                  <span>
                    {t('networkTestTool.running', { elapsed: formatTestDuration(t, elapsed) })}
                  </span>
                </div>
              ) : null}
              <ToolActionBar
                className="mt-0 ml-auto shrink-0"
                label={t('networkTestTool.actions.label')}
                actions={
                  running
                    ? [
                        {
                          key: 'cancel',
                          label: t('networkTestTool.actions.cancel'),
                          icon: Stop,
                          variant: 'danger',
                          onPress: cancelTest,
                        },
                      ]
                    : [
                        {
                          key: 'run',
                          label: t('networkTestTool.actions.run'),
                          icon: ArrowClockwise,
                          variant: 'primary',
                          disabled:
                            !target.trim() ||
                            !effectiveProtocol ||
                            (effectiveProtocol === 'udp' && !payload.length) ||
                            (!remoteSourceSelected &&
                              (proxyType === 'http' || proxyType === 'socks5') &&
                              !proxyAddress.trim()) ||
                            (!remoteSourceSelected && dnsMode === 'custom' && !dnsAddress.trim()) ||
                            !Number.isFinite(Number(timeoutSeconds)) ||
                            Number(timeoutSeconds) < 1 ||
                            Number(timeoutSeconds) > 300 ||
                            selectedSourceProfileMissing ||
                            unsupportedRemoteProtocol ||
                            invalidRedirectLimit,
                          onPress: () => void startTest(),
                        },
                      ]
                }
              />
            </div>
          </ToolLayoutFooter>
        </ToolLayout>
      </Reveal>
      <NetworkTestAdvancedDialog
        open={advancedSettingsOpen}
        onOpenChange={setAdvancedSettingsOpen}
        running={running}
        remoteSourceSelected={remoteSourceSelected}
        networkSettings={networkSettings}
        updateNetworkSettings={updateNetworkSettings}
        userAgentSelection={userAgentSelection}
        onUserAgentSelectionChange={setUserAgentSelection}
        interfaces={interfaces}
        onSubmitOnEnter={submitOnEnter}
      />
      <NetworkTestRequestDialog
        open={requestSettingsOpen}
        onOpenChange={setRequestSettingsOpen}
        running={running}
        curlCommand={curlCommand}
        onCurlCommandChange={setCurlCommand}
        onImportCurl={importCurlCommand}
        method={method}
        headers={headers}
        hasBody={hasBody}
        body={body}
        updateNetworkSettings={updateNetworkSettings}
      />
      <NetworkTestSourceDialog
        open={sourceManagerOpen}
        onOpenChange={setSourceManagerOpen}
        sources={networkTestSources}
        effectiveSourceID={effectiveSourceID}
        profiles={profiles}
        saving={savingSources}
        onSaveSources={saveNetworkSources}
      />
    </>
  );
}
