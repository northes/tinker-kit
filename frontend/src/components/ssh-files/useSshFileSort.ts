import { useMemo, useState } from 'react';
import type { RemoteFileEntry } from '../../../bindings/tinkerkit/models';
import { timestampMillis, type FileSortKey, type SortDirection } from './model';

type UseSshFileSortOptions = {
  entries: RemoteFileEntry[];
  sizeValues: Record<string, number>;
  searchActive: boolean;
  searching: boolean;
  searchRevision: number;
  language: string;
};

/**
 * 管理普通浏览与搜索结果的文件列表排序状态与排序结果。
 */
export function useSshFileSort({
  entries,
  sizeValues,
  searchActive,
  searching,
  searchRevision,
  language,
}: UseSshFileSortOptions) {
  const [sortKey, setSortKey] = useState<FileSortKey>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [searchSort, setSearchSort] = useState<{
    revision: number;
    key: FileSortKey;
    direction: SortDirection;
  } | null>(null);

  const activeSearchSort = searchSort?.revision === searchRevision ? searchSort : null;
  const activeSortKey = searchActive ? (searching ? null : activeSearchSort?.key) : sortKey;
  const activeSortDirection = searchActive ? (activeSearchSort?.direction ?? 'asc') : sortDirection;

  const sortedEntries = useMemo(() => {
    // 搜索默认保持发现顺序，新结果始终追加；完成后才允许用户主动排序。
    if (!activeSortKey) return entries;
    const direction = activeSortDirection === 'asc' ? 1 : -1;
    return [...entries].sort((left, right) => {
      if (left.isDir !== right.isDir) return left.isDir ? -1 : 1;

      if (activeSortKey === 'name') {
        return (
          left.name.localeCompare(right.name, language, {
            sensitivity: 'base',
            numeric: true,
          }) * direction
        );
      }

      const leftValue =
        activeSortKey === 'size'
          ? left.isDir
            ? (sizeValues[left.path] ?? null)
            : left.size
          : timestampMillis(activeSortKey === 'modifiedAt' ? left.modifiedAt : left.createdAt);
      const rightValue =
        activeSortKey === 'size'
          ? right.isDir
            ? (sizeValues[right.path] ?? null)
            : right.size
          : timestampMillis(activeSortKey === 'modifiedAt' ? right.modifiedAt : right.createdAt);

      if (leftValue === null || rightValue === null) {
        if (leftValue === rightValue) return 0;
        return leftValue === null ? 1 : -1;
      }
      return (leftValue - rightValue) * direction;
    });
  }, [activeSortDirection, activeSortKey, entries, language, sizeValues]);

  const changeSort = (nextKey: FileSortKey) => {
    const direction = activeSortKey === nextKey && activeSortDirection === 'asc' ? 'desc' : 'asc';
    if (searchActive) {
      setSearchSort({ revision: searchRevision, key: nextKey, direction });
    } else {
      setSortKey(nextKey);
      setSortDirection(direction);
    }
  };

  return {
    activeSortKey,
    activeSortDirection,
    sortedEntries,
    changeSort,
  };
}
