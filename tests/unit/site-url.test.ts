import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { confirmUrl, siteUrl } from "@/lib/site-url";

describe("siteUrl", () => {
  it("prefers an explicit SITE_URL, normalized to its origin", () => {
    expect(siteUrl({ SITE_URL: "https://rigs.example.com/some/path?x=1", VERCEL_ENV: "production" })).toBe(
      "https://rigs.example.com",
    );
    expect(siteUrl({ SITE_URL: "http://192.168.1.20:3000" })).toBe("http://192.168.1.20:3000");
  });

  it("uses the production domain on Vercel production", () => {
    expect(
      siteUrl({ VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "rig-list.vercel.app", VERCEL_URL: "rig-list-abc123.vercel.app" }),
    ).toBe("https://rig-list.vercel.app");
  });

  it("uses the deployment's own URL on Vercel previews", () => {
    expect(siteUrl({ VERCEL_ENV: "preview", VERCEL_URL: "rig-list-git-x.vercel.app" })).toBe(
      "https://rig-list-git-x.vercel.app",
    );
  });

  it("defaults to localhost in development", () => {
    expect(siteUrl({ NODE_ENV: "development" })).toBe("http://localhost:3000");
  });

  it("refuses to guess in production without config", () => {
    expect(() => siteUrl({ NODE_ENV: "production" })).toThrow(/SITE_URL/);
  });

  it("rejects a non-http SITE_URL", () => {
    expect(() => siteUrl({ SITE_URL: "javascript:alert(1)" })).toThrow();
  });
});

describe("confirmUrl", () => {
  it("points at /auth/confirm on the configured origin with next and invite", () => {
    const url = new URL(confirmUrl({ next: "/?list=abc", inviteToken: "tok_123" }, "https://rigs.example.com"));
    expect(url.origin).toBe("https://rigs.example.com");
    expect(url.pathname).toBe("/auth/confirm");
    expect(url.searchParams.get("next")).toBe("/?list=abc");
    expect(url.searchParams.get("invite")).toBe("tok_123");
  });

  it("omits invite when there is none", () => {
    const url = new URL(confirmUrl({ next: "/" }, "https://rigs.example.com"));
    expect(url.searchParams.has("invite")).toBe(false);
  });
});

describe("sendMagicLink", () => {
  // Regression guard for the header-spoofing finding: the action must build
  // the link from confirmUrl()/siteUrl(), never from request headers.
  const source = readFileSync("app/auth/actions.ts", "utf8");

  it("does not read request headers", () => {
    expect(source).not.toMatch(/from ["']next\/headers["']/);
    expect(source).not.toMatch(/x-forwarded-host|get\(["']origin["']\)|get\(["']host["']\)/i);
  });

  it("builds emailRedirectTo with confirmUrl", () => {
    expect(source).toMatch(/confirmUrl\(/);
    expect(source).toMatch(/emailRedirectTo:\s*confirm\b/);
  });
});
