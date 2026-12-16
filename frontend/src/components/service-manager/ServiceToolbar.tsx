import { ArrowsClockwise, CaretDownIcon, ListBullets, Queue, X } from '@phosphor-icons/react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServiceTarget } from '../../../bindings/tinkerkit/models';
import {
  ToolActionButton,
  ToolHeaderField,
  ToolLayoutToolbar,
  ToolSearchField,
  toolHeaderControlClassName,
} from '../shared';
import { SourceCombobox } from '../SourceCombobox';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { STATUS_GROUPS, statusKey, targetLabel, type Runtime } from './model';

type ServiceToolbarProps = {
  targetLabelId: string;
  statusLabelId: string;
  targets: ServiceTarget[];
  targetID: string;
  onSelectTarget: (next: string | null) => void;
  onOpenManage: () => void;
  selectedTargetMissing: boolean;
  view: 'resource' | 'picked';
  statusFilter: Set<string>;
  onToggleStatus: (runtime: Runtime, status: string, checked: boolean) => void;
  onClearStatusFilter: () => void;
  searchDraft: string;
  onSearchDraftChange: (value: string) => void;
  onSearchSubmit: (value: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  pickedCount: number;
  onShowResources: () => void;
  onOpenPicked: () => void;
  loading: boolean;
  onCancelLoad: () => void;
  onRefresh: () => void;
  busy: string;
  onCancelAction: () => void;
  t: ReturnType<typeof useTranslation>['t'];
};

export function ServiceToolbar({
  targetLabelId,
  statusLabelId,
  targets,
  targetID,
  onSelectTarget,
  onOpenManage,
  selectedTargetMissing,
  view,
  statusFilter,
  onToggleStatus,
  onClearStatusFilter,
  searchDraft,
  onSearchDraftChange,
  onSearchSubmit,
  searchRef,
  pickedCount,
  onShowResources,
  onOpenPicked,
  loading,
  onCancelLoad,
  onRefresh,
  busy,
  onCancelAction,
  t,
}: ServiceToolbarProps) {
  return (
    <ToolLayoutToolbar
      left={
        <>
          <ToolHeaderField
            label={t('serviceManagerTool.target')}
            labelId={targetLabelId}
            className="max-[700px]:w-full"
          >
            <SourceCombobox
              label={t('serviceManagerTool.target')}
              labelId={targetLabelId}
              className={toolHeaderControlClassName}
              disabled={view === 'picked'}
              items={targets.map((item) => ({
                value: item.id,
                label: targetLabel(item, t),
              }))}
              value={targetID}
              onValueChange={onSelectTarget}
              manage={{ label: t('serviceManagerTool.manageTargets'), onClick: onOpenManage }}
            />
            {selectedTargetMissing ? (
              <Badge variant="destructive">{t('serviceManagerTool.sshProfileMissing')}</Badge>
            ) : null}
          </ToolHeaderField>
          <ToolHeaderField
            label={t('serviceManagerTool.status')}
            labelId={statusLabelId}
            className="max-[700px]:w-full"
          >
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    aria-labelledby={statusLabelId}
                    className={`${toolHeaderControlClassName} justify-between font-normal`}
                  />
                }
              >
                <span className="min-w-0 flex-1 truncate text-left">
                  {statusFilter.size === 0
                    ? t('serviceManagerTool.statusAll')
                    : t('serviceManagerTool.statusSelected', { count: statusFilter.size })}
                </span>
                <CaretDownIcon
                  className="pointer-events-none size-4 text-muted-foreground"
                  data-icon="inline-end"
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="no-scrollbar max-h-80 w-56 overflow-y-auto"
              >
                {STATUS_GROUPS.map((group) => (
                  <DropdownMenuGroup key={group.runtime}>
                    <DropdownMenuLabel>
                      {t(`serviceManagerTool.runtimes.${group.runtime}`)}
                    </DropdownMenuLabel>
                    {group.statuses.map((status) => (
                      <DropdownMenuCheckboxItem
                        key={statusKey(group.runtime, status)}
                        checked={statusFilter.has(statusKey(group.runtime, status))}
                        closeOnClick={false}
                        onCheckedChange={(checked) =>
                          onToggleStatus(group.runtime, status, checked === true)
                        }
                      >
                        {status}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuGroup>
                ))}
                {statusFilter.size > 0 ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={onClearStatusFilter}>
                      {t('serviceManagerTool.clearStatusFilter')}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </ToolHeaderField>
          <ToolSearchField
            id="service-manager-search"
            label={t('serviceManagerTool.search')}
            value={searchDraft}
            onValueChange={onSearchDraftChange}
            onSubmit={onSearchSubmit}
            placeholder={t('serviceManagerTool.searchPlaceholder')}
            className={toolHeaderControlClassName}
            inputRef={searchRef}
          />
        </>
      }
      right={
        <div className="flex items-center gap-2">
          <ToolActionButton
            variant="secondary"
            active={view === 'resource'}
            icon={ListBullets}
            label={t('serviceManagerTool.hosts')}
            onPress={onShowResources}
          />
          <ToolActionButton
            variant="secondary"
            active={view === 'picked'}
            icon={Queue}
            label={t('serviceManagerTool.picked')}
            onPress={onOpenPicked}
          >
            <Badge variant={pickedCount > 0 ? 'success' : 'secondary'}>{pickedCount}</Badge>
          </ToolActionButton>
          {loading ? (
            <ToolActionButton
              variant="secondary"
              solid
              icon={X}
              label={t('common.cancel')}
              onPress={onCancelLoad}
            />
          ) : (
            <ToolActionButton
              variant="secondary"
              solid
              label={t('serviceManagerTool.refresh')}
              leading={<ArrowsClockwise className="size-3.5" weight="regular" aria-hidden />}
              onPress={onRefresh}
            />
          )}
          {busy && !loading ? (
            <ToolActionButton
              variant="secondary"
              solid
              icon={X}
              label={t('common.cancel')}
              onPress={onCancelAction}
            />
          ) : null}
        </div>
      }
    />
  );
}
