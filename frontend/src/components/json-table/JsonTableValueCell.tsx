import { useCallback, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { formatJsonTimeValue } from '../../lib/json-time-format';
import { jsonTableCellDisplayText } from '../../lib/json-table-filter';
import { splitSearchHighlight } from '../../lib/json-table-search';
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

function ScalarDisplay({
  value,
  fieldKey,
  columnId,
  tablePath,
  rowIndex,
}: {
  value: unknown;
  fieldKey?: string;
  columnId?: string;
  tablePath: string;
  rowIndex?: number;
}) {
  const { layerStore, search, activeHit, t } = useJsonTablePreviewContext();
  const subscribe = useCallback(
    (listener: () => void) => layerStore.subscribeTable(tablePath, listener),
    [layerStore, tablePath],
  );
  const layer = useSyncExternalStore(subscribe, () => layerStore.getLayer(tablePath));
  const timeFormat = layerStore.timeFormatForColumn(tablePath, columnId ?? '', fieldKey);
  const formatted = formatJsonTimeValue(fieldKey, value, timeFormat);
  const displayText = jsonTableCellDisplayText(value, fieldKey, timeFormat, t);

  const isActiveHit =
    activeHit &&
    activeHit.tablePath === tablePath &&
    activeHit.rowIndex === rowIndex &&
    (activeHit.columnId === columnId ||
      (activeHit.fieldKey !== undefined && fieldKey !== undefined && activeHit.fieldKey === fieldKey));

  let body: ReactNode;
  if (value === null) {
    body = <span className="json-table-null">—</span>;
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

  if (
    isActiveHit &&
    activeHit.text === displayText &&
    search.options.search &&
    displayText
  ) {
    const parts = splitSearchHighlight(displayText, activeHit.matchFrom, activeHit.matchTo);
    body = (
      <span className="json-table-leaf-text">
        {parts.before}
        <mark className="json-table-search-mark rounded-sm bg-primary/25 px-0.5 text-inherit">
          {parts.match}
        </mark>
        {parts.after}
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
        title={leafTitle(value, formattedTime)}
        data-search-path={searchPathAttr ?? path}
      >
        <ScalarDisplay
          value={value}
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
    <TableCell className="json-table-collapsible" onClick={toggle} data-search-path={searchPathAttr ?? path}>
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
