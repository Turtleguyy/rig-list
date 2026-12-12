/**
 * A short fingerprint of JSON-able data (FNV-1a over its JSON), for React keys
 * that should change only when the content does. Not for security.
 */
export function contentVersion(value: unknown): string {
  const text = JSON.stringify(value) ?? "";
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}
