import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { Queue } from '@phosphor-icons/react';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '../ui/empty';
import { ScrollArea } from '../ui/scroll-area';
import type { PipelineCompletionContext } from '../useBackendPipelineEvaluation';
import type { PipelineItem, PipelineItemType } from '../JsonPipelineEngine';
import { PipelineRuleRow } from './PipelineRuleRow';

/**
 * 流水线规则列表面板，管理拖拽排序、空态展示以及新增阶段后的滚动与焦点定位。
 */
export function PipelinePanel({
  rules,
  context,
  theme,
  onChange,
  onRemove,
  onMove,
  focusItemId,
  onFocusHandled,
}: {
  rules: PipelineItem[];
  context: PipelineCompletionContext;
  theme: Extension;
  onChange: (update: PipelineItem[] | ((rules: PipelineItem[]) => PipelineItem[])) => void;
  onRemove: (id: string) => void;
  onMove: (from: number, to: number) => void;
  focusItemId: string | null;
  onFocusHandled: () => void;
}) {
  const { t } = useTranslation();
  const completionRef = useRef<PipelineCompletionContext>(context);
  completionRef.current = context;
  const [listViewport, setListViewport] = useState<HTMLElement | null>(null);
  const editorViews = useRef(new Map<string, EditorView>());
  const focusItemIdRef = useRef(focusItemId);
  focusItemIdRef.current = focusItemId;
  const hasTemplate = rules.some((item) => item.type === 'template');
  const labels = {
    extract: t('jsonTool.pipeline.types.extract'),
    sort: t('jsonTool.pipeline.types.sort'),
    arraySort: t('jsonTool.pipeline.types.arraySort'),
    filter: t('jsonTool.pipeline.types.filter'),
    arrayDedupe: t('jsonTool.pipeline.types.arrayDedupe'),
    arrayTrim: t('jsonTool.pipeline.types.arrayTrim'),
    template: t('jsonTool.pipeline.types.template'),
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const update = (id: string, patch: Partial<PipelineItem>) =>
    onChange((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  const updateType = (item: PipelineItem, type: PipelineItemType) => {
    if (type === 'template' && hasTemplate && item.type !== 'template') return;
    if (type !== 'template') {
      update(item.id, { type });
      return;
    }
    onChange((current) => {
      const next = current.map((currentItem) =>
        currentItem.id === item.id ? { ...currentItem, type } : currentItem,
      );
      const changed = next.find((currentItem) => currentItem.id === item.id);
      if (!changed) return current;
      return [...next.filter((currentItem) => currentItem.id !== item.id), changed];
    });
  };
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= rules.length) return;
    onMove(from, to);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = rules.findIndex((item) => item.id === String(active.id));
    const to = rules.findIndex((item) => item.id === String(over.id));
    move(from, to);
  };
  const focusAddedItem = (id: string, view: EditorView) => {
    editorViews.current.set(id, view);
    if (focusItemIdRef.current !== id) return;
    if (!listViewport) return;
    listViewport.scrollTop = listViewport.scrollHeight;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.focus();
    onFocusHandled();
  };
  useLayoutEffect(() => {
    if (!focusItemId) return;
    const view = editorViews.current.get(focusItemId);
    if (view) focusAddedItem(focusItemId, view);
  }, [focusItemId, listViewport]);
  return (
    <section className="json-pipeline-rules flex h-full min-h-0 min-w-0 flex-col gap-2 [container-name:pipeline-rules] [container-type:inline-size]">
      <span className="json-pane-label flex-none font-mono text-[10px] font-medium leading-none tracking-[.04em] text-muted-foreground uppercase">
        {t('jsonTool.pipeline.rules')}
      </span>
      {rules.length === 0 ? (
        <Empty className="json-pipeline-empty min-h-[74px] flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Queue weight="regular" />
            </EmptyMedia>
            <EmptyTitle>{t('jsonTool.pipeline.empty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <ScrollArea
          className="json-pipeline-list min-h-0 flex-1 [padding-inline-end:var(--overlay-scrollbar-size)]"
          scrollFade="y"
          options={{ overflow: { x: 'hidden' } }}
          onViewport={setListViewport}
        >
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext
              items={rules.map((item) => item.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="flex flex-col gap-2">
                {rules.map((item, index) => (
                  <PipelineRuleRow
                    key={item.id}
                    item={item}
                    index={index}
                    labels={labels}
                    theme={theme}
                    completionRef={completionRef}
                    onUpdate={update}
                    onTypeChange={updateType}
                    onRemove={onRemove}
                    onFirstEditorCreate={focusAddedItem}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </ScrollArea>
      )}
    </section>
  );
}
