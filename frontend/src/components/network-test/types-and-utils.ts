import type { TFunction } from 'i18next';
import type { NetworkTestStage as BackendNetworkTestStage } from '../../../bindings/tinkerkit/internal/networktest/models';
import type {
  NetworkTestResult,
  NetworkTestSettings,
  NetworkTestSource,
} from '../../../bindings/tinkerkit/models';
import { isLocalSource } from '../../lib/local-source';
import { createLastSourceMemory } from '../../lib/last-source';
import type { NetworkTestProtocol } from '../../lib/network-target';

export type Protocol = NetworkTestProtocol;
export type ProtocolSelection = Protocol | 'auto';
export type ProxyType = '' | 'http' | 'socks5' | 'system';
export type DNSMode = 'system' | 'custom' | 'proxy';
export type NetworkTestStage = BackendNetworkTestStage;
export type NetworkTestUpdate = { runID: string; stage: NetworkTestStage };
export type DisplayResult = Omit<NetworkTestResult, 'stages'> & { stages: NetworkTestStage[] };
export type NetworkTestOptions = Omit<NetworkTestSettings, 'timeoutSeconds' | 'maxRedirects'> & {
  timeoutSeconds: string;
  maxRedirects: string;
};

export const defaultNetworkTestSettings: NetworkTestSettings = {
  payload: 'ping',
  timeoutSeconds: 30,
  skipTLSVerify: false,
  maxRedirects: 10,
  method: 'GET',
  headers: '',
  body: '',
  hasBody: false,
  // 空值表示使用工具默认的 User-Agent（TinkerKit Network Test）；见后端 userAgent()。
  userAgent: '',
  proxyType: '',
  proxyAddress: '',
  dnsMode: 'system',
  dnsAddress: '',
  interfaceName: '',
};

export const defaultNetworkTestOptions: NetworkTestOptions = {
  ...defaultNetworkTestSettings,
  timeoutSeconds: String(defaultNetworkTestSettings.timeoutSeconds),
  maxRedirects: String(defaultNetworkTestSettings.maxRedirects),
};

export const defaultNetworkTestSources: NetworkTestSource[] = [
  { id: 'local', name: '本机', kind: 'local', sshProfileID: '' },
];

export const protocolItems = [
  { value: 'http', labelKey: 'networkTestTool.protocol.http' },
  { value: 'tcp', labelKey: 'networkTestTool.protocol.tcp' },
  { value: 'websocket', labelKey: 'networkTestTool.protocol.websocket' },
  { value: 'udp', labelKey: 'networkTestTool.protocol.udp' },
  { value: 'ntp', labelKey: 'networkTestTool.protocol.ntp' },
  { value: 'rtsp', labelKey: 'networkTestTool.protocol.rtsp' },
] as const;

export const stageOrder = [
  'validate',
  'proxy-resolve',
  'ssh-connect',
  'ssh-forward',
  'dns-proxy',
  'dns-target',
  'tcp-connect',
  'tunnel-route',
  'proxy-tunnel',
  'rtsp-options',
  'rtsp-auth',
  'rtsp-describe',
  'udp-send',
  'udp-response',
  'ntp-request',
  'ntp-response',
  'tls',
  'http-request',
  'websocket-handshake',
  'http-response',
  'tls-probe',
];

export const NO_PROXY = '__network-test-no-proxy__';
export const AUTOMATIC_INTERFACE = '__network-test-automatic-interface__';
export const HTTP_METHOD_PRESETS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

// 本次运行内最近一次选中的来源：新建的网络测试标签沿用同一个来源。
// 只活在内存里，不写 localStorage，也不跨重启恢复。
export const networkTestSourceMemory = createLastSourceMemory();

function trimmedHostLabel(value: string | null | undefined) {
  const trimmed = value?.trim() ?? '';
  return trimmed || null;
}

// 标签标题用的主机名，不改下拉文案。本机、SSH 配置已失效、名称为空都不上报。
// 否则优先用来源名称，再回退到它引用的 SSH 配置名。
export function networkTestTabHostName(
  source: NetworkTestSource | null | undefined,
  profiles: readonly { id: string; name: string }[],
): string | null {
  if (!source || isLocalSource(source)) return null;
  const profileMissing =
    source.kind === 'ssh' && !profiles.some((profile) => profile.id === source.sshProfileID);
  if (profileMissing) return null;
  return (
    trimmedHostLabel(source.name) ??
    trimmedHostLabel(profiles.find((profile) => profile.id === source.sshProfileID)?.name)
  );
}

export function validIntegerInput(value: string, min: number, max: number) {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export function toPersistedNetworkTestSettings(
  options: NetworkTestOptions,
  fallback: NetworkTestSettings,
): NetworkTestSettings {
  return {
    payload: options.payload,
    timeoutSeconds: validIntegerInput(options.timeoutSeconds, 1, 300) ?? fallback.timeoutSeconds,
    skipTLSVerify: options.skipTLSVerify,
    maxRedirects: validIntegerInput(options.maxRedirects, 0, 10) ?? fallback.maxRedirects,
    method: options.method,
    headers: options.headers,
    body: options.body,
    hasBody: options.hasBody,
    userAgent: options.userAgent.trim(),
    proxyType: options.proxyType,
    proxyAddress: options.proxyAddress,
    dnsMode: options.dnsMode,
    dnsAddress: options.dnsAddress,
    interfaceName: options.interfaceName,
  };
}

function stageSortValue(stage: NetworkTestStage) {
  const redirectCount = Number(/-redirect-(\d+)$/.exec(stage.id)?.[1] ?? 0);
  const baseID = stage.id.replace(/-redirect-\d+$/, '');
  const index = stageOrder.indexOf(baseID);
  return {
    redirectCount,
    index: index < 0 ? stageOrder.length : index,
    startedAt: stage.startedAt,
  };
}

export function httpResponseTone(statusCode: number) {
  if (statusCode >= 200 && statusCode < 300) return { text: 'text-success', bar: 'bg-success' };
  if (statusCode >= 500 && statusCode < 600)
    return { text: 'text-destructive', bar: 'bg-destructive' };
  return { text: 'text-warning', bar: 'bg-warning' };
}

// 带状态码的阶段取色：HTTP 响应阶段按状态码；RTSP 请求阶段的 3xx 是服务端要求的绕行，
// 用警示色表示，失败状态仍保留错误色。
export function stageResponseTone(stageLabelID: string, status: string, statusCode: number) {
  if (statusCode <= 0) return null;
  if (stageLabelID === 'http-response') return httpResponseTone(statusCode);
  if ((stageLabelID === 'rtsp-options' || stageLabelID === 'rtsp-describe') && status !== 'error')
    return httpResponseTone(statusCode);
  return null;
}

export function sortedStages(stages: NetworkTestStage[]) {
  return [...stages].sort((a, b) => {
    const aOrder = stageSortValue(a);
    const bOrder = stageSortValue(b);
    return (
      aOrder.redirectCount - bOrder.redirectCount ||
      aOrder.index - bOrder.index ||
      aOrder.startedAt - bOrder.startedAt
    );
  });
}

export function formatTestDuration(t: TFunction, milliseconds: number) {
  return milliseconds < 1000
    ? t('networkTestTool.duration.milliseconds', { value: Math.max(0, milliseconds) })
    : t('networkTestTool.duration.seconds', { value: (milliseconds / 1000).toFixed(2) });
}
