import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isVercelBuild, parseSignupConfig, skipReason } from "@/lib/signup-config";

// What `vercel env pull` writes into .env.local (system vars, some empty).
const pulled = { VERCEL: "1", VERCEL_ENV: "development", VERCEL_GIT_COMMIT_SHA: "" };

describe("skipReason", () => {
  it("runs locally, even with a .env.local from `vercel env pull`", () => {
    expect(skipReason({})).toBeNull();
    expect(isVercelBuild(pulled)).toBe(false);
    expect(skipReason(pulled)).toBeNull();
    expect(skipReason({ ...pulled, VERCEL_ENV: "preview" })).toBeNull();
  });

  it("skips real Vercel preview builds (git or CLI deploys)", () => {
    expect(skipReason({ VERCEL: "1", CI: "1", VERCEL_ENV: "preview" })).toMatch(/preview/);
    expect(skipReason({ VERCEL: "1", VERCEL_GIT_COMMIT_SHA: "abc123", VERCEL_ENV: "preview" })).toMatch(/preview/);
    expect(skipReason({ VERCEL: "1", CI: "1", VERCEL_ENV: "development" })).not.toBeNull();
  });

  it("runs on real Vercel production builds", () => {
    expect(skipReason({ VERCEL: "1", CI: "1", VERCEL_GIT_COMMIT_SHA: "abc", VERCEL_ENV: "production" })).toBeNull();
  });

  it("ignores CI alone (not on Vercel)", () => {
    expect(skipReason({ CI: "true", VERCEL_ENV: "preview" })).toBeNull();
  });
});

describe("parseSignupConfig", () => {
  it("normalizes emails and reads the open flag", () => {
    expect(parseSignupConfig({ ALLOWED_SIGNUP_EMAILS: " A@x.com, ,b@Y.com ", OPEN_SIGNUP: " TRUE " })).toEqual({
      emails: ["a@x.com", "b@y.com"],
      open: true,
    });
    expect(parseSignupConfig({})).toEqual({ emails: [], open: false });
  });
});

describe("sync-signup-config script", () => {
  // No Supabase env on purpose: a run that doesn't skip fails before any network call.
  function run(env: Record<string, string>) {
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => !k.startsWith("VERCEL") && !k.startsWith("NEXT_PUBLIC_SUPABASE") && k !== "SUPABASE_SECRET_KEY" && k !== "CI",
      ),
    );
    return spawnSync(process.execPath, ["--import", "tsx", resolve("scripts/sync-signup-config.ts")], {
      env: { ...clean, ...env } as NodeJS.ProcessEnv,
      encoding: "utf8",
    });
  }

  it("does not silently no-op with a pulled .env.local", () => {
    const result = run(pulled);
    expect(result.stdout).not.toMatch(/skipped/);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/SUPABASE_SECRET_KEY are required/);
  });

  it("skips a real Vercel preview build", () => {
    const result = run({ VERCEL: "1", CI: "1", VERCEL_ENV: "preview" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/skipped \(Vercel preview build\)/);
  });
});
