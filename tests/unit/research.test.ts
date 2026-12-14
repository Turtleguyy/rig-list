import { describe, expect, it } from "vitest";
import { parseCardNumber, parseListings, parseSpecs, type ListingsWire, type SpecsWire } from "@/lib/research/schema";
import {
  buildFinishPayload,
  buildListingsPayload,
  buildSpecsPayload,
  photoCandidates,
} from "@/lib/research/payload";
import { extractShareImage, isBlockedAddress } from "@/lib/research/net";
import { awaitingResearch, researchView, withStaleRule, STALE_AFTER_MS, KICK_AFTER_MS } from "@/lib/research-status";
import { describeApiError } from "@/lib/research/errors";
import Anthropic from "@anthropic-ai/sdk";
import { listingsPrompt, specsPrompt } from "@/lib/research/prompt";
import { activityLine, keepNewerProgress, newerProgress, readProgress, startProgress } from "@/lib/research/progress";

const specsWire = (over: Partial<SpecsWire> = {}): SpecsWire => ({
  card: [
    { field: "year", value: "2026", source_url: "https://maker.example/414" },
    { field: "dry_weight_lb", value: "19,000 lb", source_url: "https://maker.example/414" },
    { field: "truck_class", value: "1-ton dually", source_url: "https://maker.example/414" },
    { field: "master", value: "Front, king", source_url: "https://maker.example/414" },
  ],
  criteria: [{ criterion_id: "c1", result: "no", note: "Loft only", source_url: "https://maker.example/414" }],
  details: [
    { section: "Full specs", label: "Tanks", value: "Fresh 87 gal", source_url: "https://maker.example/414" },
    { section: "Full specs", label: "Beds", value: "  ", source_url: null },
  ],
  manufacturer_url: "https://maker.example/414",
  ...over,
});

const listingsWire = (over: Partial<ListingsWire> = {}): ListingsWire => ({
  card: [
    { field: "price", value: "$139,998", source_url: "https://dealer.example/1" },
    { field: "location", value: "Surprise, AZ", source_url: "https://dealer.example/1" },
  ],
  price_line: { value: "$139,998 street at a dealer in Surprise, AZ", source_url: "https://dealer.example/1" },
  listings: [
    { url: "https://dealer.example/1", price: 139998, location: "Surprise, AZ", seller: "Dealer", note: "" },
    { url: "javascript:alert(1)", price: 1, location: null, seller: null, note: "" },
  ],
  ...over,
});

function ok<T>(out: { ok: true; result: T } | { ok: false; error: string }): T {
  if (!out.ok) throw new Error(out.error);
  return out.result;
}

const shortIds = new Map([
  ["c1", "11111111-1111-4111-8111-111111111111"],
  ["c2", "22222222-2222-4222-8222-222222222222"],
]);
const [C1, C2] = [...shortIds.values()];

describe("parsing each part", () => {
  it("types card values and keeps their sources", () => {
    const specs = ok(parseSpecs(specsWire()));
    expect(specs.card.dry_weight_lb).toEqual({ value: 19000, source_url: "https://maker.example/414" });
    expect(specs.card.year?.value).toBe(2026);
    expect(specs.card.length_ft).toBeUndefined(); // not found = not written
    const listings = ok(parseListings(listingsWire()));
    expect(listings.card.price).toEqual({ value: 139998, source_url: "https://dealer.example/1" });
  });

  it("rejects the whole part when a value is junk (never writes partial junk)", () => {
    const bad = specsWire({ card: [{ field: "length_ft", value: "about 42 feet-ish", source_url: "https://x.example" }] });
    expect(parseSpecs(bad)).toMatchObject({ ok: false });
    const noSource = listingsWire({ card: [{ field: "price", value: "1000", source_url: "not a url" }] });
    expect(parseListings(noSource)).toMatchObject({ ok: false });
    const truck = specsWire({ card: [{ field: "truck_class", value: "big", source_url: "https://x.example" }] });
    expect(parseSpecs(truck)).toMatchObject({ ok: false });
    expect(parseSpecs({ card: [] })).toMatchObject({ ok: false });
  });

  it("a part can't return another part's fields", () => {
    const price = specsWire({ card: [{ field: "price" as "year", value: "1000", source_url: "https://x.example" }] });
    expect(parseSpecs(price)).toMatchObject({ ok: false });
  });

  it("rejects a field given twice", () => {
    const twice = listingsWire({
      card: [
        { field: "price", value: "1", source_url: "https://a.example" },
        { field: "price", value: "2", source_url: "https://b.example" },
      ],
    });
    expect(parseListings(twice)).toMatchObject({ ok: false });
  });

  it("parses the number shapes the model writes", () => {
    expect(parseCardNumber("14,995")).toBe(14995);
    expect(parseCardNumber("$66,995")).toBe(66995);
    expect(parseCardNumber("42.83 ft")).toBe(42.83);
    expect(parseCardNumber("41' 6\"")).toBeNull();
    expect(parseCardNumber("")).toBeNull();
  });
});

describe("specs part", () => {
  it("writes the spec fields, its answers (mapped to the list's ids) and its own sections", () => {
    const p = buildSpecsPayload(ok(parseSpecs(specsWire())), shortIds);
    expect(p.fields.dry_weight_lb).toEqual({ value: 19000, source_url: "https://maker.example/414" });
    expect(p.fields.verdict).toBeUndefined(); // the verdict step writes that
    expect(p.criteria).toEqual([{ criterion_id: C1, result: "no", note: "Loft only", source_url: "https://maker.example/414" }]);
    expect(p.sections).toEqual(["Full specs", "Truck & payload", "A/C"]);
    expect(p.details?.map((d) => `${d.section}|${d.label}|${d.value}`)).toEqual(["Full specs|Tanks|Fresh 87 gal"]);
  });

  it("drops lines outside its sections (a later run could never replace them), and fixes the section's case", () => {
    const p = buildSpecsPayload(
      ok(
        parseSpecs(
          specsWire({
            details: [
              { section: "full specs", label: "Tanks", value: "Fresh 87 gal", source_url: null },
              { section: "For sale", label: "Price", value: "$1", source_url: null },
              { section: "Ideas", label: "", value: "Nice", source_url: null },
            ],
          }),
        ),
      ),
      shortIds,
    );
    expect(p.details?.map((d) => `${d.section}|${d.label}`)).toEqual(["Full specs|Tanks"]);
  });

  it("one line per section and label", () => {
    const p = buildSpecsPayload(
      ok(
        parseSpecs(
          specsWire({
            details: [
              { section: "Full specs", label: "Tanks", value: "Fresh 87 gal", source_url: null },
              { section: "Full specs", label: "TANKS", value: "Fresh 90 gal", source_url: null },
            ],
          }),
        ),
      ),
      shortIds,
    );
    expect(p.details?.map((d) => d.value)).toEqual(["Fresh 87 gal"]);
  });

  it("one answer per criterion, and none for ids the list doesn't have", () => {
    const p = buildSpecsPayload(
      ok(
        parseSpecs(
          specsWire({
            criteria: [
              { criterion_id: "c1", result: "no", note: "first", source_url: null },
              { criterion_id: "c1", result: "yes", note: "again", source_url: null },
              { criterion_id: " c2 ", result: "partial", note: "", source_url: "not a url" },
              { criterion_id: "c9", result: "yes", note: "", source_url: null },
            ],
          }),
        ),
      ),
      shortIds,
    );
    expect(p.criteria?.map((c) => `${c.criterion_id}:${c.result}:${c.source_url}`)).toEqual([`${C1}:no:null`, `${C2}:partial:null`]);
  });
});

describe("listings part", () => {
  it("writes the price fields, listing links (only http) and the For sale lines, price line first", () => {
    const p = buildListingsPayload(ok(parseListings(listingsWire())));
    expect(p.fields.price).toEqual({ value: 139998, source_url: "https://dealer.example/1" });
    expect(p.fields.listing_urls.value).toEqual(["https://dealer.example/1"]);
    expect(p.sections).toEqual(["For sale"]);
    expect(p.details?.map((d) => `${d.section}|${d.label}|${d.value}`)).toEqual([
      "For sale|Price|$139,998 street at a dealer in Surprise, AZ",
      "For sale|Dealer · Surprise, AZ|$139,998",
    ]);
  });

  it("duplicate listings collapse to one line, but both still link from the card", () => {
    const p = buildListingsPayload(
      ok(
        parseListings(
          listingsWire({
            price_line: null,
            listings: [
              { url: "https://dealer.example/1", price: 139998, location: "Surprise, AZ", seller: "Dealer", note: "" },
              { url: "https://dealer.example/2", price: 141298, location: "Surprise, AZ", seller: "Dealer", note: "" },
            ],
          }),
        ),
      ),
    );
    expect(p.details?.map((d) => `${d.label}|${d.value}`)).toEqual(["Dealer · Surprise, AZ|$139,998"]);
    expect(p.fields.listing_urls.value).toEqual(["https://dealer.example/1", "https://dealer.example/2"]);
  });
});

describe("listings part, found nothing", () => {
  it("leaves the last run's For sale lines alone (its price and links stay too)", () => {
    const p = buildListingsPayload(ok(parseListings(listingsWire({ card: [], price_line: null, listings: [] }))));
    expect(p).toEqual({ fields: {} });
  });
});

describe("verdict step", () => {
  const criteria = [{ id: C1 }, { id: C2 }, { id: "33333333-3333-4333-8333-333333333333" }];
  const verdict = { verdict: " Fails the must-have. ", tone: "no" as const };

  it("keeps a sourced answer from the specs, and takes the verdict step's where the specs didn't settle it", () => {
    const p = buildFinishPayload(
      criteria,
      [
        { criterion_id: C1, result: "no", note: "Loft only", source_url: "https://maker.example/414" },
        { criterion_id: C2, result: "unknown", note: "Price is looked up separately", source_url: null },
      ],
      [
        { criterion_id: C1, result: "yes", note: "judge says yes" },
        { criterion_id: C2, result: "yes", note: "Under budget at $139,998" },
      ],
      verdict,
      new Set(["33333333-3333-4333-8333-333333333333"]),
      null,
    );
    expect(p.criteria).toEqual([
      { criterion_id: C1, result: "no", note: "Loft only", source_url: "https://maker.example/414" },
      { criterion_id: C2, result: "yes", note: "Under budget at $139,998", source_url: null },
    ]);
    expect(p.fields.verdict.value).toBe("Fails the must-have.");
    expect(p.fields.tone.value).toBe("no");
    expect(p.finish).toBe(true);
    expect(p.keep_sections).toEqual(["Full specs", "Truck & payload", "A/C", "For sale"]);
    expect(p.error).toBeNull();
  });

  it("an unknown from the specs stands if the verdict step gave nothing; a failed price search is reported", () => {
    const p = buildFinishPayload(
      criteria.slice(0, 1),
      [{ criterion_id: C1, result: "unknown", note: "Not stated", source_url: null }],
      [],
      verdict,
      new Set(),
      "Found the specs, but the price search failed: Research timed out",
    );
    expect(p.criteria?.map((c) => c.result)).toEqual(["unknown"]);
    expect(p.error).toContain("price search failed");
  });
});

describe("photo", () => {
  it("tries the manufacturer's page first, then every listing", () => {
    const listings = [1, 2, 3, 4, 5].map((n) => `https://dealer${n}.example/`);
    expect(photoCandidates("https://maker.example/414", listings)).toEqual(["https://maker.example/414", ...listings]);
    expect(photoCandidates(null, ["javascript:x", "https://d.example/"])).toEqual(["https://d.example/"]);
  });
});

describe("progress", () => {
  it("says what a part is doing: what a search is for, which site a page is from", () => {
    expect(activityLine("listings", "web_search", { query: "2026 Solitude 414LJMJ for sale near me cheap" })).toBe("Searching for listings…");
    expect(activityLine("specs", "web_fetch", { url: "https://www.grandesignrv.com/fifth-wheels/solitude" })).toBe("Reading grandesignrv.com…");
    expect(activityLine("specs", "web_fetch", { url: "nope" })).toBe("Reading a page…");
    expect(activityLine("specs", "code_execution", {})).toBeNull();
  });

  it("reads a stored progress back, and anything else as none", () => {
    const p = startProgress(1000);
    expect(readProgress(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(readProgress(null)).toBeNull();
    expect(readProgress({ at: "x" })).toBeNull();
    expect(readProgress({ at: 1, steps: { specs: "bogus" }, now: 5 })).toEqual({
      at: 1,
      steps: { specs: "waiting", listings: "waiting", verdict: "waiting" },
      now: null,
    });
  });

  it("a re-read of the list doesn't step a running rig's progress back", () => {
    const run = { id: "r1", research_status: "running", research_started_at: "2026-12-14T10:00:00Z" };
    const older = { ...run, research_progress: { ...startProgress(1000), now: "old" } };
    const newer = { ...run, research_progress: { ...startProgress(2000), now: "new" } };
    expect(keepNewerProgress([older], [newer])[0].research_progress).toEqual(newer.research_progress);
    expect(keepNewerProgress([newer], [older])[0].research_progress).toEqual(newer.research_progress);
    // A new run, or one that's over, takes the read as it is.
    expect(keepNewerProgress([{ ...older, research_started_at: "2026-12-14T11:00:00Z" }], [newer])[0].research_progress).toEqual(older.research_progress);
    expect(keepNewerProgress([{ ...run, research_status: "done", research_progress: null }], [newer])[0].research_progress).toBeNull();
  });

  it("the newer copy wins", () => {
    const a = { ...startProgress(1000), now: "old" };
    const b = { ...startProgress(2000), now: "new" };
    expect(newerProgress(a, b)?.now).toBe("new");
    expect(newerProgress(b, a)?.now).toBe("new");
    expect(newerProgress(null, a)?.now).toBe("old");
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

describe("prompts", () => {
  const input = {
    nameRaw: "2026 Example 1",
    tourUrls: ["https://t.example/1"],
    listingUrls: ["https://l.example/1"],
    context: "Two adults, one dog.",
    criteria: [{ id: "abc", name: "Dog space", description: "Room for a crate", kind: "must" as const }],
  };

  it("the specs lookup gets the list's own context and criteria", () => {
    const text = specsPrompt(input);
    expect(text).toContain("Rig: 2026 Example 1");
    expect(text).toContain("Two adults, one dog.");
    expect(text).toContain("id abc · MUST-HAVE · Dog space: Room for a crate");
    expect(text).toContain("https://t.example/1");
  });

  it("the price lookup gets only what it needs (nothing about who's shopping)", () => {
    expect(listingsPrompt(input)).not.toContain("Two adults");
    expect(listingsPrompt(input)).toContain("https://l.example/1");
  });
});
