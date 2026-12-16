import { ArrowCounterClockwise, GearSix, Plus } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { FilterMenu, SearchField } from '../port-list-chrome';
import { ToolActionButton } from '../shared';
import { Button } from '../ui/button';
import type { SortState } from './forward-model';

type ForwardToolbarProps = {
  searchDraft: string;
  onSearchDraftChange: (value: string) => void;
  onSearch: (value: string) => void;
  directionFilter: string;
  onDirectionFilterChange: (value: string) => void;
  statusFilter: string;
  onStatusFilterChange: (value: string) => void;
  sourceFilter: string;
  onSourceFilterChange: (value: string) => void;
  sourceIDs: string[];
  sourceName: (id: string) => string;
  sort: SortState | null;
  onResetSort: () => void;
  onManageSources: () => void;
  onAddForward: () => void;
};

// 端口转发顶部工具栏：搜索、筛选、恢复默认顺序与管理/新建操作。
export function ForwardToolbar({
  searchDraft,
  onSearchDraftChange,
  onSearch,
  directionFilter,
  onDirectionFilterChange,
  statusFilter,
  onStatusFilterChange,
  sourceFilter,
  onSourceFilterChange,
  sourceIDs,
  sourceName,
  sort,
  onResetSort,
  onManageSources,
  onAddForward,
}: ForwardToolbarProps) {
  const { t } = useTranslation();

  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <SearchField
        id="forward-search"
        label={t('portTool.search')}
        placeholder={t('portTool.searchForwardsPlaceholder')}
        draft={searchDraft}
        onDraftChange={onSearchDraftChange}
        onSearch={onSearch}
      />
      <FilterMenu
        label={t('portTool.filters')}
        groups={[
          {
            key: 'direction',
            label: t('portTool.direction'),
            value: directionFilter,
            onChange: onDirectionFilterChange,
            options: [
              { value: 'all', label: t('portTool.allDirections') },
              { value: 'local', label: t('portTool.localForward') },
              { value: 'remote', label: t('portTool.remoteForward') },
            ],
          },
          {
            key: 'status',
            label: t('portTool.status'),
            value: statusFilter,
            onChange: onStatusFilterChange,
            options: [
              { value: 'all', label: t('portTool.allStatuses') },
              ...(['connecting', 'connected', 'reconnecting', 'failed'] as const).map(
                (status) => ({ value: status, label: t(`portTool.${status}`) }),
              ),
            ],
          },
          {
            key: 'source',
            label: t('portTool.source'),
            value: sourceFilter,
            onChange: onSourceFilterChange,
            options: [
              { value: 'all', label: t('portTool.allSources') },
              ...sourceIDs.map((id) => ({
                value: id,
                label: sourceName(id),
              })),
            ],
          },
        ]}
      />
      {sort !== null && (
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onResetSort}>
          <ArrowCounterClockwise weight="regular" data-icon="inline-start" size={14} />
          {t('portTool.defaultOrder')}
        </Button>
      )}
      <div className="ml-auto flex flex-none items-center gap-2">
        <ToolActionButton
          icon={GearSix}
          label={t('portTool.manageForwardSources')}
          onPress={onManageSources}
        />
        <ToolActionButton
          variant="primary"
          icon={Plus}
          label={t('portTool.add')}
          onPress={onAddForward}
        />
      </div>
    </div>
  );
}
