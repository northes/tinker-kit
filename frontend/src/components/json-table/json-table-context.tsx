import { createContext, useContext } from 'react';
import type { createJsonTableExpansion } from '../../lib/json-table-expansion';
import type { JsonTableLayerStore } from './json-table-layer-store';
import type { JsonTableSearchController } from './JsonTableSearchBar';

export type JsonTableSearchHitRange = {
  from: number;
  to: number;
  active: boolean;
};

export type JsonTablePreviewContextValue = {
  expansion: ReturnType<typeof createJsonTableExpansion>;
  layerStore: JsonTableLayerStore;
  search: JsonTableSearchController;
  viewport: HTMLElement | null;
  /** 注册该表的虚拟滚动定位函数，返回注销函数。 */
  registerTableScroller: (tablePath: string, scrollToRow: (rowIndex: number) => void) => () => void;
  /** 按单元格 key 取出全部命中片段，用于高亮（含当前命中）。 */
  searchHitRanges: (key: string) => JsonTableSearchHitRange[];
  t: (key: string, options?: Record<string, unknown>) => string;
};

export const JsonTablePreviewContext = createContext<JsonTablePreviewContextValue | null>(null);

export function useJsonTablePreviewContext() {
  const ctx = useContext(JsonTablePreviewContext);
  if (!ctx) throw new Error('JSON 表格预览缺少上下文');
  return ctx;
}
