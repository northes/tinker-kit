import { Highlight } from './Highlight';
import { schemaStats, schemaType, schemaTypeToken } from './schemaInspect';
import type { JsonSchemaObject, SchemaMatches, Translate } from './types';

/** 渲染 Schema 预览顶部标题、类型、统计与方言信息 */
export function SchemaHeader({
  schema,
  t,
  query,
  matches,
  currentId,
}: {
  schema: JsonSchemaObject;
  t: Translate;
  query: string;
  matches: SchemaMatches | null;
  currentId: number;
}) {
  const title = typeof schema.title === 'string' ? schema.title : '';
  const description = typeof schema.description === 'string' ? schema.description : '';
  const dialect = typeof schema.$schema === 'string' ? schema.$schema : '';
  const stats = schemaStats(schema, t);

  return (
    <div className="json-schema-header">
      <div className="json-schema-header-main">
        <span className="json-schema-header-title">
          {title ? (
            <Highlight
              text={title}
              query={query}
              startId={matches?.starts.get('header:title')}
              currentId={currentId}
            />
          ) : (
            t('jsonTool.schemaPreviewTitle')
          )}
        </span>
        <span className="json-schema-node-type" data-type={schemaTypeToken(schema)}>
          {schemaType(schema)}
        </span>
        {stats.length ? (
          <span className="json-schema-header-stats">{stats.join(' · ')}</span>
        ) : null}
        {dialect ? <code className="json-schema-header-dialect">{dialect}</code> : null}
      </div>
      {description ? (
        <p className="json-schema-header-description">
          <Highlight
            text={description}
            query={query}
            startId={matches?.starts.get('header:description')}
            currentId={currentId}
          />
        </p>
      ) : null}
    </div>
  );
}
