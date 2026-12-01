import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Columns } from '@phosphor-icons/react';
import { createJsonTableExpansion } from '../lib/json-table-expansion';
import {
  searchJsonTablePreview,
  type JsonTableSearchHit,
  type JsonTableSearchOptions,
} from '../lib/json-table-search';
import { createJsonTableLayerStore } from './json-table/json-table-layer-store';
import { JsonTablePreviewContext } from './json-table/json-table-context';
import { JsonTableSearchBar, type JsonTableSearchController } from './json-table/JsonTableSearchBar';
import { JsonObjectArrayTable } from './json-table/JsonObjectArrayTable';
import { JsonKeyValueTable } from './json-table/JsonKeyValueTable';
import { ScrollArea } from './ui/scroll-area';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { planJsonTableColumns, type JsonTableColumnPlan } from '../lib/json-table-pivot';
import { useJsonTablePreviewContext } from './json-table/json-table-context';

const isObjectArray = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item));

function scalarPreview(value: unknown, t: (key: string) => string) {
  if (value === null) return <span className="json-table-null">—</span>;
  if (typeof value === 'string')
    return <span className="json-table-string json-table-leaf-text">{value}</span>;
  if (typeof value === 'boolean')
    return <span className="json-table-boolean json-table-leaf-text">{String(value)}</span>;
  if (typeof value === 'number')
    return <span className="json-table-number json-table-leaf-text">{String(value)}</span>;
  return (
    <span className="json-table-leaf-text text-muted-foreground">
      {t('jsonTool.tablePreviewUnsupported')}
    </span>
  );
}

function columnPlanId(column: JsonTableColumnPlan): string {
  return column.kind === 'field' ? column.field : column.header;
}

function TableBody({ value, t }: { value: unknown; t: (key: string) => string }) {
  if (value === null || typeof value !== 'object') {
    return <div className="json-table-preview json-table-scalar">{scalarPreview(value, t)}</div>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return (
        <div className="json-table-preview json-table-empty">
          {t('jsonTool.tablePreviewEmptyArray')}
        </div>
      );
    }
    if (isObjectArray(value)) {
      return <JsonObjectArrayTable rows={value} tablePath="" stickyHeader />;
    }
    return (
      <ScrollArea className="json-table-preview" edgeOverlay>
        <JsonKeyValueTable value={value} path="" />
      </ScrollArea>
    );
  }
  if (Object.keys(value).length === 0) {
    return (
      <div className="json-table-preview json-table-empty">
        {t('jsonTool.tablePreviewEmptyObject')}
      </div>
    );
  }
  return (
    <ScrollArea className="json-table-preview" edgeOverlay>
      <JsonKeyValueTable value={value as Record<string, unknown>} path="" />
    </ScrollArea>
  );
}

function JsonTableColumnMenu({
  value,
  t,
}: {
  value: unknown;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const { layerStore } = useJsonTablePreviewContext();
  const rows = isObjectArray(value) ? value : null;
  if (!rows) return null;
  const layer = layerStore.getLayer('');
  const plan = planJsonTableColumns(rows, layer.flattenedFields);
  const columns = plan.map((p) => ({ id: columnPlanId(p), label: p.kind === 'field' ? p.field : p.header }));

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="json-table-columns-trigger shrink-0"
            aria-label={t('jsonTool.tableColumns')}
            title={t('jsonTool.tableColumns')}
          />
        }
      >
        <Columns weight="regular" className="size-4" />
        <span className="ml-1.5">{t('jsonTool.tableColumns')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-64">
        {columns.map((col) => (
          <DropdownMenuCheckboxItem
            key={col.id}
            checked={layer.columnVisibility[col.id] !== false}
            onCheckedChange={(checked) => {
              layerStore.updateLayer('', {
                columnVisibility: {
                  ...layer.columnVisibility,
                  [col.id]: checked === true,
                },
              });
            }}
          >
            {col.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function JsonTablePreview({
  value,
  t,
  active,
}: {
  value: unknown;
  t: (key: string, opts?: Record<string, unknown>) => string;
  active: boolean;
}) {
  const [expansion] = useState(createJsonTableExpansion);
  const [layerStore] = useState(createJsonTableLayerStore);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const rowIndexMap = useRef(new Map<string, Map<string, number>>());

  const [searchOptions, setSearchOptions] = useState<JsonTableSearchOptions>({
    search: '',
    caseSensitive: false,
    regexp: false,
    wholeWord: false,
  });
  const [currentIndex, setCurrentIndex] = useState(-1);
  const layerRevision = useSyncExternalStore(
    useCallback((listener: () => void) => layerStore.subscribe(listener), [layerStore]),
    () => layerStore.getRevision(),
  );

  const setSearchPatch = useCallback((patch: Partial<JsonTableSearchOptions>) => {
    setSearchOptions((current) => ({ ...current, ...patch }));
    setCurrentIndex(-1);
  }, []);

  const searchResult = useMemo(
    () =>
      searchJsonTablePreview(value, searchOptions, {
        t,
        timeForTable: (tablePath, fieldKey) =>
          layerStore.timeFormatForColumn(tablePath, fieldKey ?? '', fieldKey),
        flattenedForTable: (tablePath) => layerStore.flattenedFieldsForTable(tablePath),
      }),
    [value, searchOptions, t, layerStore, layerRevision],
  );

  const activeHit: JsonTableSearchHit | null =
    currentIndex >= 0 && currentIndex < searchResult.hits.length
      ? searchResult.hits[currentIndex]!
      : null;

  const registerRowIndex = useCallback((tablePath: string, rowId: string, rowIndex: number) => {
    const table = rowIndexMap.current.get(tablePath) ?? new Map();
    table.set(rowId, rowIndex);
    rowIndexMap.current.set(tablePath, table);
  }, []);

  const scrollElementIntoView = useCallback(
    (element: HTMLElement) => {
      if (!viewport) return;
      const viewRect = viewport.getBoundingClientRect();
      const elRect = element.getBoundingClientRect();
      const offsetTop =
        elRect.top - viewRect.top + viewport.scrollTop - viewport.clientHeight / 2 + elRect.height / 2;
      const offsetLeft =
        elRect.left - viewRect.left + viewport.scrollLeft - viewport.clientWidth / 2 + elRect.width / 2;
      viewport.scrollTo({
        top: Math.max(0, offsetTop),
        left: Math.max(0, offsetLeft),
        behavior: 'smooth',
      });
    },
    [viewport],
  );

  const scrollRowIntoView = useCallback(
    (tablePath: string, rowId: string) => {
      const selector = `[data-table-path="${CSS.escape(tablePath)}"] tr[data-row-index="${rowId}"]`;
      const el = viewport?.querySelector(selector) as HTMLElement | null;
      if (el) scrollElementIntoView(el);
    },
    [scrollElementIntoView, viewport],
  );

  const focusHit = useCallback(
    (hit: JsonTableSearchHit) => {
      for (const path of hit.expandPaths) expansion.ensureExpanded(path);
      requestAnimationFrame(() => {
        if (hit.keyPath) {
          const el = viewport?.querySelector(
            `[data-search-path="${CSS.escape(hit.keyPath)}"]`,
          ) as HTMLElement | null;
          if (el) scrollElementIntoView(el);
          return;
        }
        if (hit.rowIndex >= 0) scrollRowIntoView(hit.tablePath, String(hit.rowIndex));
      });
    },
    [expansion, scrollElementIntoView, scrollRowIntoView, viewport],
  );

  const goNext = useCallback(() => {
    if (searchResult.hits.length === 0) return;
    setCurrentIndex((i) => {
      const next = i < 0 ? 0 : (i + 1) % searchResult.hits.length;
      focusHit(searchResult.hits[next]!);
      return next;
    });
  }, [focusHit, searchResult.hits]);

  const goPrevious = useCallback(() => {
    if (searchResult.hits.length === 0) return;
    setCurrentIndex((i) => {
      const next =
        i < 0
          ? searchResult.hits.length - 1
          : (i - 1 + searchResult.hits.length) % searchResult.hits.length;
      focusHit(searchResult.hits[next]!);
      return next;
    });
  }, [focusHit, searchResult.hits]);

  const searchController: JsonTableSearchController = useMemo(
    () => ({
      options: searchOptions,
      setOptions: setSearchPatch,
      hits: searchResult.hits,
      capped: searchResult.capped,
      currentIndex,
      goNext,
      goPrevious,
    }),
    [
      currentIndex,
      goNext,
      goPrevious,
      searchOptions,
      searchResult.capped,
      searchResult.hits,
      setSearchPatch,
    ],
  );

  const ctxValue = useMemo(
    () => ({
      expansion,
      layerStore,
      search: searchController,
      viewport,
      registerRowIndex,
      scrollRowIntoView,
      scrollElementIntoView,
      activeHit,
      t,
    }),
    [
      activeHit,
      expansion,
      layerStore,
      registerRowIndex,
      scrollElementIntoView,
      scrollRowIntoView,
      searchController,
      t,
      viewport,
    ],
  );

  if (!active) return null;

  return (
    <JsonTablePreviewContext.Provider value={ctxValue}>
      <div className="json-table-shell flex h-full min-h-0 min-w-0 flex-col">
        <div className="flex min-w-0 items-stretch gap-2 border-b border-border px-2 py-1">
          <div className="min-w-0 flex-1">
            <JsonTableSearchBar t={t} controller={searchController} />
          </div>
          {isObjectArray(value) ? <JsonTableColumnMenu value={value} t={t} /> : null}
        </div>
        <ScrollArea
          className="json-table-scroll-host min-h-0 flex-1"
          edgeOverlay
          edgeOverlayTopClass="top-0"
          onViewport={setViewport}
        >
          <TableBody value={value} t={t} />
        </ScrollArea>
      </div>
    </JsonTablePreviewContext.Provider>
  );
}
