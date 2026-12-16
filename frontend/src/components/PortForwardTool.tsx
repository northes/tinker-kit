import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { PortForward, PortForwardRequest } from '../../bindings/tinkerkit/models';
import { AddForward, DeleteForward, UpdateForward } from '../../bindings/tinkerkit/portservice';
import { formatBackendError } from '../lib/backend-error';
import { ConfirmDialog } from './ConfirmDialog';
import { ForwardFormDialog } from './port-forward/ForwardFormDialog';
import { ForwardSourceManagerDialog } from './port-forward/ForwardSourceManagerDialog';
import { ForwardTable } from './port-forward/ForwardTable';
import { ForwardToolbar } from './port-forward/ForwardToolbar';
import {
  createNewForwardRequest,
  forwardLabel,
  forwardSourceMemory,
  initialForward,
  isForwardRunning,
  toForwardRequest,
} from './port-forward/forward-model';
import { usePortForwards } from './port-forward/usePortForwards';
import { PortListFrame } from './port-list-chrome';
import { ToolLayout, ToolLayoutContent, ToolLayoutFooter } from './shared';
import { toast } from './ui/toast';

export default function PortForwardTool({ active }: { active: boolean }) {
  const { t } = useTranslation();
  const {
    sources,
    forwards,
    visibleForwardData,
    forwardSourceOptions,
    forwardSourceIDs,
    sourceName,
    forwardSearchDraft,
    setForwardSearchDraft,
    forwardSearch,
    setForwardSearch,
    directionFilter,
    setDirectionFilter,
    statusFilter,
    setStatusFilter,
    sourceFilter,
    setSourceFilter,
    forwardSort,
    setForwardSort,
    changeForwardSort,
    forwardQueryActive,
    forwardLiveMessage,
    columnWidths,
    forwardTableMinWidth,
    resizeForwardColumn,
    saveColumnWidths,
    reorderForward,
    moveForwardBy,
    refreshForwards,
    busyForward,
    startForward,
    stopForward,
    savingSources,
    saveSources,
    error,
    setError,
  } = usePortForwards(active);

  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PortForwardRequest>(initialForward);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PortForward | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [manageOpen, setManageOpen] = useState(false);

  const submitForward = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !form.sourceID) return;
    setSaving(true);
    setFormError('');
    try {
      const saved = editingId ? await UpdateForward(editingId, form) : await AddForward(form);
      forwardSourceMemory.remember(form.sourceID);
      setDialog(false);
      setEditingId(null);
      await refreshForwards();
      // 监听端口被占用时后端仍会创建/更新定义，只是不启动；此处提示原因。
      if (saved && !isForwardRunning(saved) && saved.error) {
        toast.add({
          title: t('portTool.forwardNotStarted'),
          description: formatBackendError(saved.error),
          type: 'warning',
        });
      }
    } catch (cause) {
      setFormError(formatBackendError(cause));
    } finally {
      setSaving(false);
    }
  };

  const deleteForward = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await DeleteForward(deleteTarget.id);
      setDeleteTarget(null);
      await refreshForwards();
    } catch (cause) {
      setDeleteError(formatBackendError(cause));
    } finally {
      setDeleting(false);
    }
  };

  // 弹窗同时承载新增、编辑与复制：editingId 为空时保存会创建新转发。
  const openForwardForm = (next: { editingId: string | null; request: PortForwardRequest }) => {
    setError('');
    setFormError('');
    setEditingId(next.editingId);
    setForm(next.request);
    setDialog(true);
  };

  const openSourceManager = () => setManageOpen(true);

  return (
    <ToolLayout>
      <ToolLayoutContent>
        <PortListFrame>
          <ForwardToolbar
            searchDraft={forwardSearchDraft}
            onSearchDraftChange={setForwardSearchDraft}
            onSearch={setForwardSearch}
            directionFilter={directionFilter}
            onDirectionFilterChange={setDirectionFilter}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            sourceFilter={sourceFilter}
            onSourceFilterChange={setSourceFilter}
            sourceIDs={forwardSourceIDs}
            sourceName={sourceName}
            sort={forwardSort}
            onResetSort={() => setForwardSort(null)}
            onManageSources={openSourceManager}
            onAddForward={() =>
              openForwardForm({
                editingId: null,
                request: createNewForwardRequest(forwardSourceOptions.map((option) => option.value)),
              })
            }
          />
          <ForwardTable
            forwardsCount={forwards.length}
            visibleForwards={visibleForwardData}
            sourceName={sourceName}
            sort={forwardSort}
            onChangeSort={changeForwardSort}
            columnWidths={columnWidths}
            tableMinWidth={forwardTableMinWidth}
            onResizeColumn={resizeForwardColumn}
            onSaveColumnWidths={() => void saveColumnWidths()}
            busyForward={busyForward}
            onStartForward={(forward) => void startForward(forward)}
            onStopForward={(forward) => void stopForward(forward)}
            onEditForward={(forward) =>
              openForwardForm({
                editingId: forward.id,
                request: toForwardRequest(forward),
              })
            }
            onCopyForward={(forward) =>
              openForwardForm({
                editingId: null,
                request: toForwardRequest(forward),
              })
            }
            onDeleteForward={(forward) => {
              setDeleteError('');
              setDeleteTarget(forward);
            }}
            onReorderForward={(activeID, overID) => void reorderForward(activeID, overID)}
            onMoveForwardBy={moveForwardBy}
            liveMessage={forwardLiveMessage}
            search={forwardSearch}
            directionFilter={directionFilter}
            statusFilter={statusFilter}
            sourceFilter={sourceFilter}
          />
        </PortListFrame>
      </ToolLayoutContent>
      <ToolLayoutFooter>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
            <span>
              {forwardQueryActive
                ? t('common.foundCount', { total: visibleForwardData.length })
                : forwards.length
                  ? t('common.itemCount', { total: visibleForwardData.length })
                  : ''}
            </span>
          </div>
        </div>
      </ToolLayoutFooter>
      <ForwardFormDialog
        open={dialog}
        editingId={editingId}
        form={form}
        saving={saving}
        formError={formError}
        sourceOptions={forwardSourceOptions}
        onOpenChange={(open) => {
          if (saving) return;
          setDialog(open);
          if (!open) setEditingId(null);
        }}
        onChangeForm={setForm}
        onSubmit={(event) => void submitForward(event)}
        onCancel={() => {
          setDialog(false);
          setEditingId(null);
        }}
        onManageSources={openSourceManager}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={t('portTool.deleteConfirmTitle')}
        description={t('portTool.deleteConfirmDescription', {
          name: deleteTarget ? forwardLabel(deleteTarget) : '',
        })}
        confirmLabel={t('portTool.delete')}
        destructive
        busy={deleting}
        error={deleteError}
        onConfirm={() => void deleteForward()}
      />
      <ForwardSourceManagerDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        sources={sources}
        activeKey={dialog ? form.sourceID || undefined : undefined}
        savingSources={savingSources}
        onSaveSources={saveSources}
      />
    </ToolLayout>
  );
}
