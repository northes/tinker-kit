import {
  collectSchemaMeta,
  schemaChildren,
  schemaNodeDescription,
  schemaNodeTitle,
} from './schemaInspect';
import { mergeResolvedSchema, resolveSchemaValue, schemaBaseUrl } from './schemaRef';
import type {
  ExternalRefState,
  JsonSchemaValue,
  SchemaDocument,
  SchemaMatches,
} from './types';

function countOccurrences(text: string, needle: string): number {
  if (!needle) return 0;
  const lower = text.toLowerCase();
  let total = 0;
  let index = 0;
  for (;;) {
    const found = lower.indexOf(needle, index);
    if (found === -1) break;
    total += 1;
    index = found + needle.length;
  }
  return total;
}

/** 遍历整个 Schema 树并统计所有搜索匹配位置与所属节点路径 */
export function computeMatches(
  root: JsonSchemaValue,
  query: string,
  externalRefs: ReadonlyMap<string, ExternalRefState>,
  itemsLabel: string,
): SchemaMatches {
  const document: SchemaDocument = { root, key: '$root', baseUrl: schemaBaseUrl(root) };
  const starts = new Map<string, number>();
  const pathsById: string[] = [];
  const needle = query.trim().toLowerCase();
  let count = 0;

  const register = (key: string, text: string, path: string): void => {
    const occurrences = countOccurrences(text, needle);
    if (occurrences === 0) return;
    starts.set(key, count);
    for (let index = 0; index < occurrences; index += 1) pathsById.push(path);
    count += occurrences;
  };

  register('header:title', schemaNodeTitle(root), '#');
  register('header:description', schemaNodeDescription(root), '#');

  const visit = (
    path: string,
    label: string,
    schema: JsonSchemaValue,
    doc: SchemaDocument,
    refStack: string[],
  ): void => {
    const resolved = resolveSchemaValue(schema, doc, refStack, externalRefs);
    const displaySchema = mergeResolvedSchema(schema, resolved.schema);
    register(`${path}::label`, label, path);
    for (const meta of collectSchemaMeta(schema, resolved.schema)) {
      register(`${path}::meta:${meta.keyword}:key`, meta.keyword, path);
      if (meta.value) register(`${path}::meta:${meta.keyword}:value`, meta.value, path);
    }
    register(`${path}::title`, schemaNodeTitle(displaySchema), path);
    register(`${path}::description`, schemaNodeDescription(displaySchema), path);

    for (const child of schemaChildren(displaySchema, itemsLabel, path)) {
      visit(child.path, child.label, child.schema, resolved.document, resolved.refStack);
    }
  };

  visit('#', '$', root, document, []);
  return { count, starts, pathsById };
}
