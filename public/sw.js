// Rig List service worker. It keeps the app shell (the /offline page and the
// files it needs) so the app opens with no signal; the shell then draws the
// list kept in IndexedDB (lib/offline/). No list data goes in these caches,
// and nothing but page loads and Next's build files passes through here:
// Supabase, the API routes and everything else go straight to the network.

const SHELL_URL = "/offline";
const SHELL_PREFIX = "rl-shell-";
/** A page load slower than this (the lot's one bar) falls back to the shell. */
const NAV_TIMEOUT_MS = 8000;
/** The shell is refreshed at most this often, when a live page asks. */
const REFRESH_MS = 10 * 60 * 1000;

let lastRefresh = 0;
let refreshing = null;

self.addEventListener("install", (event) => {
  event.waitUntil(
    refreshShell(true)
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (!key.startsWith(SHELL_PREFIX)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "refresh-shell") event.waitUntil(refreshShell(false).catch(() => {}));
});

/**
 * Fetches /offline and every build file its HTML names into a new cache, then
 * drops the old one, so the shell always matches one build. Files already
 * cached are copied, not downloaded again (build file names are content hashes).
 */
function refreshShell(force) {
  if (refreshing) return refreshing;
  if (!force && Date.now() - lastRefresh < REFRESH_MS) return Promise.resolve();
  refreshing = (async () => {
    const res = await fetch(SHELL_URL, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) throw new Error(`shell: ${res.status}`);
    const html = await res.clone().text();
    const assets = [...new Set(html.match(/\/_next\/static\/[^"'\\\s)<>]+/g) || [])];
    const name = `${SHELL_PREFIX}${Date.now()}`;
    const cache = await caches.open(name);
    await Promise.all(
      assets.map(async (url) => {
        const hit = await caches.match(url);
        const file = hit || (await fetch(url));
        if (file.ok) await cache.put(url, file);
      }),
    );
    await cache.put(SHELL_URL, res);
    for (const key of await caches.keys()) if (key.startsWith(SHELL_PREFIX) && key !== name) await caches.delete(key);
    lastRefresh = Date.now();
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(navigate(req, url));
  } else if (url.pathname.startsWith("/_next/static/")) {
    // Content-hashed: a cached copy is always right.
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
  }
});

async function navigate(req, url) {
  if (url.pathname === SHELL_URL) {
    const hit = await caches.match(SHELL_URL);
    if (hit) return hit;
    return fetch(req);
  }
  try {
    return await withTimeout(fetch(req), NAV_TIMEOUT_MS);
  } catch (err) {
    // Sign-in links and invites need the server; so does a shell never saved.
    if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/invite/")) throw err;
    if (!(await caches.match(SHELL_URL))) throw err;
    return Response.redirect(`${SHELL_URL}?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
