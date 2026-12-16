import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowsInLineVertical, ArrowsOutLineVertical } from '@phosphor-icons/react';
import { Button } from './ui/button';
import { SchemaHeader } from './json-schema/SchemaHeader';
import { SchemaNode } from './json-schema/SchemaNode';
import { SchemaSearchBar } from './json-schema/SchemaSearchBar';
import { EMPTY_REF_STACK, isJsonSchema } from './json-schema/schemaCore';
import { fetchExternalReference, schemaBaseUrl } from './json-schema/schemaRef';
import { computeMatches } from './json-schema/schemaSearch';
import type {
  ExpandTarget,
  ExternalReference,
  ExternalRefState,
  JsonSchemaObject,
  JsonSchemaValue,
  SchemaDocument,
  TreeCommand,
} from './json-schema/types';

export type { JsonSchemaObject };
export { isJsonSchema };

/** JSON Schema 树形可视化预览主组件 */
export function JsonSchemaPreview({ value }: { value: unknown }) {
  const { t } = useTranslation();
  const [externalRefs, setExternalRefs] = useState<Map<string, ExternalRefState>>(() => new Map());
  const externalRefsRef = useRef(externalRefs);
  const controllersRef = useRef(new Map<string, AbortController>());
  const mountedRef = useRef(true);
  const commandIdRef = useRef(0);
  const treeRef = useRef<HTMLDivElement>(null);
  const expandIdRef = useRef(0);
  const [query, setQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const [expandTarget, setExpandTarget] = useState<ExpandTarget | null>(null);
  const [treeCommand, setTreeCommand] = useState<TreeCommand | null>(null);

  useEffect(
    () => () => {
      mountedRef.current = false;
      for (const controller of controllersRef.current.values()) controller.abort();
      controllersRef.current.clear();
    },
    [],
  );

  const loadExternalRef = useCallback((reference: ExternalReference) => {
    const existing = externalRefsRef.current.get(reference.key);
    if (existing?.status === 'loading' || existing?.status === 'loaded') return;

    const controller = new AbortController();
    const loading: ExternalRefState = { status: 'loading' };
    externalRefsRef.current.set(reference.key, loading);
    controllersRef.current.set(reference.key, controller);
    setExternalRefs(new Map(externalRefsRef.current));

    void fetchExternalReference(reference, controller.signal).then(
      (result) => {
        controllersRef.current.delete(reference.key);
        const loaded: ExternalRefState = {
          status: 'loaded',
          schema: result.schema,
          document: result.document,
        };
        externalRefsRef.current.set(reference.key, loaded);
        if (mountedRef.current) setExternalRefs(new Map(externalRefsRef.current));
      },
      () => {
        controllersRef.current.delete(reference.key);
        externalRefsRef.current.set(reference.key, { status: 'error' });
        if (mountedRef.current) setExternalRefs(new Map(externalRefsRef.current));
      },
    );
  }, []);

  const itemsLabel = t('jsonTool.schemaPreviewItems');
  const matches = useMemo(() => {
    if (!query || !isJsonSchema(value)) return null;
    return computeMatches(value, query, externalRefs, itemsLabel);
  }, [value, query, externalRefs, itemsLabel]);

  const document = useMemo<SchemaDocument>(
    () => ({
      root: (isJsonSchema(value) ? value : {}) as JsonSchemaValue,
      key: '$root',
      baseUrl: isJsonSchema(value) ? schemaBaseUrl(value) : undefined,
    }),
    [value],
  );

  const currentId = matches && matches.count > 0 ? Math.min(matchIndex, matches.count - 1) : -1;

  useEffect(() => {
    setMatchIndex(0);
  }, [query]);

  useEffect(() => {
    if (currentId < 0 || !matches) return;
    const path = matches.pathsById[currentId];
    if (!path) return;
    expandIdRef.current += 1;
    setExpandTarget({ id: expandIdRef.current, path });
  }, [currentId, matches]);

  useEffect(() => {
    const container = treeRef.current;
    if (currentId < 0 || !container) return;

    let attempts = 0;
    let frame = requestAnimationFrame(function step() {
      const target = container.querySelector<HTMLElement>(`[data-match-id="${currentId}"]`);
      if (target) {
        const margin = 8;
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const targetCenter = targetRect.top + targetRect.height / 2;
        const containerCenter = containerRect.top + containerRect.height / 2;
        container.scrollTop += targetCenter - containerCenter;
        if (targetRect.left < containerRect.left + margin) {
          container.scrollLeft += targetRect.left - (containerRect.left + margin);
        } else if (targetRect.right > containerRect.right - margin) {
          container.scrollLeft += targetRect.right - (containerRect.right - margin);
        }
        return;
      }
      if (attempts < 6) {
        attempts += 1;
        frame = requestAnimationFrame(step);
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [matches, currentId]);

  if (!isJsonSchema(value)) return null;

  const applySearch = (next: string) => {
    setMatchIndex(0);
    setQuery(next.trim());
  };

  const goToMatch = (delta: number) => {
    if (!matches || matches.count === 0) return;
    setMatchIndex((current) => (current + delta + matches.count) % matches.count);
  };

  const runTreeCommand = (expanded: boolean) => {
    commandIdRef.current += 1;
    setTreeCommand({ id: commandIdRef.current, expanded });
  };

  return (
    <div className="json-schema-preview">
      <div className="json-schema-top">
        <SchemaHeader
          schema={value}
          t={t}
          query={query}
          matches={matches}
          currentId={currentId}
        />
        <div className="flex w-full flex-none items-center gap-2 border-b border-border px-0.5 py-2">
          <SchemaSearchBar
            t={t}
            count={matches?.count ?? 0}
            current={matches && matches.count ? currentId + 1 : 0}
            onApply={applySearch}
            onPrev={() => goToMatch(-1)}
            onNext={() => goToMatch(1)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('jsonTool.schemaPreviewExpandAll')}
            title={t('jsonTool.schemaPreviewExpandAll')}
            onClick={() => runTreeCommand(true)}
          >
            <ArrowsOutLineVertical weight="regular" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('jsonTool.schemaPreviewCollapseAll')}
            title={t('jsonTool.schemaPreviewCollapseAll')}
            onClick={() => runTreeCommand(false)}
          >
            <ArrowsInLineVertical weight="regular" />
          </Button>
        </div>
      </div>
      <div
        className="json-schema-tree"
        ref={treeRef}
        role="tree"
        aria-label={t('jsonTool.schemaPreviewTitle')}
      >
        <SchemaNode
          label="$"
          path="#"
          schema={value}
          depth={0}
          t={t}
          isRoot
          document={document}
          refStack={EMPTY_REF_STACK}
          externalRefs={externalRefs}
          onLoadExternalRef={loadExternalRef}
          matches={matches}
          query={query}
          currentId={currentId}
          expandTarget={expandTarget}
          treeCommand={treeCommand}
        />
      </div>
    </div>
  );
}
