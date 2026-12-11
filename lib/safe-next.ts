const BASE = "https://rig-list.invalid";

// Only allow same-site relative redirects. Rejects anything that isn't a plain
// path ("//evil.com", "/\\evil.com", "https://…"), and any control character or
// whitespace, which URL parsers strip ("/%09/evil.com" would become "//evil.com").
// Returns the normalized path + search + hash, never an absolute URL.
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/")) return fallback;
  if (/[\u0000-\u0020\u007f\\]/.test(next)) return fallback;

  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;

  const path = url.pathname + url.search + url.hash;
  // Belt and braces: the normalized result must still be a single-slash path.
  return path.startsWith("/") && !path.startsWith("//") ? path : fallback;
}
