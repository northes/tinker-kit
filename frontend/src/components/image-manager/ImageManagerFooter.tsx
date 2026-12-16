import { ListDashes } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { openTaskCenter } from '../TaskCenter';
import { ToolLayoutFooter } from '../shared';
import { formatBytes, formatCreatedAt } from './model';

type ImageManagerFooterProps = {
  search: string;
  filteredCount: number;
  totalCount: number;
  filteredTotalBytes: number;
  selectedCount: number;
  hasSnapshot: boolean;
  snapshotUpdatedAt: string;
  contentError: string;
  activeTasksCount: number;
  visibleTasksCount: number;
  taskProgress: number | null;
};

// 镜像管理工具底栏：条目统计、占用体积、缓存时间、错误信息与后台任务进度入口。
export function ImageManagerFooter({
  search,
  filteredCount,
  totalCount,
  filteredTotalBytes,
  selectedCount,
  hasSnapshot,
  snapshotUpdatedAt,
  contentError,
  activeTasksCount,
  visibleTasksCount,
  taskProgress,
}: ImageManagerFooterProps) {
  const { t, i18n } = useTranslation();

  return (
    <ToolLayoutFooter>
      <div className="flex items-center justify-between gap-3 pt-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
          {search.trim() ? (
            <span>{t('common.foundCount', { total: filteredCount })}</span>
          ) : totalCount > 0 ? (
            <span>{t('common.itemCount', { total: filteredCount })}</span>
          ) : null}
          <span>
            {t('imageManagerTool.filteredSize', {
              size:
                formatBytes(filteredTotalBytes, i18n.language) || t('imageManagerTool.emptyValue'),
            })}
          </span>
          {selectedCount > 0 ? (
            <span>{t('imageManagerTool.selectedCount', { count: selectedCount })}</span>
          ) : null}
          {hasSnapshot ? (
            <span title={snapshotUpdatedAt || undefined}>
              {snapshotUpdatedAt
                ? t('imageManagerTool.snapshotUpdatedAt', {
                    time: formatCreatedAt(snapshotUpdatedAt, i18n.language),
                  })
                : t('imageManagerTool.snapshotCached')}
            </span>
          ) : null}
          {hasSnapshot && contentError ? (
            <span className="text-destructive">{contentError}</span>
          ) : null}
          {activeTasksCount > 0 || visibleTasksCount > 0 ? (
            <button
              type="button"
              className="inline-flex items-center gap-2 text-left text-muted-foreground hover:text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => openTaskCenter('image-manager')}
              aria-label={t('imageManagerTool.backgroundTasks')}
            >
              {activeTasksCount > 0 ? (
                <>
                  <span
                    className={`relative h-1.5 w-20 overflow-hidden rounded-full bg-muted ${taskProgress === null ? 'animate-pulse motion-reduce:animate-none' : ''}`}
                    aria-hidden="true"
                  >
                    <span
                      className="absolute inset-y-0 left-0 rounded-full bg-primary"
                      style={{ width: `${taskProgress ?? 0}%` }}
                    />
                  </span>
                  <span>
                    {t('imageManagerTool.backgroundTasksCount', { count: activeTasksCount })}
                  </span>
                </>
              ) : (
                <ListDashes size={14} weight="regular" aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>
      </div>
    </ToolLayoutFooter>
  );
}
