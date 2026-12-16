import { isObject, isSchemaValue } from './schemaCore';
import type {
  ExternalReference,
  ExternalRefState,
  JsonSchemaValue,
  SchemaDocument,
} from './types';

/** 对 JSON Pointer 片段进行 RFC 6901 转义 */
export function pointerSegment(value: string): string {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** 根据文档内 `#...` JSON Pointer 解析目标 Schema 节点 */
export function resolveJsonPointer(root: JsonSchemaValue, ref: string): JsonSchemaValue | null {
  if (!ref.startsWith('#')) return null;
  if (ref === '#') return root;

  let pointer = ref.slice(1);
  try {
    pointer = decodeURIComponent(pointer);
  } catch {
    return null;
  }
  if (!pointer.startsWith('/')) return null;

  if (!isObject(root)) return null;
  let current: unknown = root;
  for (const rawSegment of pointer.slice(1).split('/')) {
    const segment = rawSegment.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return null;
      current = current[Number(segment)];
    } else if (isObject(current) && segment in current) {
      current = current[segment];
    } else {
      return null;
    }
    if (current === undefined) return null;
  }

  return isSchemaValue(current) ? current : null;
}

/** 提取 Schema 文档的基准 HTTP(S) URL */
export function schemaBaseUrl(root: JsonSchemaValue, fallback?: string): string | undefined {
  const id = typeof root === 'object' && typeof root.$id === 'string' ? root.$id : fallback;
  if (!id) return undefined;
  try {
    const url = new URL(id, fallback);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** 构造外部 HTTP(S) `$ref` 引用描述符 */
export function createExternalReference(ref: string, baseUrl?: string): ExternalReference | null {
  try {
    const url = new URL(ref, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const fragment = url.hash || '#';
    const key = url.href;
    url.hash = '';
    return { key, requestUrl: url.href, fragment, source: ref };
  } catch {
    return null;
  }
}

/** 远程拉取并解析外部 `$ref` 指向的 Schema */
export async function fetchExternalReference(
  reference: ExternalReference,
  signal: AbortSignal,
): Promise<{ schema: JsonSchemaValue; document: SchemaDocument }> {
  const response = await fetch(reference.requestUrl, {
    headers: { Accept: 'application/schema+json, application/json' },
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const root: unknown = await response.json();
  if (!isSchemaValue(root)) throw new Error('invalidSchema');

  const document: SchemaDocument = {
    root,
    key: reference.requestUrl,
    baseUrl: schemaBaseUrl(root, response.url || reference.requestUrl),
  };
  const schema = resolveJsonPointer(root, reference.fragment);
  if (schema === null) throw new Error('refNotFound');
  return { schema, document };
}

/** 沿 `$ref` 链解析实际目标 Schema（支持循环引用保护与已加载外部引用） */
export function resolveSchemaValue(
  schema: JsonSchemaValue,
  document: SchemaDocument,
  refStack: string[],
  externalRefs: ReadonlyMap<string, ExternalRefState>,
): {
  schema: JsonSchemaValue;
  document: SchemaDocument;
  refStack: string[];
  external?: { reference: ExternalReference; state?: ExternalRefState };
} {
  let resolved = schema;
  let resolvedDocument = document;
  let nextRefStack = refStack;
  let external: { reference: ExternalReference; state?: ExternalRefState } | undefined;

  while (isObject(resolved) && typeof resolved.$ref === 'string') {
    const ref = resolved.$ref;
    if (ref.startsWith('#')) {
      const refKey = `${resolvedDocument.key}:${ref}`;
      if (nextRefStack.includes(refKey)) break;
      const target = resolveJsonPointer(resolvedDocument.root, ref);
      if (target === null) break;
      nextRefStack = [...nextRefStack, refKey];
      resolved = target;
      continue;
    }

    const reference = createExternalReference(ref, resolvedDocument.baseUrl);
    if (!reference) break;
    const state = externalRefs.get(reference.key);
    if (!state || state.status !== 'loaded') {
      external = { reference, state };
      break;
    }
    if (nextRefStack.includes(reference.key)) break;
    nextRefStack = [...nextRefStack, reference.key];
    resolved = state.schema;
    resolvedDocument = state.document;
  }

  return { schema: resolved, document: resolvedDocument, refStack: nextRefStack, external };
}

/** 合并原始节点属性与 `$ref` 解析后的目标节点属性（原始节点优先） */
export function mergeResolvedSchema(
  original: JsonSchemaValue,
  resolved: JsonSchemaValue,
): JsonSchemaValue {
  if (original === resolved || typeof original === 'boolean' || typeof resolved === 'boolean')
    return resolved;
  return { ...resolved, ...original };
}
