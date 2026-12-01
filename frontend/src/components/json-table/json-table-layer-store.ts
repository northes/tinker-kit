import type {
  ColumnFiltersState,
  SortingState,
  VisibilityState,
} from '@tanstack/react-table';
import type { JsonTimeFormat } from '../../lib/json-time-format';
import type { JsonTableColumnFilterState } from '../../lib/json-table-filter';

export type JsonTableLayerSnapshot = {
  sorting: SortingState;
  columnFilters: JsonTableColumnFilterState;
  columnVisibility: VisibilityState;
  flattenedFields: Set<string>;
  /** 列 id → 时间格式 */
  columnTimeFormats: Record<string, JsonTimeFormat>;
};

function emptyLayer(): JsonTableLayerSnapshot {
  return {
    sorting: [],
    columnFilters: {},
    columnVisibility: {},
    flattenedFields: new Set(),
    columnTimeFormats: {},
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
  tablePath: string,
  columnId: string,
  fieldKey: string | undefined,
  layer: JsonTableLayerSnapshot,
): boolean {
  if (layer.sorting.some((s) => s.id === columnId)) return true;
  if (layer.columnFilters[columnId]) return true;
  const tf =
    layer.columnTimeFormats[columnId] ??
    (fieldKey ? layer.columnTimeFormats[fieldKey] : undefined);
  if (tf && tf !== 'none') return true;
  if (fieldKey && layer.flattenedFields.has(fieldKey)) return true;
  return false;
}
