import { Spinner } from '../ui/spinner';
import { Highlight } from './Highlight';
import type {
  ExternalReference,
  ExternalRefState,
  SchemaMeta,
  Translate,
} from './types';

/** 渲染节点行内的约束标签或可点击加载的外部 `$ref` 标签 */
export function SchemaMetaChip({
  meta,
  external,
  onLoad,
  t,
  query,
  keyStart,
  valueStart,
  currentId,
}: {
  meta: SchemaMeta;
  external?: { reference: ExternalReference; state?: ExternalRefState };
  onLoad: (reference: ExternalReference) => void;
  t: Translate;
  query: string;
  keyStart?: number;
  valueStart?: number;
  currentId: number;
}) {
  const externalState = external?.state;
  const key = (
    <span className="json-schema-chip-key">
      <Highlight text={meta.keyword} query={query} startId={keyStart} currentId={currentId} />
    </span>
  );
  const value = meta.value ? (
    <span className="json-schema-chip-value">
      <Highlight text={meta.value} query={query} startId={valueStart} currentId={currentId} />
    </span>
  ) : null;

  if (meta.keyword === '$ref' && external) {
    const label =
      externalState?.status === 'loading'
        ? t('jsonTool.schemaPreviewLoadingRef')
        : externalState?.status === 'error'
          ? t('jsonTool.schemaPreviewRetryRef')
          : t('jsonTool.schemaPreviewLoadRef');
    return (
      <button
        type="button"
        className="json-schema-chip is-ref outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        disabled={externalState?.status === 'loading'}
        aria-label={label}
        title={label}
        onClick={() => onLoad(external.reference)}
      >
        {externalState?.status === 'loading' ? <Spinner className="size-3" /> : null}
        {key}
        {value}
      </button>
    );
  }

  return (
    <span className="json-schema-chip" title={meta.full ?? meta.value ?? meta.keyword}>
      {key}
      {value}
    </span>
  );
}
