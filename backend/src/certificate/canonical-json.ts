/**
 * Serialização canônica determinística (certificado v1.1, §9): JSON UTF-8
 * com chaves ordenadas recursivamente e `undefined` omitido. Usada tanto no
 * payload assinado (HMAC) quanto no hash encadeado da custódia — a mesma
 * entrada sempre produz a mesma string, em qualquer processo.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(",")}}`;
}
