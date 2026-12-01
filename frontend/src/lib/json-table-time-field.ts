/** 与 json-time-format 中 isTimeKey 规则一致，供列菜单判定时间列。 */
export function isJsonTableTimeFieldKey(key: string): boolean {
  const normalized = key.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase();
  return (
    /^(?:ts|time|timestamp|date|datetime|ctime|mtime|atime)$/.test(normalized) ||
    /_(?:ts|time|timestamp|date|datetime|at)$/.test(normalized)
  );
}
