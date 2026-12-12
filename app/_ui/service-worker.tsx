"use client";

import { useEffect } from "react";

/**
 * Registers public/sw.js (production builds only: in dev it would cache stale
 * code) and, from any live page, asks it to refresh the saved app shell so the
 * offline copy matches the build you're using.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("Service worker:", err));
    if (location.pathname === "/offline" || !navigator.onLine) return;
    void navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: "refresh-shell" }));
  }, []);
  return null;
}
