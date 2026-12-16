const SSH_KNOWN_HOST_DEFAULT_PORT = 22;

/**
 * 单一主机（主机名、IP、[host]:port）显示为 host:port，未写端口时按 22；
 * 含逗号、空白、通配符或否定项的匹配项保持原文，不编造端口。
 */
export function sshKnownHostAddress(hosts: string) {
  const value = hosts.trim();
  if (!value || /[,\s*?!]/.test(value)) return hosts;
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(value);
  if (bracketed) {
    const [, host, port] = bracketed;
    // IPv6 字面量去掉方括号后无法区分端口，保留原样以防误读。
    const shown = host.includes(':') ? `[${host}]` : host;
    return `${shown}:${port ?? SSH_KNOWN_HOST_DEFAULT_PORT}`;
  }
  const plain = /^([^:]+)(?::([^:]+))?$/.exec(value);
  if (!plain) return hosts;
  const port = plain[2];
  if (port === undefined) return `${plain[1]}:${SSH_KNOWN_HOST_DEFAULT_PORT}`;
  return /^\d+$/.test(port) ? `${plain[1]}:${port}` : hosts;
}

/** 复制成功的 toast 只引用短形式，不把整串 base64 塞进提示。 */
export function sshKnownHostFingerprintShort(fingerprint: string) {
  const value = fingerprint.trim();
  const prefix = 'SHA256:';
  if (value.startsWith(prefix)) {
    const hash = value.slice(prefix.length);
    return `${prefix}${hash.length > 12 ? `${hash.slice(0, 12)}…` : hash}`;
  }
  return value.length > 12 ? `${value.slice(0, 12)}…` : value;
}
