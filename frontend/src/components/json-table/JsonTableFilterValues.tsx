import type { Column } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import {
  collectJsonTableDisplayValues,
  collectJsonTableValueCounts,
  type JsonTableValueFilter,
} from '../../lib/json-table-filter';
import { getJsonTableCellValue, type JsonTableColumnPlan } from '../../lib/json-table-pivot';
import type { JsonTimeFormat } from '../../lib/json-time-format';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { ScrollArea } from '../ui/scroll-area';
import { useJsonTablePreviewContext } from './json-table-context';

type JsonTableFilterValuesProps = {
  column: Column<Record<string, unknown>>;
  rows: Record<string, unknown>[];
  plan: JsonTableColumnPlan;
  fieldKey: string | undefined;
  timeFormat: JsonTimeFormat;
};

/** 渲染单列的筛选值搜索与多选计数列表。 */
export function JsonTableFilterValues({
  column,
  rows,
  plan,
  fieldKey,
  timeFormat,
}: JsonTableFilterValuesProps) {
  const { t } = useJsonTablePreviewContext();
  const [search, setSearch] = useState('');
  const searchLabel = t('jsonTool.tableFilterSearch');
  const emptyLabel = t('jsonTool.tableFilterEmptyValue');
  const query = search.trim().toLocaleLowerCase();
  const filter = column.getFilterValue() as JsonTableValueFilter | undefined;
  const selectedValues = new Set(filter?.kind === 'values' ? filter.values : []);
  const { displayValues, distinctValues } = useMemo(() => {
    const displayValues = collectJsonTableDisplayValues(
      rows.map((row) => getJsonTableCellValue(row, plan)),
      fieldKey,
      timeFormat,
      t,
    );
    const distinctValues = [...new Set(displayValues)].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'accent' }),
    );
    return { displayValues, distinctValues };
  }, [rows, plan, fieldKey, timeFormat, t]);

  // TanStack 已计算各列的匹配结果，列级候选行会忽略本列筛选。
  const facetedRows = column.getFacetedRowModel().rows;
  const totals = useMemo(() => {
    const counts = collectJsonTableValueCounts(
      displayValues,
      facetedRows.map((row) => row.index),
    );
    return new Map(counts.map(({ value, total }) => [value, total]));
  }, [displayValues, facetedRows]);
  const choices = useMemo(
    () => {
      if (!query) return distinctValues;
      return distinctValues.filter((value) =>
        (value || emptyLabel).toLocaleLowerCase().includes(query),
      );
    },
    [distinctValues, emptyLabel, query],
  );

  return (
    <>
      <Input
        type="search"
        value={search}
        aria-label={searchLabel}
        placeholder={searchLabel}
        className="h-7 text-xs"
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="json-table-filter-row mx-1 rounded-md bg-muted/50 text-xs text-muted-foreground">
        <span>{t('jsonTool.tableFilterValue')}</span>
        <span>{t('jsonTool.tableFilterCount')}</span>
      </div>
      {choices.length > 0 ? (
        <ScrollArea className="json-table-filter-list" options={{ overflow: { x: 'hidden' } }}>
          {choices.map((value) => {
            const label = value || emptyLabel;
            return (
              <label
                key={value}
                className="json-table-filter-row rounded-md text-xs even:bg-muted/30 hover:bg-muted/50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Checkbox
                    aria-label={label}
                    checked={selectedValues.has(value)}
                    onCheckedChange={(checked) => {
                      column.setFilterValue((previous: JsonTableValueFilter | undefined) => {
                        const values = new Set(previous?.kind === 'values' ? previous.values : []);
                        if (checked) values.add(value);
                        else values.delete(value);
                        return values.size > 0 ? { kind: 'values', values: [...values] } : undefined;
                      });
                    }}
                  />
                  <span className="truncate font-mono" title={label}>
                    {label}
                  </span>
                </span>
                <span className="tabular-nums text-muted-foreground">{totals.get(value) ?? 0}</span>
              </label>
            );
          })}
        </ScrollArea>
      ) : (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {t('jsonTool.tableFilterNoResults')}
        </p>
      )}
    </>
  );
}
