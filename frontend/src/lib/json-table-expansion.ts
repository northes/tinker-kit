// 展开状态由预览会话持有，不依赖单元格或表格 DOM 的挂载周期。
export function createJsonTableExpansion() {
  const expanded = new Set<string>();
  const listeners = new Map<string, Set<() => void>>();

  return {
    isExpanded: (path: string) => expanded.has(path),
    ensureExpanded(path: string) {
      if (expanded.has(path)) return;
      expanded.add(path);
      listeners.get(path)?.forEach((listener) => listener());
    },
    toggle(path: string) {
      if (expanded.has(path)) expanded.delete(path);
      else expanded.add(path);
      listeners.get(path)?.forEach((listener) => listener());
    },
    subscribe(path: string, listener: () => void) {
      const subscribers = listeners.get(path) ?? new Set<() => void>();
      subscribers.add(listener);
      listeners.set(path, subscribers);
      return () => {
        subscribers.delete(listener);
        if (subscribers.size === 0) listeners.delete(path);
      };
    },
  };
}

export function jsonTableChildPath(parent: string, key: string | number): string {
  return `${parent}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;
}

export type JsonTableExpandFrame = {
  tablePath: string;
  rowIndex: number;
};

/**
 * 把展开路径 `<tablePath>/<rowIndex>/<cellKey>` 拆回所属表格与行下标，
 * 供虚拟滚动按外层到内层的顺序定位。
 */
export function jsonTableExpandPathFrame(path: string): JsonTableExpandFrame | null {
  if (!path.startsWith('/')) return null;
  // 字面 `/` 在路径里已转义为 `~1`，所以可以直接按 `/` 切分并保留转义片段。
  const segments = path.slice(1).split('/');
  if (segments.length < 2) return null;
  const rowIndex = Number(segments[segments.length - 2]);
  if (!Number.isInteger(rowIndex) || rowIndex < 0) return null;
  const tableSegments = segments.slice(0, -2);
  return { tablePath: tableSegments.length ? `/${tableSegments.join('/')}` : '', rowIndex };
}
