import { CaretDown, CaretUp, CaretUpDown, Funnel } from '@phosphor-icons/react';
import type { Column } from '@tanstack/react-table';
import { JSON_TABLE_COLUMN_MIN_PX } from '../../lib/json-table-column-width';
import type { JsonTableColumnPlan } from '../../lib/json-table-pivot';
import { isJsonTableTimeFieldKey } from '../../lib/json-table-time-field';
import { JSON_TIME_FORMATS, type JsonTimeFormat } from '../../lib/json-time-format';
import { Button } from '../ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '../ui/context-menu';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '../ui/popover';
import { useJsonTablePreviewContext } from './json-table-context';
import {
  jsonTableColumnHasSettings,
  type JsonTableLayerSnapshot,
} from './json-table-layer-store';
import { JsonTableFilterValues } from './JsonTableFilterValues';
import { JSON_TABLE_COLUMN_RESIZE_STEP_PX } from './use-json-table-column-widths';

type JsonTableColumnMeta = {
  plan: JsonTableColumnPlan;
  fieldKey?: string;
};

type JsonTableColumnHeaderProps = {
  column: Column<Record<string, unknown>>;
  headerLabel: string;
  colIndex: number;
  rows: Record<string, unknown>[];
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  layerSnapshot: JsonTableLayerSnapshot;
  pivotableFields: ReadonlySet<string>;
  timeForColumn: (columnId: string, fieldKey: string | undefined) => JsonTimeFormat;
  applyLayerPatch: (patch: Partial<JsonTableLayerSnapshot>) => void;
  onToggleSort: (columnId: string, sortDirection: false | 'asc' | 'desc') => void;
  effectiveWidth: number;
  isManualWidth: boolean;
  onStartResize: (
    columnId: string,
    clientX: number,
    effectiveWidth: number,
    startedAsManual: boolean,
  ) => void;
  onMoveResize: (columnId: string, colIndex: number, clientX: number) => number | null;
  onFinishResize: (columnId: string) => boolean;
  onCancelResize: (columnId: string) => void;
  onResetWidth: (columnId: string) => void;
  onStepWidth: (columnId: string, width: number) => void;
};

/** 渲染表头右键菜单、筛选、排序按钮与列宽拖拽手柄。 */
export function JsonTableColumnHeader({
  column,
  headerLabel,
  colIndex,
  rows,
  menuOpen,
  onMenuOpenChange,
  layerSnapshot,
  pivotableFields,
  timeForColumn,
  applyLayerPatch,
  onToggleSort,
  effectiveWidth,
  isManualWidth,
  onStartResize,
  onMoveResize,
  onFinishResize,
  onCancelResize,
  onResetWidth,
  onStepWidth,
}: JsonTableColumnHeaderProps) {
  const { t } = useJsonTablePreviewContext();
  const columnId = column.id;
  const meta = column.columnDef.meta as JsonTableColumnMeta;
  const plan = meta.plan;
  const fieldKey = meta.fieldKey;
  const fieldName = plan.kind === 'field' ? plan.field : plan.arrayField;
  const isPivot = plan.kind === 'pivot';
  const flattenedFields = layerSnapshot.flattenedFields;
  const showDot = jsonTableColumnHasSettings(
    columnId,
    fieldKey,
    isPivot ? fieldName : undefined,
    layerSnapshot,
  );
  const sortDirection = column.getIsSorted();
  const SortIcon =
    sortDirection === 'asc' ? CaretUp : sortDirection === 'desc' ? CaretDown : CaretUpDown;
  const isFiltered = column.getIsFiltered();
  const filterTitle = t('jsonTool.tableFilterTitle', { column: headerLabel });
  const sortLabel = t('jsonTool.tableSortToggle', { column: headerLabel });

  return (
    <>
      <div className="json-table-header">
        <ContextMenu open={menuOpen} onOpenChange={onMenuOpenChange}>
          <ContextMenuTrigger
            className="inline-flex min-w-0 max-w-full items-center gap-1"
            tabIndex={0}
            role="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
                event.preventDefault();
                onMenuOpenChange(true);
              }
            }}
          >
            {showDot ? (
              <span
                className="json-table-col-dot size-1.5 shrink-0 rounded-full bg-primary"
                aria-hidden
              />
            ) : null}
            <span className="min-w-0 truncate" title={headerLabel}>
              {headerLabel}
            </span>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuGroup>
              <ContextMenuLabel>{headerLabel}</ContextMenuLabel>
            </ContextMenuGroup>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => {
                column.toggleVisibility(false);
              }}
            >
              {t('jsonTool.tableHideColumn')}
            </ContextMenuItem>
            {fieldKey && isJsonTableTimeFieldKey(fieldKey) ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger>{t('jsonTool.tableTimeFormat')}</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  <ContextMenuRadioGroup
                    value={timeForColumn(columnId, fieldKey)}
                    onValueChange={(value) => {
                      const formats = {
                        ...layerSnapshot.columnTimeFormats,
                        [columnId]: value as JsonTimeFormat,
                      };
                      applyLayerPatch({ columnTimeFormats: formats });
                    }}
                  >
                    {JSON_TIME_FORMATS.map((fmt) => (
                      <ContextMenuRadioItem key={fmt} value={fmt}>
                        {t(`jsonTool.timeFormats.${fmt}`)}
                      </ContextMenuRadioItem>
                    ))}
                  </ContextMenuRadioGroup>
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : null}
            {plan.kind === 'field' &&
            pivotableFields.has(plan.field) &&
            !flattenedFields.has(plan.field) ? (
              <ContextMenuItem
                onClick={() => {
                  const next = new Set(flattenedFields);
                  next.add(plan.field);
                  applyLayerPatch({ flattenedFields: next });
                }}
              >
                {t('jsonTool.tableFlattenPivot')}
              </ContextMenuItem>
            ) : null}
            {isPivot ? (
              <ContextMenuItem
                onClick={() => {
                  const next = new Set(flattenedFields);
                  next.delete(fieldName);
                  applyLayerPatch({ flattenedFields: next });
                }}
              >
                {t('jsonTool.tableUnflattenPivot')}
              </ContextMenuItem>
            ) : null}
          </ContextMenuContent>
        </ContextMenu>
        <div className="json-table-header-actions">
          <Popover>
            <PopoverTrigger
              render={<Button variant="ghost" size="icon-xs" />}
              aria-label={filterTitle}
              title={filterTitle}
              data-active={isFiltered || undefined}
            >
              <Funnel aria-hidden weight={isFiltered ? 'fill' : 'regular'} />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-(--available-height) max-w-(--available-width) overflow-hidden"
            >
              <PopoverTitle className="truncate" title={filterTitle}>
                {filterTitle}
              </PopoverTitle>
              <JsonTableFilterValues
                column={column}
                rows={rows}
                plan={plan}
                fieldKey={fieldKey}
                timeFormat={timeForColumn(columnId, fieldKey)}
              />
              <div className="flex items-center justify-between gap-2">
                <PopoverDescription className="text-xs">
                  {t('jsonTool.tableFilterHint')}
                </PopoverDescription>
                {isFiltered ? (
                  <Button variant="ghost" size="xs" onClick={() => column.setFilterValue(undefined)}>
                    {t('jsonTool.tableFilterClear')}
                  </Button>
                ) : null}
              </div>
            </PopoverContent>
          </Popover>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={sortLabel}
            title={sortLabel}
            data-active={Boolean(sortDirection) || undefined}
            onClick={() => onToggleSort(columnId, sortDirection)}
          >
            <SortIcon aria-hidden />
          </Button>
        </div>
      </div>
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={t('jsonTool.tableResizeColumn', { column: headerLabel })}
        title={t('jsonTool.tableResizeColumnReset', { column: headerLabel })}
        aria-valuenow={effectiveWidth}
        aria-valuemin={JSON_TABLE_COLUMN_MIN_PX}
        aria-keyshortcuts="ArrowLeft ArrowRight"
        tabIndex={0}
        className="json-table-col-resize"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          // 手柄捕获指针，但仍需阻止 WebKit 开始原生文本选区。
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          onStartResize(columnId, event.clientX, effectiveWidth, isManualWidth);
        }}
        onPointerMove={(event) => {
          const nextWidth = onMoveResize(columnId, colIndex, event.clientX);
          if (nextWidth != null) {
            event.currentTarget.setAttribute('aria-valuenow', String(nextWidth));
          }
        }}
        onPointerUp={(event) => {
          if (!onFinishResize(columnId)) return;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          onCancelResize(columnId);
        }}
        onLostPointerCapture={() => {
          onFinishResize(columnId);
        }}
        onDoubleClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onResetWidth(columnId);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta =
            event.key === 'ArrowRight'
              ? JSON_TABLE_COLUMN_RESIZE_STEP_PX
              : -JSON_TABLE_COLUMN_RESIZE_STEP_PX;
          onStepWidth(columnId, effectiveWidth + delta);
        }}
      />
    </>
  );
}
