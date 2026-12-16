import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { useSortable } from '@dnd-kit/sortable';
import { DotsSixVertical, Trash } from '@phosphor-icons/react';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import type { PipelineCompletionContext } from '../useBackendPipelineEvaluation';
import type {
  PipelineDirection,
  PipelineFilterOperator,
  PipelineItem,
  PipelineItemType,
  PipelineMatchMode,
  PipelineSortMode,
} from '../JsonPipelineEngine';
import { PathField, PipelineSelect, SelectField } from './PipelineControls';
import { filterOperators, typeOptions, unaryFilterOperators } from './pipelineConfig';

/**
 * 单条流水线阶段卡片，负责拖拽手柄、头部操作区以及按阶段类型渲染的配置表单。
 */
export function PipelineRuleRow({
  item,
  index,
  labels,
  theme,
  completionRef,
  onUpdate,
  onTypeChange,
  onRemove,
  onFirstEditorCreate,
}: {
  item: PipelineItem;
  index: number;
  labels: Record<PipelineItemType, string>;
  theme: Extension;
  completionRef: MutableRefObject<PipelineCompletionContext>;
  onUpdate: (id: string, patch: Partial<PipelineItem>) => void;
  onTypeChange: (item: PipelineItem, type: PipelineItemType) => void;
  onRemove: (id: string) => void;
  onFirstEditorCreate: (id: string, view: EditorView) => void;
}) {
  const { t } = useTranslation();
  const listOperator = item.operator === 'includes' || item.operator === 'excludes';
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });
  // 纵向列表排序只允许垂直位移：dnd-kit 的 transform 仍会带上指针的 x 偏移，
  // 直接透传会让被拖动项横向溢出容器，出现横向滚动条。
  const style = {
    transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined,
    transition,
    zIndex: isDragging ? 1 : undefined,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`json-pipeline-item min-w-0 rounded-lg bg-muted/70 p-3${item.enabled ? '' : ' opacity-[.55]'}${isDragging ? ' shadow-md' : ''}`}
    >
      <div className="json-pipeline-item-header grid min-w-0 select-none grid-cols-[28px_24px_minmax(0,1fr)_28px_28px] items-center gap-2">
        <Button
          ref={setActivatorNodeRef}
          variant="ghost"
          size="icon-sm"
          className="json-pipeline-drag flex-none cursor-grab touch-none text-muted-foreground"
          {...attributes}
          {...listeners}
          aria-label={t('jsonTool.pipeline.drag')}
          title={t('jsonTool.pipeline.drag')}
        >
          <DotsSixVertical size={14} weight="regular" />
        </Button>
        <span className="json-pipeline-index w-6 min-w-6 text-center font-mono text-[10px] font-medium leading-none text-muted-foreground">
          {String(index + 1).padStart(2, '0')}
        </span>
        <PipelineSelect
          label={t('jsonTool.pipeline.type')}
          value={item.type}
          options={typeOptions.map((type) => ({ key: type, label: labels[type] }))}
          onSelect={(value) => onTypeChange(item, value as PipelineItemType)}
          className="json-pipeline-type w-full min-w-0 justify-self-stretch"
        />
        <Switch
          size="sm"
          className="json-pipeline-enabled flex-none justify-self-end"
          checked={item.enabled}
          onCheckedChange={(checked) => onUpdate(item.id, { enabled: checked })}
          aria-label={t('jsonTool.pipeline.enableItem')}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          className="json-pipeline-delete flex-none text-muted-foreground"
          onClick={() => onRemove(item.id)}
          aria-label={t('jsonTool.pipeline.delete')}
          title={t('jsonTool.pipeline.delete')}
        >
          <Trash size={14} weight="regular" />
        </Button>
      </div>
      <div className="json-pipeline-item-body min-w-0 pt-3">
        {item.type === 'extract' && (
          <PathField
            label={t('jsonTool.pipeline.path')}
            value={item.path}
            placeholder={t('jsonTool.pipeline.pathPlaceholder')}
            onChange={(value) => onUpdate(item.id, { path: value })}
            theme={theme}
            itemId={item.id}
            field="path"
            completionRef={completionRef}
            onCreate={(view) => onFirstEditorCreate(item.id, view)}
          />
        )}{' '}
        {item.type === 'sort' && (
          <div className="json-pipeline-inline-fields grid grid-cols-2 gap-x-2 gap-y-2.5 @max-[520px]/pipeline-rules:grid-cols-1">
            <SelectField
              label={t('jsonTool.pipeline.sortMode')}
              value={item.sortMode}
              options={[
                { key: 'key', label: t('jsonTool.sortByKey') },
                { key: 'value', label: t('jsonTool.sortByValue') },
              ]}
              onSelect={(value) => onUpdate(item.id, { sortMode: value as PipelineSortMode })}
            />
            <SelectField
              label={t('jsonTool.pipeline.direction')}
              value={item.direction}
              options={[
                { key: 'asc', label: t('jsonTool.sortOrderAsc') },
                { key: 'desc', label: t('jsonTool.sortOrderDesc') },
              ]}
              onSelect={(value) => onUpdate(item.id, { direction: value as PipelineDirection })}
            />
          </div>
        )}{' '}
        {item.type === 'arraySort' && (
          <div className="json-pipeline-fields grid grid-cols-2 gap-x-2 gap-y-2.5 @max-[520px]/pipeline-rules:grid-cols-1">
            <PathField
              label={t('jsonTool.pipeline.arrayPath')}
              value={item.arrayPath}
              placeholder={t('jsonTool.pipeline.arrayPathPlaceholder')}
              onChange={(value) => onUpdate(item.id, { arrayPath: value })}
              theme={theme}
              itemId={item.id}
              field="arrayPath"
              completionRef={completionRef}
              onCreate={(view) => onFirstEditorCreate(item.id, view)}
            />
            <PathField
              label={t('jsonTool.pipeline.itemPath')}
              value={item.itemPath}
              placeholder={t('jsonTool.pipeline.itemPathPlaceholder')}
              onChange={(value) => onUpdate(item.id, { itemPath: value })}
              theme={theme}
              itemId={item.id}
              field="itemPath"
              completionRef={completionRef}
            />
            <SelectField
              label={t('jsonTool.pipeline.direction')}
              value={item.direction}
              options={[
                { key: 'asc', label: t('jsonTool.sortOrderAsc') },
                { key: 'desc', label: t('jsonTool.sortOrderDesc') },
              ]}
              onSelect={(value) => onUpdate(item.id, { direction: value as PipelineDirection })}
            />
          </div>
        )}{' '}
        {item.type === 'filter' && (
          <div className="json-pipeline-fields grid grid-cols-2 gap-x-2 gap-y-2.5 @max-[520px]/pipeline-rules:grid-cols-1">
            <PathField
              label={t('jsonTool.pipeline.arrayPath')}
              value={item.arrayPath}
              placeholder={t('jsonTool.pipeline.arrayPathPlaceholder')}
              onChange={(value) => onUpdate(item.id, { arrayPath: value })}
              theme={theme}
              itemId={item.id}
              field="arrayPath"
              completionRef={completionRef}
              onCreate={(view) => onFirstEditorCreate(item.id, view)}
            />
            <PathField
              label={t('jsonTool.pipeline.itemPath')}
              value={item.itemPath}
              placeholder={t('jsonTool.pipeline.itemPathPlaceholder')}
              onChange={(value) => onUpdate(item.id, { itemPath: value })}
              theme={theme}
              itemId={item.id}
              field="itemPath"
              completionRef={completionRef}
            />
            <SelectField
              label={t('jsonTool.pipeline.operator')}
              value={item.operator}
              options={filterOperators.map((operator) => ({
                key: operator,
                label: t(`jsonTool.pipeline.operators.${operator}`),
              }))}
              onSelect={(value) => onUpdate(item.id, { operator: value as PipelineFilterOperator })}
              className={
                unaryFilterOperators.includes(item.operator)
                  ? 'col-span-2 @max-[520px]/pipeline-rules:col-span-1'
                  : ''
              }
            />
            {!unaryFilterOperators.includes(item.operator) ? (
              <PathField
                label={
                  item.operator.startsWith('stringLength')
                    ? t('jsonTool.pipeline.filterLength')
                    : listOperator
                      ? t('jsonTool.pipeline.filterList')
                      : t('jsonTool.pipeline.filterValue')
                }
                value={item.filterValue}
                placeholder={
                  item.operator.startsWith('stringLength')
                    ? t('jsonTool.pipeline.filterLengthPlaceholder')
                    : listOperator
                      ? t('jsonTool.pipeline.filterListPlaceholder')
                      : undefined
                }
                onChange={(value) => onUpdate(item.id, { filterValue: value })}
                theme={theme}
                itemId={item.id}
                field="filterValue"
                completionRef={completionRef}
              />
            ) : null}
          </div>
        )}{' '}
        {item.type === 'arrayDedupe' && (
          <div className="json-pipeline-fields grid grid-cols-2 gap-x-2 gap-y-2.5 @max-[520px]/pipeline-rules:grid-cols-1">
            <PathField
              label={t('jsonTool.pipeline.arrayPath')}
              value={item.arrayPath}
              placeholder={t('jsonTool.pipeline.arrayPathPlaceholder')}
              onChange={(value) => onUpdate(item.id, { arrayPath: value })}
              theme={theme}
              itemId={item.id}
              field="arrayPath"
              completionRef={completionRef}
              onCreate={(view) => onFirstEditorCreate(item.id, view)}
            />
            <PathField
              label={t('jsonTool.pipeline.dedupeItemPath')}
              value={item.itemPath}
              placeholder={t('jsonTool.pipeline.dedupeItemPathPlaceholder')}
              onChange={(value) => onUpdate(item.id, { itemPath: value })}
              theme={theme}
              itemId={item.id}
              field="itemPath"
              completionRef={completionRef}
            />
          </div>
        )}{' '}
        {item.type === 'arrayTrim' && (
          <div className="json-pipeline-fields grid grid-cols-2 gap-x-2 gap-y-2.5 @max-[520px]/pipeline-rules:grid-cols-1">
            <PathField
              label={t('jsonTool.pipeline.arrayPath')}
              value={item.arrayPath}
              placeholder={t('jsonTool.pipeline.arrayPathPlaceholder')}
              onChange={(value) => onUpdate(item.id, { arrayPath: value })}
              theme={theme}
              itemId={item.id}
              field="arrayPath"
              completionRef={completionRef}
              onCreate={(view) => onFirstEditorCreate(item.id, view)}
            />
            <SelectField
              label={t('jsonTool.pipeline.matchMode')}
              value={item.matchMode}
              options={[
                { key: 'key', label: t('jsonTool.pipeline.matchModes.key') },
                { key: 'value', label: t('jsonTool.pipeline.matchModes.value') },
              ]}
              onSelect={(value) => onUpdate(item.id, { matchMode: value as PipelineMatchMode })}
            />
            <PathField
              label={
                item.matchMode === 'value'
                  ? t('jsonTool.pipeline.trimValues')
                  : t('jsonTool.pipeline.trimKeys')
              }
              value={item.filterValue}
              placeholder={t('jsonTool.pipeline.trimValuesPlaceholder')}
              onChange={(value) => onUpdate(item.id, { filterValue: value })}
              theme={theme}
              itemId={item.id}
              field="filterValue"
              completionRef={completionRef}
              className="col-span-2 @max-[520px]/pipeline-rules:col-span-1"
            />
          </div>
        )}{' '}
        {item.type === 'template' && (
          <PathField
            label={t('jsonTool.pipeline.template')}
            value={item.template}
            placeholder={t('jsonTool.pipeline.templatePlaceholder')}
            onChange={(value) => onUpdate(item.id, { template: value })}
            theme={theme}
            itemId={item.id}
            field="template"
            completionRef={completionRef}
            template
            onCreate={(view) => onFirstEditorCreate(item.id, view)}
          />
        )}{' '}
      </div>
    </div>
  );
}
