import { Cube, DesktopTower, Queue, Trash } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import type {
  ServiceInventory,
  ServiceTarget,
} from '../../../bindings/tinkerkit/models';
import type { ServiceResourceRef } from '../../../bindings/tinkerkit/internal/servicemanager/models';
import { ToolEmptyState } from '../shared';
import { Button } from '../ui/button';
import { ScrollArea } from '../ui/scroll-area';
import {
  PICKED_SELECTION,
  resourceKey,
  targetLabel,
  type PickedMember,
  type Selection,
} from './model';
import { ResourceList } from './ResourceList';
import { RuntimeError } from './ResourcePanel';

type PickedResourceListProps = {
  pickedMembers: PickedMember[];
  pickedTargetIDs: string[];
  pickedMemberKeys: Set<string>;
  pickedInventories: Record<string, ServiceInventory>;
  pickedErrors: Record<string, string>;
  targets: ServiceTarget[];
  statusFilter: Set<string>;
  search: string;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  onAction: (targetID: string, resource: ServiceResourceRef, action: string) => void;
  onPickChange: (targetID: string, resource: ServiceResourceRef) => void;
  onUnpickAll: () => void;
  busy: string;
  t: ReturnType<typeof useTranslation>['t'];
};

export function PickedResourceList({
  pickedMembers,
  pickedTargetIDs,
  pickedMemberKeys,
  pickedInventories,
  pickedErrors,
  targets,
  statusFilter,
  search,
  selection,
  onSelect,
  onAction,
  onPickChange,
  onUnpickAll,
  busy,
  t,
}: PickedResourceListProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className={`flex h-10 flex-none items-center justify-between gap-2 border-b px-3 hover:bg-muted/50 ${selection?.kind === 'picked' ? 'bg-muted' : ''}`}
      >
        <button
          type="button"
          aria-pressed={selection?.kind === 'picked'}
          className="-ml-3 flex h-10 min-w-0 flex-1 items-center gap-2 px-3 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => onSelect(PICKED_SELECTION)}
        >
          <Queue className="size-4 flex-none text-muted-foreground" weight="regular" />
          <span className="font-medium">{t('serviceManagerTool.picked')}</span>
          <span className="truncate text-[10px] text-muted-foreground">
            {t('serviceManagerTool.pickedCount', {
              total: pickedMembers.length,
            })}
          </span>
        </button>
        {pickedMembers.length ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className="flex-none text-muted-foreground hover:text-destructive"
            aria-label={t('serviceManagerTool.unpickAll')}
            title={t('serviceManagerTool.unpickAll')}
            onClick={onUnpickAll}
          >
            <Trash weight="regular" />
          </Button>
        ) : null}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {pickedMembers.length ? (
          pickedTargetIDs.map((hostID) => {
            const host = targets.find((item) => item.id === hostID);
            const hostLabel = host
              ? targetLabel(host, t)
              : t('serviceManagerTool.targetUnavailable');
            const hostMembers = pickedMembers.filter((member) => member.targetID === hostID);
            return (
              <div key={hostID}>
                <button
                  type="button"
                  aria-pressed={selection?.kind === 'host' && selection.targetID === hostID}
                  className={`flex h-9 w-full min-w-0 items-center gap-2 border-b px-3 text-left text-xs font-medium hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selection?.kind === 'host' && selection.targetID === hostID ? 'bg-muted text-foreground' : 'text-foreground'}`}
                  onClick={() => {
                    onSelect({
                      targetID: hostID,
                      resource: {
                        runtime: 'host',
                        id: hostID,
                        name: hostLabel,
                      },
                      kind: 'host',
                    });
                  }}
                >
                  <DesktopTower
                    className="size-4 flex-none text-muted-foreground"
                    weight="regular"
                  />
                  <span className="truncate">{hostLabel}</span>
                </button>
                {pickedErrors[hostID] ? (
                  <RuntimeError name={t('serviceManagerTool.target')} error={pickedErrors[hostID]} />
                ) : null}
                <ResourceList
                  targetID={hostID}
                  inventory={pickedInventories[hostID] ?? null}
                  pickedResources={hostMembers.map((member) => member.resource)}
                  allowed={new Set(hostMembers.map((member) => resourceKey(member.resource)))}
                  embedded
                  statuses={statusFilter}
                  search={search}
                  selection={selection}
                  onSelect={onSelect}
                  pickedKeys={pickedMemberKeys}
                  onAction={onAction}
                  onPickChange={onPickChange}
                  busy={busy}
                  t={t}
                />
              </div>
            );
          })
        ) : (
          <ToolEmptyState
            className="h-full"
            icon={Cube}
            title={t('serviceManagerTool.pickedEmpty')}
          />
        )}
      </ScrollArea>
    </div>
  );
}
