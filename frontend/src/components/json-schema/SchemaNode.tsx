import { memo, useEffect, useState, type CSSProperties } from 'react';
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { Button } from '../ui/button';
import { Highlight } from './Highlight';
import { SchemaMetaChip } from './SchemaMetaChip';
import {
  collectSchemaMeta,
  schemaChildren,
  schemaContainerCount,
  schemaIsContainer,
  schemaType,
  schemaTypeToken,
} from './schemaInspect';
import { mergeResolvedSchema, resolveSchemaValue } from './schemaRef';
import type {
  ExpandTarget,
  ExternalReference,
  ExternalRefState,
  JsonSchemaValue,
  SchemaChildKind,
  SchemaDocument,
  SchemaMatches,
  Translate,
  TreeCommand,
} from './types';

/** 递归渲染单个 JSON Schema 树节点及其子节点 */
export const SchemaNode = memo(function SchemaNode({
  label,
  path,
  kind = 'property',
  schema,
  required = false,
  depth,
  t,
  isRoot = false,
  document,
  refStack,
  externalRefs,
  onLoadExternalRef,
  matches,
  query,
  currentId,
  expandTarget,
  treeCommand,
}: {
  label: string;
  path: string;
  kind?: SchemaChildKind;
  schema: JsonSchemaValue;
  required?: boolean;
  depth: number;
  t: Translate;
  isRoot?: boolean;
  document: SchemaDocument;
  refStack: string[];
  externalRefs: ReadonlyMap<string, ExternalRefState>;
  onLoadExternalRef: (reference: ExternalReference) => void;
  matches: SchemaMatches | null;
  query: string;
  currentId: number;
  expandTarget: ExpandTarget | null;
  treeCommand: TreeCommand | null;
}) {
  const resolved = resolveSchemaValue(schema, document, refStack, externalRefs);
  const displaySchema = mergeResolvedSchema(schema, resolved.schema);
  const children = schemaChildren(displaySchema, t('jsonTool.schemaPreviewItems'), path);
  const [expanded, setExpanded] = useState(() => depth < 2);
  const type = schemaType(displaySchema);
  const typeToken = schemaTypeToken(displaySchema);
  const metas = collectSchemaMeta(schema, resolved.schema);
  const count = schemaContainerCount(displaySchema, t);
  const title =
    typeof displaySchema === 'object' && typeof displaySchema.title === 'string'
      ? displaySchema.title
      : '';
  const description =
    typeof displaySchema === 'object' && typeof displaySchema.description === 'string'
      ? displaySchema.description
      : '';
  const nodeStyle = { '--schema-depth': depth } as CSSProperties;
  const fieldStart = (field: string) => matches?.starts.get(`${path}::${field}`);

  useEffect(() => {
    if (!treeCommand) return;
    setExpanded(treeCommand.expanded);
  }, [treeCommand]);

  useEffect(() => {
    if (!expandTarget) return;
    if (expandTarget.path === path || expandTarget.path.startsWith(`${path}/`)) {
      setExpanded(true);
    }
  }, [expandTarget, path]);

  const hasChildren = children.length > 0;
  const toggleLabel = expanded
    ? t('jsonTool.schemaPreviewCollapse')
    : t('jsonTool.schemaPreviewExpand');

  return (
    <div
      className="json-schema-node"
      style={nodeStyle}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={hasChildren ? expanded : undefined}
    >
      <div className="json-schema-node-row">
        <span className="json-schema-node-toggle-slot">
          {hasChildren ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="json-schema-node-toggle"
              aria-label={toggleLabel}
              title={toggleLabel}
              onClick={() => setExpanded((current) => !current)}
            >
              {expanded ? <CaretDown weight="regular" /> : <CaretRight weight="regular" />}
            </Button>
          ) : null}
        </span>
        <span
          className={`json-schema-node-name${kind !== 'property' ? ' is-meta' : ''}`}
          title={path}
        >
          <span className={`json-schema-node-key${isRoot ? ' is-root' : ''}`}>
            <Highlight
              text={label}
              query={query}
              startId={fieldStart('label')}
              currentId={currentId}
            />
          </span>
        </span>
        <span className="json-schema-node-type" data-type={typeToken}>
          {type}
        </span>
        <span className="json-schema-node-flags">
          {required ? (
            <span className="json-schema-node-required">{t('jsonTool.schemaPreviewRequired')}</span>
          ) : null}
        </span>
        <span className="json-schema-node-meta">
          {count && !isRoot ? <span className="json-schema-chip is-count">{count}</span> : null}
          {metas.map((meta) => (
            <SchemaMetaChip
              key={meta.keyword}
              meta={meta}
              external={resolved.external}
              onLoad={onLoadExternalRef}
              t={t}
              query={query}
              keyStart={fieldStart(`meta:${meta.keyword}:key`)}
              valueStart={fieldStart(`meta:${meta.keyword}:value`)}
              currentId={currentId}
            />
          ))}
          {resolved.external?.state?.status === 'error' ? (
            <span className="json-schema-ref-error">
              {t('jsonTool.schemaPreviewRefLoadFailed')}
            </span>
          ) : null}
        </span>
      </div>
      {(title || description) && !isRoot ? (
        <p className="json-schema-node-description">
          {title ? (
            <span className="json-schema-node-title">
              <Highlight
                text={title}
                query={query}
                startId={fieldStart('title')}
                currentId={currentId}
              />
            </span>
          ) : null}
          <Highlight
            text={description}
            query={query}
            startId={fieldStart('description')}
            currentId={currentId}
          />
        </p>
      ) : null}
      {expanded && hasChildren ? (
        <div className="json-schema-node-children" role="group">
          {children.map((child) => (
            <SchemaNode
              key={child.path}
              label={child.label}
              path={child.path}
              kind={child.kind}
              schema={child.schema}
              required={child.required}
              depth={depth + 1}
              t={t}
              document={resolved.document}
              refStack={resolved.refStack}
              externalRefs={externalRefs}
              onLoadExternalRef={onLoadExternalRef}
              matches={matches}
              query={query}
              currentId={currentId}
              expandTarget={expandTarget}
              treeCommand={treeCommand}
            />
          ))}
        </div>
      ) : null}
      {schemaIsContainer(displaySchema) && !hasChildren ? (
        <div className="json-schema-node-empty">{t('jsonTool.schemaPreviewNoProperties')}</div>
      ) : null}
    </div>
  );
});
