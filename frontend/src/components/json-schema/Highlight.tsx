import type { ReactNode } from 'react';

/** 在文本中高亮显示搜索关键词并标记当前激活匹配项 */
export function Highlight({
  text,
  query,
  startId,
  currentId,
}: {
  text: string;
  query: string;
  startId?: number;
  currentId?: number;
}) {
  const needle = query.trim().toLowerCase();
  if (!needle) return <>{text}</>;

  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let index = 0;
  let offset = 0;
  let key = 0;

  while (index < text.length) {
    const found = lower.indexOf(needle, index);
    if (found === -1) {
      parts.push(text.slice(index));
      break;
    }
    if (found > index) parts.push(text.slice(index, found));
    const id = startId == null ? undefined : startId + offset;
    parts.push(
      <mark
        key={key}
        className={`json-schema-mark${id != null && id === currentId ? ' is-current' : ''}`}
        {...(id == null ? {} : { 'data-match-id': id })}
      >
        {text.slice(found, found + needle.length)}
      </mark>,
    );
    key += 1;
    offset += 1;
    index = found + needle.length;
  }

  return <>{parts}</>;
}
