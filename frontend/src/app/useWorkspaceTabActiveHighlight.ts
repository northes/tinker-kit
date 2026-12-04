import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

export function useWorkspaceTabActiveHighlight({
  activeId,
  tabIds,
  tabNodes,
  listRef,
  viewportRef,
}: {
  activeId: string | null;
  tabIds: readonly string[];
  tabNodes: RefObject<Map<string, HTMLElement>>;
  listRef: RefObject<HTMLElement | null>;
  viewportRef: RefObject<HTMLElement | null>;
}) {
  const previousActiveId = useRef<string | null>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    const titlebar = list?.closest<HTMLElement>('.app-titlebar');
    const viewport = viewportRef.current;
    const tab = activeId ? tabNodes.current.get(activeId) : undefined;
    const animate = previousActiveId.current !== null && previousActiveId.current !== activeId;
    previousActiveId.current = activeId;
    if (!titlebar) return;

    const sync = (slide: boolean) => {
      const tabRect = tab?.getBoundingClientRect();
      const visibleRect = (viewport ?? list)?.getBoundingClientRect();
      if (!tabRect || !visibleRect) {
        delete titlebar.dataset.activeTabFill;
        return;
      }

      const titlebarRect = titlebar.getBoundingClientRect();
      const left = Math.max(tabRect.left, visibleRect.left) - titlebarRect.left;
      const right = Math.min(tabRect.right, visibleRect.right) - titlebarRect.left;
      if (right <= left) {
        delete titlebar.dataset.activeTabFill;
        return;
      }

      const leftValue = `${left}px`;
      const rightValue = `${right}px`;
      const topValue = `${tabRect.top - titlebarRect.top}px`;
      const style = titlebar.style;
      if (
        titlebar.dataset.activeTabFill &&
        style.getPropertyValue('--active-tab-left') === leftValue &&
        style.getPropertyValue('--active-tab-right') === rightValue &&
        style.getPropertyValue('--active-tab-top') === topValue
      ) {
        return;
      }

      titlebar.dataset.activeTabFill = slide && titlebar.dataset.activeTabFill ? 'slide' : 'visible';
      style.setProperty('--active-tab-left', leftValue);
      style.setProperty('--active-tab-right', rightValue);
      style.setProperty('--active-tab-top', topValue);
    };

    sync(animate);
    const syncLayout = () => sync(false);
    const observer = new ResizeObserver(syncLayout);
    observer.observe(titlebar);
    if (list) observer.observe(list);
    if (viewport) observer.observe(viewport);
    for (const id of tabIds) {
      const node = tabNodes.current.get(id);
      if (node) observer.observe(node);
    }
    viewport?.addEventListener('scroll', syncLayout, { passive: true });
    return () => {
      observer.disconnect();
      viewport?.removeEventListener('scroll', syncLayout);
    };
  }, [activeId, listRef, tabIds, tabNodes, viewportRef]);
}
