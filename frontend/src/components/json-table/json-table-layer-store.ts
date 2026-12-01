import type { SortingState, VisibilityState } from '@tanstack/react-table';
import type { JsonTimeFormat } from '../../lib/json-time-format';
import type { JsonTableColumnFilterState } from '../../lib/json-table-filter';

export type JsonTableLayerSnapshot = {
  sorting: SortingState;
  columnFilters: JsonTableColumnFilterState;
  columnVisibility: VisibilityState;
  flattenedFields: Set<string>;
  /** 列 id → 时间格式 */
  columnTimeFormats: Record<string, JsonTimeFormat>;
  /**
   * 列 id → 手动宽度（px）。缺省表示跟随自动测量。
   * 只活在当前预览层，关闭预览时随层销毁，不持久化。
   */
  columnManualWidths: Record<string, number>;
};

function emptyLayer(): JsonTableLayerSnapshot {
  return {
    sorting: [],
    columnFilters: {},
    columnVisibility: {},
    flattenedFields: new Set(),
    columnTimeFormats: {},
    columnManualWidths: {},
  };
}

export function createJsonTableLayerStore() {
  const layers = new Map<string, JsonTableLayerSnapshot>();
  const listeners = new Set<() => void>();
  let revision = 0;
  const tableListeners = new Map<string, Set<() => void>>();

  const notify = (tablePath: string) => {
    listeners.forEach((l) => l());
    tableListeners.get(tablePath)?.forEach((l) => l());
  };

  const get = (tablePath: string): JsonTableLayerSnapshot => {
    let layer = layers.get(tablePath);
    if (!layer) {
      layer = emptyLayer();
      layers.set(tablePath, layer);
    }
    return layer;
  };

  return {
    getLayer: get,
    updateLayer(tablePath: string, patch: Partial<JsonTableLayerSnapshot>) {
      const current = { ...get(tablePath) };
      if (patch.sorting !== undefined) current.sorting = patch.sorting;
      if (patch.columnFilters !== undefined) current.columnFilters = patch.columnFilters;
      if (patch.columnVisibility !== undefined) current.columnVisibility = patch.columnVisibility;
      if (patch.flattenedFields !== undefined) current.flattenedFields = new Set(patch.flattenedFields);
      if (patch.columnTimeFormats !== undefined)
        current.columnTimeFormats = { ...patch.columnTimeFormats };
      if (patch.columnManualWidths !== undefined)
        current.columnManualWidths = { ...patch.columnManualWidths };
      layers.set(tablePath, current);
      revision += 1;
      notify(tablePath);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeTable(tablePath: string, listener: () => void) {
      const set = tableListeners.get(tablePath) ?? new Set();
      set.add(listener);
      tableListeners.set(tablePath, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) tableListeners.delete(tablePath);
      };
    },
    timeFormatForColumn(tablePath: string, columnId: string, fieldKey: string | undefined): JsonTimeFormat {
      const layer = get(tablePath);
      if (layer.columnTimeFormats[columnId]) return layer.columnTimeFormats[columnId]!;
      if (fieldKey && layer.columnTimeFormats[fieldKey]) return layer.columnTimeFormats[fieldKey]!;
      return 'none';
    },
    flattenedFieldsForTable(tablePath: string): ReadonlySet<string> {
      return get(tablePath).flattenedFields;
    },
    getRevision: () => revision,
  };
}

export type JsonTableLayerStore = ReturnType<typeof createJsonTableLayerStore>;

/** 列是否有非默认设置（圆点） */
export function jsonTableColumnHasSettings(
  columnId: string,
  fieldKey: string | undefined,
  flattenField: string | undefined,
  layer: JsonTableLayerSnapshot,
): boolean {
  const tf =
    layer.columnTimeFormats[columnId] ??
    (fieldKey ? layer.columnTimeFormats[fieldKey] : undefined);
  if (tf && tf !== 'none') return true;
  if (flattenField && layer.flattenedFields.has(flattenField)) return true;
  return false;
}
