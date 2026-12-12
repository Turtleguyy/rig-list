// What the proxy does with a request, given whether the user is signed in.
// Pure so it can be unit-tested. This is an optimistic check only: pages,
// Server Actions, route handlers and RLS re-check the user themselves.

export type GateInput = {
  method: string;
  pathname: string;
  search: string;
  signedIn: boolean;
  /** Request carries a `next-action` header (a Server Action POST). */
  isServerAction: boolean;
};

export type GateDecision =
  | { kind: "next" }
  | { kind: "redirect"; pathname: "/login"; next: string | null }
  | { kind: "unauthorized" };

// /offline is the app shell the service worker keeps: no data in it.
const PUBLIC_PATHS = ["/login", "/offline"];
const PUBLIC_PREFIXES = ["/invite/", "/auth/"];

// Public files and metadata routes (robots.txt, sitemap.xml, manifest.json,
// service worker .js, …) must never bounce to /login. App pages never end in
// an extension. Images and favicon.ico skip the proxy in its matcher.
const PUBLIC_FILE = /\.(?:txt|xml|json|js|webmanifest|map)$/i;

export function isPublicPath(pathname: string) {
  return PUBLIC_PATHS.includes(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}

export function isPublicFile(pathname: string) {
  return PUBLIC_FILE.test(pathname);
}

export function authGate(req: GateInput): GateDecision {
  if (req.signedIn || isPublicPath(req.pathname)) return { kind: "next" };

  // APIs answer 401 instead of an HTML redirect.
  if (req.pathname === "/api" || req.pathname.startsWith("/api/")) {
    return { kind: "unauthorized" };
  }

  if (isPublicFile(req.pathname)) return { kind: "next" };

  // Only page navigations get sent to /login. A redirect (307) would replay a
  // POST or Server Action against /login, so those go through and fail
  // cleanly in their own auth check (e.g. signOut, acceptInvite).
  const method = req.method.toUpperCase();
  if ((method !== "GET" && method !== "HEAD") || req.isServerAction) {
    return { kind: "next" };
  }

  // Keep the query too (e.g. /?list=<id>); plain "/" needs no next.
  const target = req.pathname + req.search;
  const next = target === "/" ? null : target;
  return { kind: "redirect", pathname: "/login", next };
}
