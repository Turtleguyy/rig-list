import { describe, expect, it } from "vitest";
import { parseCardNumber, parseResearch, type ResearchWire } from "@/lib/research/schema";
import { buildPayload, photoCandidates } from "@/lib/research/payload";
import { extractShareImage, isBlockedAddress } from "@/lib/research/net";
import { awaitingResearch, researchView, withStaleRule, STALE_AFTER_MS, KICK_AFTER_MS } from "@/lib/research-status";
import { describeApiError } from "@/lib/research/errors";
import Anthropic from "@anthropic-ai/sdk";
import { userPrompt } from "@/lib/research/prompt";

const wire = (over: Partial<ResearchWire> = {}): ResearchWire => ({
  card: [
    { field: "year", value: "2026", source_url: "https://maker.example/414" },
    { field: "price", value: "$139,998", source_url: "https://dealer.example/1" },
    { field: "dry_weight_lb", value: "19,000 lb", source_url: "https://maker.example/414" },
    { field: "truck_class", value: "1-ton dually", source_url: "https://maker.example/414" },
    { field: "master", value: "Front, king", source_url: "https://maker.example/414" },
  ],
  verdict: "Fails the must-have. Otherwise solid.",
  tone: "no",
  criteria: [{ criterion_id: "c1", result: "no", note: "Loft only", source_url: "https://maker.example/414" }],
  details: [
    { section: "Full specs", label: "Tanks", value: "Fresh 87 gal", source_url: "https://maker.example/414" },
    { section: "Full specs", label: "Beds", value: "  ", source_url: null },
  ],
  listings: [
    { url: "https://dealer.example/1", price: 139998, location: "Surprise, AZ", seller: "Dealer", note: "" },
    { url: "javascript:alert(1)", price: 1, location: null, seller: null, note: "" },
  ],
  found_tour_url: "https://www.tiktok.com/@someone/video/1",
  manufacturer_url: "https://maker.example/414",
  ...over,
});

describe("parseResearch", () => {
  it("types card values and keeps their sources", () => {
    const out = parseResearch(wire());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.card.price).toEqual({ value: 139998, source_url: "https://dealer.example/1" });
    expect(out.result.card.dry_weight_lb?.value).toBe(19000);
    expect(out.result.card.year?.value).toBe(2026);
    expect(out.result.card.length_ft).toBeUndefined(); // not found = not written
  });

  it("rejects the whole answer when a value is junk (never writes partial junk)", () => {
    const bad = wire({ card: [{ field: "length_ft", value: "about 42 feet-ish", source_url: "https://x.example" }] });
    expect(parseResearch(bad)).toMatchObject({ ok: false });
    const noSource = wire({ card: [{ field: "price", value: "1000", source_url: "not a url" }] });
    expect(parseResearch(noSource)).toMatchObject({ ok: false });
    const truck = wire({ card: [{ field: "truck_class", value: "big", source_url: "https://x.example" }] });
    expect(parseResearch(truck)).toMatchObject({ ok: false });
    expect(parseResearch({ card: [] })).toMatchObject({ ok: false });
  });

  it("rejects a field given twice", () => {
    const twice = wire({
      card: [
        { field: "price", value: "1", source_url: "https://a.example" },
        { field: "price", value: "2", source_url: "https://b.example" },
      ],
    });
    expect(parseResearch(twice)).toMatchObject({ ok: false });
  });

  it("parses the number shapes the model writes", () => {
    expect(parseCardNumber("14,995")).toBe(14995);
    expect(parseCardNumber("$66,995")).toBe(66995);
    expect(parseCardNumber("42.83 ft")).toBe(42.83);
    expect(parseCardNumber("41' 6\"")).toBeNull();
    expect(parseCardNumber("")).toBeNull();
  });
});

describe("buildPayload", () => {
  const result = (() => {
    const out = parseResearch(wire());
    if (!out.ok) throw new Error(out.error);
    return out.result;
  })();

  it("sends card fields, verdict and tone, and listing links (only http)", () => {
    const p = buildPayload(result, { tour_urls: [], found_tour_urls: [] });
    expect(p.fields.price).toEqual({ value: 139998, source_url: "https://dealer.example/1" });
    expect(p.fields.verdict.value).toBe("Fails the must-have. Otherwise solid.");
    expect(p.fields.tone.value).toBe("no");
    expect(p.fields.listing_urls.value).toEqual(["https://dealer.example/1"]);
  });

  it("adds a found tour to earlier finds, but never one we sent ourselves", () => {
    const tour = "https://www.tiktok.com/@someone/video/1";
    expect(buildPayload(result, { tour_urls: [], found_tour_urls: ["https://y.example/a"] }).fields.found_tour_urls.value).toEqual([
      "https://y.example/a",
      tour,
    ]);
    expect(buildPayload(result, { tour_urls: [tour], found_tour_urls: [] }).fields.found_tour_urls).toBeUndefined();
  });

  it("drops empty detail lines and lists the listings under For sale", () => {
    const p = buildPayload(result, { tour_urls: [], found_tour_urls: [] });
    expect(p.details.map((d) => `${d.section}|${d.label}|${d.value}`)).toEqual([
      "Full specs|Tanks|Fresh 87 gal",
      "For sale|Dealer · Surprise, AZ|$139,998",
    ]);
  });

  it("one line per section and label: duplicate listings and repeated labels collapse", () => {
    const out = parseResearch(
      wire({
        details: [
          { section: "Full specs", label: "Tanks", value: "Fresh 87 gal", source_url: null },
          { section: "full specs", label: "TANKS", value: "Fresh 90 gal", source_url: null },
        ],
        listings: [
          { url: "https://dealer.example/1", price: 139998, location: "Surprise, AZ", seller: "Dealer", note: "" },
          { url: "https://dealer.example/2", price: 141298, location: "Surprise, AZ", seller: "Dealer", note: "" },
        ],
      }),
    );
    if (!out.ok) throw new Error(out.error);
    const p = buildPayload(out.result, { tour_urls: [], found_tour_urls: [] });
    expect(p.details.map((d) => `${d.section}|${d.label}|${d.value}`)).toEqual([
      "Full specs|Tanks|Fresh 87 gal",
      "For sale|Dealer · Surprise, AZ|$139,998",
    ]);
    // Both listings still link from the card.
    expect(p.fields.listing_urls.value).toEqual(["https://dealer.example/1", "https://dealer.example/2"]);
  });

  it("one answer per criterion: a repeated one would fail the whole write", () => {
    const out = parseResearch(
      wire({
        criteria: [
          { criterion_id: "c1", result: "no", note: "first", source_url: null },
          { criterion_id: "c1", result: "yes", note: "again", source_url: null },
          { criterion_id: "c2", result: "partial", note: "", source_url: null },
        ],
      }),
    );
    if (!out.ok) throw new Error(out.error);
    const p = buildPayload(out.result, { tour_urls: [], found_tour_urls: [] });
    expect(p.criteria.map((c) => `${c.criterion_id}:${c.result}`)).toEqual(["c1:no", "c2:partial"]);
  });

  it("tries every listing for the photo, not just the first few", () => {
    const listings = [1, 2, 3, 4, 5].map((n) => ({
      url: `https://dealer${n}.example/`,
      price: null,
      location: null,
      seller: null,
      note: "",
    }));
    const out = parseResearch(wire({ listings }));
    if (!out.ok) throw new Error(out.error);
    expect(photoCandidates(out.result)).toEqual(["https://maker.example/414", ...listings.map((l) => l.url)]);
  });

  it("tries the manufacturer's page for the photo first", () => {
    expect(photoCandidates(result)).toEqual(["https://maker.example/414", "https://dealer.example/1"]);
  });
});

describe("photo fetch guards", () => {
  it("blocks private, loopback, link-local and metadata addresses", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "not-an-ip"]) {
      expect(isBlockedAddress(a), a).toBe(true);
    }
    for (const a of ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]) {
      expect(isBlockedAddress(a), a).toBe(false);
    }
  });

  it("finds og:image, falling back to twitter:image, resolved against the page", () => {
    expect(extractShareImage('<meta content="/img/a.jpg" property="og:image">', "https://maker.example/p/1")).toBe(
      "https://maker.example/img/a.jpg",
    );
    expect(extractShareImage("<meta name='twitter:image' content='https://cdn.example/b.png?x=1&amp;y=2'>", "https://m.example")).toBe(
      "https://cdn.example/b.png?x=1&y=2",
    );
    expect(extractShareImage('<meta property="og:image" content="data:image/png;base64,AAAA">', "https://m.example")).toBeNull();
    expect(extractShareImage("<p>no meta</p>", "https://m.example")).toBeNull();
  });
});

describe("stale jobs", () => {
  const base = { research_error: null, created_at: "2026-12-12T10:00:00Z" };
  const started = Date.parse("2026-12-12T10:00:00Z");

  it("a run past 6 minutes reads as failed: Research timed out", () => {
    const rig = { ...base, research_status: "running" as const, research_started_at: "2026-12-12T10:00:00Z" };
    expect(withStaleRule(rig, started + STALE_AFTER_MS - 1).research_status).toBe("running");
    expect(withStaleRule(rig, started + STALE_AFTER_MS + 1)).toMatchObject({
      research_status: "failed",
      research_error: "Research timed out",
    });
    expect(researchView(rig, started + STALE_AFTER_MS + 1)).toEqual({ kind: "failed", error: "Research timed out" });
  });

  it("a new rig reads as researching for a minute, then as not researched (its start was lost)", () => {
    const rig = { ...base, research_status: "pending" as const, research_started_at: null };
    expect(researchView(rig, started + 1000)).toEqual({ kind: "busy", label: "Researching…" });
    expect(awaitingResearch(rig, started + 1000)).toBe(true);
    expect(researchView(rig, started + KICK_AFTER_MS + 1)).toEqual({ kind: "idle" });
    expect(awaitingResearch(rig, started + KICK_AFTER_MS + 1)).toBe(false);
  });

  it("a rig added before research existed is not researched, and nothing waits for it", () => {
    const old = { ...base, created_at: "2026-11-01T10:00:00Z", research_status: "pending" as const, research_started_at: null };
    expect(researchView(old, started)).toEqual({ kind: "idle" });
    expect(awaitingResearch(old, started)).toBe(false);
  });

  it("only a live run or a just-added rig keeps the list waiting", () => {
    const at = (research_status: "running" | "done" | "failed", research_started_at: string | null = null) => ({
      ...base,
      research_status,
      research_started_at,
    });
    expect(awaitingResearch(at("running", "2026-12-12T10:00:00Z"), started + 1000)).toBe(true);
    expect(awaitingResearch(at("running", "2026-12-12T10:00:00Z"), started + STALE_AFTER_MS + 1)).toBe(false);
    expect(awaitingResearch(at("done"), started)).toBe(false);
    expect(awaitingResearch(at("failed"), started)).toBe(false);
  });
});

describe("API errors", () => {
  it("our own time limit reads as timed out, not as a network failure", () => {
    expect(describeApiError(new Anthropic.APIUserAbortError(), true)).toBe("Research timed out");
    expect(describeApiError(new Anthropic.APIUserAbortError(), false)).toBe("Research timed out");
    expect(describeApiError(new DOMException("signal timed out", "TimeoutError"), true)).toBe("Research timed out");
  });

  it("a dropped connection still says so", () => {
    expect(describeApiError(new Anthropic.APIConnectionError({ message: "socket hang up" }), false)).toBe(
      "The AI service failed (network).",
    );
  });
});

describe("prompt", () => {
  it("is built from the list's own context and criteria", () => {
    const text = userPrompt({
      nameRaw: "2026 Example 1",
      tourUrls: ["https://t.example/1"],
      listingUrls: [],
      context: "Two adults, one dog.",
      criteria: [{ id: "abc", name: "Dog space", description: "Room for a crate", kind: "must" }],
    });
    expect(text).toContain("Rig: 2026 Example 1");
    expect(text).toContain("Two adults, one dog.");
    expect(text).toContain("id abc · MUST-HAVE · Dog space: Room for a crate");
    expect(text).toContain("https://t.example/1");
  });
});
