import { ArrowClockwise, ListDashes, X } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import type { FileTask } from '../../../bindings/tinkerkit/internal/sshfile/models';
import { ToolActionButton, ToolLayoutFooter } from '../shared';
import { openTaskCenter } from '../TaskCenter';
import { Spinner } from '../ui/spinner';
import type { LoadingKind } from './model';
import { TaskProgressMeter } from './TaskProgressMeter';

type SshFilesFooterProps = {
  searchActive: boolean;
  entryCount: number;
  hasSearchResults: boolean;
  searching: boolean;
  loadingCanceled: LoadingKind | null;
  error: string;
  tasks: FileTask[];
  activeTasks: FileTask[];
  onCancelLoading: () => void;
  onReloadCurrentView: () => void;
};

/**
 * SSH 文件浏览器底部状态栏，展示条目计数、任务中心入口以及搜索执行状态。
 */
export function SshFilesFooter({
  searchActive,
  entryCount,
  hasSearchResults,
  searching,
  loadingCanceled,
  error,
  tasks,
  activeTasks,
  onCancelLoading,
  onReloadCurrentView,
}: SshFilesFooterProps) {
  const { t } = useTranslation();

  return (
    <ToolLayoutFooter>
      <div className="flex items-center justify-between gap-3 pt-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
          <span>
            {searchActive
              ? t('common.foundCount', { total: entryCount })
              : entryCount
                ? t('common.itemCount', { total: entryCount })
                : ''}
          </span>
          {activeTasks.length > 0 || tasks.length > 0 ? (
            <button
              type="button"
              className="inline-flex items-center gap-2 text-left text-muted-foreground hover:text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => openTaskCenter('ssh-files')}
              aria-label={t('sshFilesTool.tasksTitle')}
            >
              {activeTasks.length > 0 ? (
                <>
                  {activeTasks.length === 1 ? (
                    <TaskProgressMeter key={activeTasks[0].id} task={activeTasks[0]} compact />
                  ) : (
                    <span
                      className="relative h-1.5 w-20 animate-pulse overflow-hidden rounded-full bg-muted motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  )}
                  <span>{t('sshFilesTool.activeTasks', { count: activeTasks.length })}</span>
                </>
              ) : (
                <ListDashes size={14} weight="regular" aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>
        {hasSearchResults && (searching || loadingCanceled === 'search' || error) ? (
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span role={error ? 'alert' : 'status'} className="min-w-0 text-muted-foreground">
              {searching ? (
                <span className="inline-flex items-center gap-2">
                  <Spinner className="size-3" />
                  {t('sshFilesTool.searching')}
                </span>
              ) : error ? (
                <span className="break-words text-destructive">
                  {t('sshFilesTool.searchIncomplete')} {error}
                </span>
              ) : (
                t('sshFilesTool.searchCanceled')
              )}
            </span>
            <ToolActionButton
              variant="secondary"
              solid
              icon={searching ? X : ArrowClockwise}
              label={t(searching ? 'common.cancel' : 'sshFilesTool.refresh')}
              onPress={searching ? onCancelLoading : onReloadCurrentView}
            />
          </div>
        ) : null}
      </div>
    </ToolLayoutFooter>
  );
}
