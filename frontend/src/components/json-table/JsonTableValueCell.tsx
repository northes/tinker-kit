import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { formatJsonTimeValue } from '../../lib/json-time-format';
import { jsonTableCellDisplayText } from '../../lib/json-table-filter';
import { jsonTableSearchHitCellKey, splitSearchHighlights } from '../../lib/json-table-search';
import { Button } from '../ui/button';
import { TableCell } from '../ui/table';
import { useJsonTablePreviewContext } from './json-table-context';
import { JsonObjectArrayTable } from './JsonObjectArrayTable';
import { JsonKeyValueTable } from './JsonKeyValueTable';

const isContainer = (value: unknown): value is Record<string, unknown> | unknown[] =>
  value !== null && typeof value === 'object';

const isObjectArray = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item));

function leafTitle(value: unknown, formatted: string | null): string | undefined {
  if (formatted !== null) return String(value);
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return undefined;
}

/** 与未搜索时同一套类型着色，高亮重建内容时不能丢掉。 */
function leafTypeClass(value: unknown, formatted: string | null): string {
  if (value === null) return 'json-table-null';
  if (formatted !== null) return '';
  if (typeof value === 'string') return 'json-table-string';
  if (typeof value === 'boolean') return 'json-table-boolean';
  if (typeof value === 'number') return 'json-table-number';
  return 'text-muted-foreground';
}

/** 把当前命中（还没跳转时取第一处）滚进 44ch 可见区，不改叶子宽度。 */
function alignLeafSearchHit(root: HTMLElement) {
  const mark =
    root.querySelector<HTMLElement>('.json-table-search-mark.is-active') ??
    root.querySelector<HTMLElement>('.json-table-search-mark');
  if (!mark || root.clientWidth === 0) return;
  const rootRect = root.getBoundingClientRect();
  const markRect = mark.getBoundingClientRect();
  const visible =
    markRect.left >= rootRect.left - 0.5 && markRect.right <= rootRect.right + 0.5;
  if (!visible) root.scrollLeft += markRect.left - rootRect.left;
}

function ScalarDisplay({
  value,
  path,
  fieldKey,
  columnId,
  tablePath,
  rowIndex,
}: {
  value: unknown;
  path: string;
  fieldKey?: string;
  columnId?: string;
  tablePath: string;
  rowIndex?: number;
}) {
  const { layerStore, searchHitRanges, t } = useJsonTablePreviewContext();
  const subscribe = useCallback(
    (listener: () => void) => layerStore.subscribeTable(tablePath, listener),
    [layerStore, tablePath],
  );
  useSyncExternalStore(subscribe, () => layerStore.getLayer(tablePath));
  const timeFormat = layerStore.timeFormatForColumn(tablePath, columnId ?? '', fieldKey);
  const formatted = formatJsonTimeValue(fieldKey, value, timeFormat);
  const displayText = jsonTableCellDisplayText(value, fieldKey, timeFormat, t);

  let body: ReactNode;
  if (value === null) {
    body = <span className="json-table-null json-table-leaf-text">—</span>;
  } else if (formatted !== null) {
    body = <span className="json-table-leaf-text">{formatted}</span>;
  } else if (typeof value === 'string') {
    body = <span className="json-table-string json-table-leaf-text">{value}</span>;
  } else if (typeof value === 'boolean') {
    body = (
      <span className="json-table-boolean json-table-leaf-text">{String(value)}</span>
    );
  } else if (typeof value === 'number') {
    body = <span className="json-table-number json-table-leaf-text">{String(value)}</span>;
  } else {
    body = (
      <span className="json-table-leaf-text text-muted-foreground">
        {t('jsonTool.tablePreviewUnsupported')}
      </span>
    );
  }

  const hitRanges = searchHitRanges(
    jsonTableSearchHitCellKey({
      tablePath,
      rowIndex: rowIndex ?? -1,
      columnId,
      cellPath: path,
    }),
  );
  const leafRef = useRef<HTMLSpanElement>(null);
  const hitKey = hitRanges
    .map((range) => `${range.from}-${range.to}-${range.active ? 1 : 0}`)
    .join('|');
  useLayoutEffect(() => {
    const root = leafRef.current;
    if (!root) return;
    alignLeafSearchHit(root);
  }, [hitKey, displayText]);

  if (hitRanges.length > 0 && displayText) {
    const segments = splitSearchHighlights(displayText, hitRanges);
    const typeClass = leafTypeClass(value, formatted);
    body = (
      <span
        ref={leafRef}
        className={`json-table-leaf-text json-table-leaf-hit${typeClass ? ` ${typeClass}` : ''}`}
      >
        {segments.map((segment, index) =>
          segment.match ? (
            <mark
              key={index}
              className={
                segment.active
                  ? 'json-table-search-mark is-active rounded-sm bg-primary/35 px-0.5 text-inherit'
                  : 'json-table-search-mark rounded-sm bg-primary/15 px-0.5 text-inherit'
              }
            >
              {segment.text}
            </mark>
          ) : (
            <span key={index}>{segment.text}</span>
          ),
        )}
      </span>
    );
  }

  return <>{body}</>;
}

function stopToggle(event: MouseEvent) {
  event.stopPropagation();
}

export function JsonTableValueCell({
  value,
  path,
  fieldKey,
  numeric,
  columnId,
  tablePath,
  depth = 0,
  rowIndex,
  columnWidthStyle,
  'data-search-path': searchPathAttr,
}: {
  value: unknown;
  path: string;
  fieldKey?: string;
  numeric?: boolean;
  columnId?: string;
  tablePath: string;
  depth?: number;
  rowIndex?: number;
  columnWidthStyle?: CSSProperties;
  'data-search-path'?: string;
}) {
  const { expansion, layerStore, t } = useJsonTablePreviewContext();
  const subscribe = useCallback(
    (listener: () => void) => expansion.subscribe(path, listener),
    [expansion, path],
  );
  const expanded = useSyncExternalStore(subscribe, () => expansion.isExpanded(path));
  const timeFormat = layerStore.timeFormatForColumn(tablePath, columnId ?? '', fieldKey);
  const formattedTime = !isContainer(value) ? formatJsonTimeValue(fieldKey, value, timeFormat) : null;

  if (!isContainer(value)) {
    return (
      <TableCell
        className={numeric && formattedTime === null ? 'is-numeric' : undefined}
        style={columnWidthStyle}
        title={leafTitle(value, formattedTime)}
        data-search-path={searchPathAttr ?? path}
      >
        <ScalarDisplay
          value={value}
          path={searchPathAttr ?? path}
          fieldKey={fieldKey}
          columnId={columnId}
          tablePath={tablePath}
          rowIndex={rowIndex}
        />
      </TableCell>
    );
  }

  const isArray = Array.isArray(value);
  const size = isArray ? value.length : Object.keys(value as Record<string, unknown>).length;
  const label = isArray
    ? `[${size} ${t('jsonTool.tablePreviewItems')}]`
    : `{${size} ${t('jsonTool.tablePreviewKeys')}}`;

  const toggle = (event: MouseEvent) => {
    stopToggle(event);
    expansion.toggle(path);
  };

  return (
    <TableCell
      className="json-table-collapsible"
      style={columnWidthStyle}
      onClick={toggle}
      data-search-path={searchPathAttr ?? path}
    >
      <div className="json-table-nested">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="mr-1 align-middle"
          aria-label={expanded ? t('jsonTool.tablePreviewCollapse') : t('jsonTool.tablePreviewExpand')}
          title={expanded ? t('jsonTool.tablePreviewCollapse') : t('jsonTool.tablePreviewExpand')}
          onClick={toggle}
        >
          {expanded ? <CaretDown weight="regular" /> : <CaretRight weight="regular" />}
        </Button>
        <span className="json-table-container-label">{label}</span>
        {expanded && size > 0 ? (
          <div className="json-table-child" onClick={stopToggle}>
            {isArray && isObjectArray(value) ? (
              <JsonObjectArrayTable rows={value} tablePath={path} stickyHeader={false} nested />
            ) : (
              <JsonKeyValueTable value={value} path={path} depth={depth + 1} />
            )}
          </div>
        ) : null}
      </div>
    </TableCell>
  );
}
