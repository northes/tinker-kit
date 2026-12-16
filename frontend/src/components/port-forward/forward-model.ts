import type { PortForward, PortForwardRequest } from '../../../bindings/tinkerkit/models';
import { createLastSourceMemory } from '../../lib/last-source';
import type { SortDirection } from '../port-list-chrome';

export const initialForward: PortForwardRequest = {
  name: '',
  sourceID: '',
  direction: 'local',
  listenHost: '127.0.0.1',
  listenPort: 8080,
  targetHost: '127.0.0.1',
  targetPort: 80,
};

// 本次运行内最近一次用过的转发来源：「新建转发」表单默认沿用同一个来源。
// 只活在内存里，不写 localStorage，也不跨重启恢复。
export const forwardSourceMemory = createLastSourceMemory();

// 拖动列宽的把手宽度，固定不参与列宽持久化。
export const FORWARD_HANDLE_COLUMN_WIDTH = 40;

export const FORWARD_COLUMNS = [
  'forwardName',
  'direction',
  'source',
  'listen',
  'target',
  'status',
  'retries',
] as const;

export type ForwardSortKey = (typeof FORWARD_COLUMNS)[number];

export const FORWARD_COLUMN_WIDTHS: Record<ForwardSortKey, number> = {
  forwardName: 170,
  direction: 150,
  source: 120,
  listen: 200,
  target: 200,
  status: 100,
  retries: 84,
};

export type SortState = { key: ForwardSortKey; direction: SortDirection };

// 转发处于活动状态（含连接中与重连中）；其余（已停止、失败）可再次启动。
export function isForwardRunning(forward: PortForward) {
  return (
    forward.status === 'connecting' ||
    forward.status === 'connected' ||
    forward.status === 'reconnecting'
  );
}

// 显示名：命名优先，留空时回退到监听地址，与新增/编辑表单的 placeholder 一致。
export function forwardLabel(forward: PortForward) {
  return forward.name || `${forward.listenHost}:${forward.listenPort}`;
}

// 地址只是 host:port，浏览器需要显式协议；通配监听地址改用本机回环地址访问。
export function browserAddress(host: string, port: number) {
  const trimmed = host.trim().replace(/^\[(.*)\]$/, '$1');
  const normalized =
    !trimmed || trimmed === '*' || trimmed === '0.0.0.0' || trimmed === '::'
      ? '127.0.0.1'
      : trimmed;
  const address = normalized.includes(':') ? `[${normalized}]` : normalized;
  return `http://${address}:${port}`;
}

// 从已有转发规则提取可编辑/可复制的表单请求对象。
export function toForwardRequest(forward: PortForward): PortForwardRequest {
  return {
    name: forward.name,
    sourceID: forward.sourceID,
    direction: forward.direction,
    listenHost: forward.listenHost,
    listenPort: forward.listenPort,
    targetHost: forward.targetHost,
    targetPort: forward.targetPort,
  };
}

// 生成新建转发时的初始表单数据，默认沿用本次运行记住的来源。
export function createNewForwardRequest(sourceIDs: string[]): PortForwardRequest {
  return {
    ...initialForward,
    // 来源默认取本工具上次用过的那个（仍在选项里才行），否则回退到选项首项。
    sourceID: forwardSourceMemory.resolve(sourceIDs, sourceIDs[0] ?? ''),
  };
}
