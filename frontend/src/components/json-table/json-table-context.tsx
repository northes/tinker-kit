import { createContext, useContext } from 'react';
import type { createJsonTableExpansion } from '../../lib/json-table-expansion';
import type { JsonTableSearchHit } from '../../lib/json-table-search';
import type { JsonTableLayerStore } from './json-table-layer-store';
import type { JsonTableSearchController } from './JsonTableSearchBar';

export type JsonTablePreviewContextValue = {
  expansion: ReturnType<typeof createJsonTableExpansion>;
  layerStore: JsonTableLayerStore;
  search: JsonTableSearchController;
  viewport: HTMLElement | null;
  registerRowIndex: (tablePath: string, rowId: string, rowIndex: number) => void;
  scrollRowIntoView: (tablePath: string, rowId: string) => void;
  scrollElementIntoView: (element: HTMLElement) => void;
  activeHit: JsonTableSearchHit | null;
  t: (key: string, options?: Record<string, unknown>) => string;
};

export const JsonTablePreviewContext = createContext<JsonTablePreviewContextValue | null>(null);

export function useJsonTablePreviewContext() {
  const ctx = useContext(JsonTablePreviewContext);
  if (!ctx) throw new Error('JSON 表格预览缺少上下文');
  return ctx;
}
