import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Columns } from '@phosphor-icons/react';
import { createJsonTableExpansion, jsonTableExpandPathFrame } from '../lib/json-table-expansion';
import {
  jsonTableSearchHitCellKey,
  searchJsonTablePreview,
  type JsonTableSearchContext,
  type JsonTableSearchHit,
  type JsonTableSearchOptions,
} from '../lib/json-table-search';
import { applyDiscreteMouseWheel } from '../lib/json-table-mouse-wheel';
import { createJsonTableLayerStore } from './json-table/json-table-layer-store';
import {
  JsonTablePreviewContext,
  type JsonTableSearchHitRange,
} from './json-table/json-table-context';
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
    return <JsonKeyValueTable value={value} path="" />;
  }
  if (Object.keys(value).length === 0) {
    return (
      <div className="json-table-preview json-table-empty">
        {t('jsonTool.tablePreviewEmptyObject')}
      </div>
    );
  }
  return <JsonKeyValueTable value={value as Record<string, unknown>} path="" />;
}

function JsonTableColumnMenu({
  value,
  t,
  triggerRef,
}: {
  value: unknown;
  t: (key: string, opts?: Record<string, unknown>) => string;
  triggerRef?: RefObject<HTMLButtonElement | null>;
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
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="json-table-columns-trigger shrink-0"
            aria-label={t('jsonTool.tableColumns')}
            title={t('jsonTool.tableColumns')}
          />
        }
      >
        <Columns weight="regular" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-64">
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
  columnMenuHost,
}: {
  value: unknown;
  t: (key: string, opts?: Record<string, unknown>) => string;
  active: boolean;
  // 主输入区把列菜单挂到标题行；不传则仍浮在表格层右上角。
  columnMenuHost?: RefObject<HTMLElement | null>;
}) {
  const [expansion] = useState(createJsonTableExpansion);
  const [layerStore] = useState(createJsonTableLayerStore);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const tableScrollers = useRef(new Map<string, (rowIndex: number) => void>());
  const shellRef = useRef<HTMLDivElement>(null);
  const columnsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);
  // 插槽节点要等父级提交后才有，记下来再渲染一次才能 portal。
  const [columnMenuHostNode, setColumnMenuHostNode] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setColumnMenuHostNode(columnMenuHost?.current ?? null);
  }, [columnMenuHost]);
  const pendingSearchFocus = useRef(false);
  // 关闭会卸掉输入框，blur 会把草稿写回。置位后丢掉非空回写。
  const closingSearchRef = useRef(false);
  // 点表格单元格后焦点常落到 body；用它区分当前要响应 ⌘F 的预览实例。
  const lastPointerInShell = useRef(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      applyDiscreteMouseWheel(viewport, event);
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [viewport]);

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

  const searchContext = useMemo<JsonTableSearchContext>(
    () => ({
      t,
      timeForTable: (tablePath, fieldKey) =>
        layerStore.timeFormatForColumn(tablePath, fieldKey ?? '', fieldKey),
      timeForColumn: (tablePath, columnId, fieldKey) =>
        layerStore.timeFormatForColumn(tablePath, columnId, fieldKey),
      flattenedForTable: (tablePath) => layerStore.flattenedFieldsForTable(tablePath),
      layerForTable: (tablePath) => {
        const layer = layerStore.getLayer(tablePath);
        return {
          sorting: layer.sorting,
          columnFilters: layer.columnFilters,
          columnVisibility: layer.columnVisibility,
        };
      },
    }),
    [layerRevision, layerStore, t],
  );

  const setSearchPatch = useCallback(
    (patch: Partial<JsonTableSearchOptions>) => {
      if (closingSearchRef.current && patch.search !== undefined && patch.search !== '') return;
      const next = { ...searchOptions, ...patch };
      if (
        next.search === searchOptions.search &&
        next.caseSensitive === searchOptions.caseSensitive &&
        next.regexp === searchOptions.regexp &&
        next.wholeWord === searchOptions.wholeWord
      ) {
        return;
      }
      setSearchOptions(next);
      setCurrentIndex(-1);
    },
    [searchOptions],
  );

  const searchResult = useMemo(
    () => searchJsonTablePreview(value, searchOptions, searchContext),
    [searchContext, searchOptions, value],
  );

  const hitRanges = useMemo(() => {
    const ranges = new Map<string, JsonTableSearchHitRange[]>();
    searchResult.hits.forEach((hit, index) => {
      const key = jsonTableSearchHitCellKey(hit);
      const range: JsonTableSearchHitRange = {
        from: hit.matchFrom,
        to: hit.matchTo,
        active: index === currentIndex,
      };
      const existing = ranges.get(key);
      if (existing) existing.push(range);
      else ranges.set(key, [range]);
    });
    return ranges;
  }, [currentIndex, searchResult.hits]);

  const searchHitRanges = useCallback(
    (key: string) => hitRanges.get(key) ?? [],
    [hitRanges],
  );

  const registerTableScroller = useCallback(
    (tablePath: string, scrollToRow: (rowIndex: number) => void) => {
      tableScrollers.current.set(tablePath, scrollToRow);
      return () => {
        if (tableScrollers.current.get(tablePath) === scrollToRow) {
          tableScrollers.current.delete(tablePath);
        }
      };
    },
    [],
  );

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

  const focusHit = useCallback(
    (hit: JsonTableSearchHit) => {
      for (const path of hit.expandPaths) expansion.ensureExpanded(path);
      const frames: { tablePath: string; rowIndex: number }[] = [];
      const seen = new Set<string>();
      const pushFrame = (tablePath: string, rowIndex: number) => {
        if (rowIndex < 0) return;
        const key = tablePath + "\0" + String(rowIndex);
        if (seen.has(key)) return;
        seen.add(key);
        frames.push({ tablePath, rowIndex });
      };
      for (const path of hit.expandPaths) {
        const frame = jsonTableExpandPathFrame(path);
        if (frame) pushFrame(frame.tablePath, frame.rowIndex);
      }
      pushFrame(hit.tablePath, hit.rowIndex);
      const selector = '[data-search-path="' + CSS.escape(hit.cellPath) + '"]';
      let attempts = 0;
      const reveal = () => {
        for (const frame of frames) tableScrollers.current.get(frame.tablePath)?.(frame.rowIndex);
        const element = viewport?.querySelector(selector);
        if (element instanceof HTMLElement) {
          scrollElementIntoView(element);
          return;
        }
        attempts += 1;
        if (attempts < 8) requestAnimationFrame(reveal);
      };
      requestAnimationFrame(reveal);
    },
    [expansion, scrollElementIntoView, viewport],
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

  const prepareNavigation = useCallback(
    (direction: 'next' | 'prev', patch?: Partial<JsonTableSearchOptions>) => {
      const nextOptions = { ...searchOptions, ...patch };
      const changed =
        nextOptions.search !== searchOptions.search ||
        nextOptions.caseSensitive !== searchOptions.caseSensitive ||
        nextOptions.regexp !== searchOptions.regexp ||
        nextOptions.wholeWord !== searchOptions.wholeWord;
      if (!changed) {
        if (direction === 'next') goNext();
        else goPrevious();
        return;
      }
      const result = searchJsonTablePreview(value, nextOptions, searchContext);
      setSearchOptions(nextOptions);
      if (result.hits.length === 0) {
        setCurrentIndex(-1);
        return;
      }
      const index = direction === 'next' ? 0 : result.hits.length - 1;
      setCurrentIndex(index);
      focusHit(result.hits[index]!);
    },
    [focusHit, goNext, goPrevious, searchContext, searchOptions, value],
  );

  const searchController: JsonTableSearchController = useMemo(
    () => ({
      options: searchOptions,
      setOptions: setSearchPatch,
      hits: searchResult.hits,
      capped: searchResult.capped,
      currentIndex,
      goNext,
      goPrevious,
      prepareNavigation,
    }),
    [
      currentIndex,
      goNext,
      goPrevious,
      prepareNavigation,
      searchOptions,
      searchResult.capped,
      searchResult.hits,
      setSearchPatch,
    ],
  );

  const openSearch = useCallback(() => {
    closingSearchRef.current = false;
    setSearchOpen(true);
  }, []);

  const closeSearch = useCallback(() => {
    closingSearchRef.current = true;
    pendingSearchFocus.current = true;
    setSearchOpen(false);
    setSearchPatch({ search: '' });
  }, [setSearchPatch]);

  useEffect(() => {
    if (!searchOpen) return;
    const input = searchPanelRef.current?.querySelector('input');
    if (!(input instanceof HTMLInputElement)) return;
    input.focus();
    input.select();
  }, [searchOpen]);

  useEffect(() => {
    if (searchOpen || !pendingSearchFocus.current) return;
    pendingSearchFocus.current = false;
    // 列按钮可能 portal 到标题行，不在 shell 里；用 trigger ref 覆盖两种挂载。没有列按钮就停在表格 shell。
    const columnsTrigger = columnsTriggerRef.current;
    if (columnsTrigger) columnsTrigger.focus();
    else shellRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (active) return;
    closingSearchRef.current = true;
    setSearchOpen(false);
    setSearchPatch({ search: '' });
  }, [active, setSearchPatch]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || !active) return;
    const onPointerDown = (event: PointerEvent) => {
      lastPointerInShell.current = shell.contains(event.target as Node);
    };
    shell.addEventListener('pointerdown', onPointerDown, true);
    return () => shell.removeEventListener('pointerdown', onPointerDown, true);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    // 捕获阶段先于被遮住的 CodeMirror。只接管本 pane；点过本表格后 body 焦点也可打开。
    const onKeyDown = (event: KeyboardEvent) => {
      const shell = shellRef.current;
      const pane = shell?.closest('.json-pane-editor');
      if (!shell || !pane) return;
      const activeEl = document.activeElement;
      const inPane = activeEl instanceof Node && pane.contains(activeEl);
      const onBody = activeEl === document.body;
      if (event.key === 'Escape') {
        if (!searchOpen) return;
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
        return;
      }
      const findShortcut =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'f';
      if (!findShortcut) return;
      const targetThisPreview =
        inPane || (onBody && lastPointerInShell.current) || shell.contains(activeEl);
      if (!targetThisPreview) return;
      event.preventDefault();
      event.stopPropagation();
      openSearch();
      const input = searchPanelRef.current?.querySelector('input');
      if (input instanceof HTMLInputElement) {
        input.focus();
        input.select();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, closeSearch, openSearch, searchOpen]);

  const ctxValue = useMemo(
    () => ({
      expansion,
      layerStore,
      search: searchController,
      viewport,
      registerTableScroller,
      searchHitRanges,
      t,
    }),
    [expansion, layerStore, registerTableScroller, searchController, searchHitRanges, t, viewport],
  );

  if (!active) {
    closingSearchRef.current = true;
    return null;
  }

  const showColumnMenu = isObjectArray(value);
  const columnMenu = showColumnMenu ? (
    <JsonTableColumnMenu value={value} t={t} triggerRef={columnsTriggerRef} />
  ) : null;
  // 列按钮在表格层内时要同时让开它和切换按钮；挂到标题行后浮层只避开切换按钮。
  const columnMenuInOverlay = showColumnMenu && !columnMenuHostNode;

  return (
    <JsonTablePreviewContext.Provider value={ctxValue}>
      <div
        ref={shellRef}
        tabIndex={-1}
        className="json-table-shell relative flex h-full min-h-0 min-w-0 flex-col outline-none"
      >
        <ScrollArea
          className="json-table-scroll-host min-h-0 flex-1"
          edgeOverlay
          edgeOverlayTopClass="top-0"
          onViewport={setViewport}
        >
          <TableBody value={value} t={t} />
        </ScrollArea>
        {columnMenuInOverlay ? (
          <div className="absolute top-2 right-11 z-30">{columnMenu}</div>
        ) : null}
        {searchOpen ? (
          <div
            ref={searchPanelRef}
            className={`pointer-events-auto absolute top-2 z-30 w-[26rem] min-w-0 overflow-x-auto rounded-[var(--radius)] border border-border bg-popover text-popover-foreground shadow-md ${
              columnMenuInOverlay
                ? 'right-20 max-w-[calc(100%-5.75rem)]'
                : 'right-11 max-w-[calc(100%-3.5rem)]'
            }`}
          >
            <JsonTableSearchBar t={t} controller={searchController} onClose={closeSearch} />
          </div>
        ) : null}
      </div>
      {showColumnMenu && columnMenuHostNode ? createPortal(columnMenu, columnMenuHostNode) : null}
    </JsonTablePreviewContext.Provider>
  );
}
