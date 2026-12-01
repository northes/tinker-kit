import { jsonTableChildPath } from '../../lib/json-table-expansion';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '../ui/table';
import { JsonTableValueCell } from './JsonTableValueCell';

export function JsonKeyValueTable({
  value,
  path,
  depth = 0,
}: {
  value: Record<string, unknown> | unknown[];
  path: string;
  depth?: number;
}) {
  const entries = Array.isArray(value)
    ? value.map((item, i) => [String(i), item] as const)
    : Object.entries(value);

  return (
    <Table containerClassName="overflow-x-visible" className="json-table-key-value">
      <TableBody>
        {entries.map(([key, item], index) => (
          <TableRow
            key={key}
            className={
              index % 2 === 1
                ? '[&:not(:hover)>:is(td,th)]:bg-muted/30 [&:not(:hover)>:first-child]:rounded-l-md [&:not(:hover)>:last-child]:rounded-r-md'
                : undefined
            }
          >
            <TableHead className="json-table-key">{key}</TableHead>
            <JsonTableValueCell
              value={item}
              path={jsonTableChildPath(path, key)}
              depth={depth}
              fieldKey={Array.isArray(value) ? undefined : key}
              tablePath=""
            />
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
