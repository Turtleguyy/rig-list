import { afterEach, describe, expect, it, vi } from "vitest";
import { analyticsConfig, capture, eventBody, isFirstSignIn } from "@/lib/analytics";
import { dailyLimit } from "@/lib/ai-budget";

describe("analyticsConfig", () => {
  it("is off without a key", () => {
    expect(analyticsConfig({})).toBeNull();
    expect(analyticsConfig({ NEXT_PUBLIC_POSTHOG_KEY: "  " })).toBeNull();
  });
  it("is off on a server with ANALYTICS_OFF=1 (the browser tests)", () => {
    expect(analyticsConfig({ NEXT_PUBLIC_POSTHOG_KEY: "phc_x", ANALYTICS_OFF: "1" })).toBeNull();
  });
  it("defaults to PostHog's US cloud, and takes another host without a trailing slash", () => {
    expect(analyticsConfig({ NEXT_PUBLIC_POSTHOG_KEY: "phc_x" })).toEqual({ key: "phc_x", host: "https://us.i.posthog.com" });
    expect(analyticsConfig({ NEXT_PUBLIC_POSTHOG_KEY: "phc_x", NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com/" })?.host).toBe(
      "https://eu.i.posthog.com",
    );
  });
});

describe("eventBody", () => {
  it("is what PostHog's capture endpoint takes, with only the given properties", () => {
    const body = eventBody("phc_x", "rig_added", "user-1", { list_id: "list-1", has_tour: true });
    expect(body).toMatchObject({
      api_key: "phc_x",
      event: "rig_added",
      distinct_id: "user-1",
      properties: { list_id: "list-1", has_tour: true, $lib: "rig-list", source: "server" },
    });
    expect(Date.parse(body.timestamp)).not.toBeNaN();
  });
});

describe("capture", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it("sends nothing without a key or a user", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    await capture("note_saved", "user-1");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_x");
    await capture("note_saved", null);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("posts one event, and a failure never reaches the caller", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_x");
    vi.stubEnv("ANALYTICS_OFF", "");
    await expect(capture("invite_created", "user-1", { list_id: "l" })).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://us.i.posthog.com/i/v0/e/");
    expect(JSON.parse(init.body)).toMatchObject({ event: "invite_created", distinct_id: "user-1" });
  });
});

describe("isFirstSignIn", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  it("an email confirmed just now: a new account", () => {
    expect(isFirstSignIn({ email_confirmed_at: "2026-12-15T11:59:30Z" }, now)).toBe(true);
  });
  it("confirmed long ago, or never: not new", () => {
    expect(isFirstSignIn({ email_confirmed_at: "2026-12-01T10:00:00Z" }, now)).toBe(false);
    expect(isFirstSignIn({ email_confirmed_at: null }, now)).toBe(false);
    expect(isFirstSignIn({}, now)).toBe(false);
  });
});

describe("dailyLimit", () => {
  it("each AI job has its own default", () => {
    expect(dailyLimit("research", {})).toBe(40);
    expect(dailyLimit("recheck", {})).toBe(400);
    expect(dailyLimit("highlights", {})).toBe(200);
  });
  it("reads a positive whole number from its env var, else the default", () => {
    expect(dailyLimit("recheck", { RECHECK_DAILY_LIMIT_PER_LIST: "50" })).toBe(50);
    expect(dailyLimit("recheck", { RECHECK_DAILY_LIMIT_PER_LIST: "-1" })).toBe(400);
    expect(dailyLimit("highlights", { HIGHLIGHTS_DAILY_LIMIT_PER_LIST: "lots" })).toBe(200);
  });
});
