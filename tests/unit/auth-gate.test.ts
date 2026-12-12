import { describe, expect, it } from "vitest";
import { authGate, type GateInput } from "@/lib/auth-gate";

const req = (over: Partial<GateInput>): GateInput => ({
  method: "GET",
  pathname: "/",
  search: "",
  signedIn: false,
  isServerAction: false,
  ...over,
});

describe("authGate", () => {
  it("lets signed-in users through everywhere", () => {
    expect(authGate(req({ signedIn: true }))).toEqual({ kind: "next" });
    expect(authGate(req({ signedIn: true, method: "POST", pathname: "/api/research" }))).toEqual({ kind: "next" });
  });

  it.each(["/login", "/offline", "/invite/abc123", "/auth/confirm"])("leaves public path %s open", (pathname) => {
    expect(authGate(req({ pathname }))).toEqual({ kind: "next" });
  });

  it("does not treat look-alike paths as public", () => {
    expect(authGate(req({ pathname: "/loginx" })).kind).toBe("redirect");
    expect(authGate(req({ pathname: "/invite" })).kind).toBe("redirect");
  });

  it("redirects signed-out page views to /login, keeping where they were going", () => {
    expect(authGate(req({ pathname: "/" }))).toEqual({ kind: "redirect", pathname: "/login", next: null });
    expect(authGate(req({ pathname: "/settings", search: "?tab=1" }))).toEqual({
      kind: "redirect",
      pathname: "/login",
      next: "/settings?tab=1",
    });
    expect(authGate(req({ method: "HEAD", pathname: "/settings" })).kind).toBe("redirect");
    // The query on "/" survives too, so /?list=<id> comes back after sign-in.
    expect(authGate(req({ pathname: "/", search: "?list=abc" }))).toEqual({
      kind: "redirect",
      pathname: "/login",
      next: "/?list=abc",
    });
  });

  it("never redirects a signed-out Server Action or POST (a 307 would replay it on /login)", () => {
    expect(authGate(req({ method: "POST", isServerAction: true }))).toEqual({ kind: "next" });
    expect(authGate(req({ method: "POST", pathname: "/settings" }))).toEqual({ kind: "next" });
    expect(authGate(req({ method: "GET", isServerAction: true }))).toEqual({ kind: "next" });
  });

  it.each(["/robots.txt", "/sitemap.xml", "/manifest.json", "/sw.js", "/site.webmanifest", "/.well-known/security.txt"])(
    "leaves public file %s open when signed out",
    (pathname) => {
      expect(authGate(req({ pathname }))).toEqual({ kind: "next" });
    },
  );

  it("still guards pages and APIs that only look like files", () => {
    expect(authGate(req({ pathname: "/robots" })).kind).toBe("redirect");
    expect(authGate(req({ pathname: "/notes.txt/edit" })).kind).toBe("redirect");
    expect(authGate(req({ pathname: "/api/export.json" }))).toEqual({ kind: "unauthorized" });
  });

  it("answers signed-out API calls with 401", () => {
    expect(authGate(req({ pathname: "/api/research", method: "POST" }))).toEqual({ kind: "unauthorized" });
    expect(authGate(req({ pathname: "/api" }))).toEqual({ kind: "unauthorized" });
  });
});
