// Made-up fixtures only: no data from the old tracker goes in the repo.
import { describe, expect, it } from "vitest";
import { checkSeed, expectedCounts, mapRig, nameRaw, splitDetail, truckClass, type OldRig, type Seed } from "@/scripts/import-old-map";

const seed: Seed = {
  context: "Two adults and a kid.",
  groups: { top: "Top list", twoBedrooms: "Two bedrooms" },
  criteria: [
    { role: "kidRoom", name: "Kid's room", description: "Door", kind: "must" },
    { role: "office", name: "Shared office", description: "Two desks", kind: "must" },
  ],
  kidRoomDetailLabel: "Kid",
  officeDetailLabel: "Office",
};

const old: OldRig = {
  year: 2025,
  make: "Acme",
  model: "Roamer 380 (aka 381)",
  type: "Fifth wheel",
  price: 59995,
  location: "Nowhere, KS",
  seller: "Dealer",
  lengthFt: 40,
  dryWeight: 13000,
  sleeps: 6,
  url: "https://dealer.example/1",
  url2: "https://dealer.example/1",
  tour: "https://video.example/a",
  tourFound: "https://video.example/b",
  tourFound2: "",
  kidSpace: "Rear bunk room with a door",
  kidRoom: true,
  truck: "1-ton dually (3,200 pin)",
  ac: "Std: 2",
  slidesIn: "4 slides: fridge ✔",
  master: "Front king",
  loft: "Over the living room",
  unique: "Two baths",
  status: "Favorite",
  tone: "win",
  verdict: "Good one. Second sentence.",
  notes: "  Liked it  ",
  details: ["Price: $59,995", "Kid: bunk room 6'5\" wide", "Office: dinette desk", "no label here"],
  shortlist: false,
  shortlist2: true,
  photo: "photos/roamer.jpg",
  photoLink: "https://maker.example/roamer",
  addedAt: "2026-11-01T10:00:00.000Z",
};

describe("truckClass", () => {
  it.each([
    ["1-ton dually (3,240 pin)", "1-ton dually"],
    ["1-ton dually, upper-spec (diesel F-350 DRW)", "1-ton dually"],
    ["1-ton — SRW borderline, dually comfortable", "1-ton"],
    ["1-ton (pin ~2,500–2,950)", "1-ton"],
    ["¾-ton", "3/4"],
    ["Half-ton", "half"],
    ["Half-ton (max tow) or ¾-ton", "half"],
    ["Hauler — delivered by a toter, no truck to buy", null],
    ["Semi tractor (HDT) — and a CDL in some states", null],
    ["", null],
    [undefined, null],
  ])("%s → %s", (input, want) => {
    expect(truckClass(input)).toBe(want);
  });
});

describe("splitDetail", () => {
  it("splits on the first colon only", () => {
    expect(splitDetail("Price: $1: maybe")).toEqual({ label: "Price", value: "$1: maybe" });
  });
  it("keeps an unlabelled line as a note", () => {
    expect(splitDetail("just text")).toEqual({ label: "Note", value: "just text" });
  });
});

describe("mapRig", () => {
  const m = mapRig("acme-roamer-380", old, seed);

  it("maps the card fields", () => {
    expect(m.rig).toMatchObject({
      legacy_id: "acme-roamer-380",
      name_raw: "2025 Acme Roamer 380 (aka 381)",
      price: 59995,
      length_ft: 40,
      dry_weight_lb: 13000,
      truck_class: "1-ton dually",
      status: "Favorite",
      tone: "win",
      research_status: "done",
      created_at: "2026-11-01T10:00:00.000Z",
    });
  });

  it("dedupes and drops empty links; ours and found tours stay apart", () => {
    expect(m.rig.listing_urls).toEqual(["https://dealer.example/1"]);
    expect(m.rig.tour_urls).toEqual(["https://video.example/a"]);
    expect(m.rig.found_tour_urls).toEqual(["https://video.example/b"]);
  });

  it("claims every imported value as ours, but not status or bookkeeping", () => {
    expect(m.fields).toContain("price");
    expect(m.fields).toContain("found_tour_urls");
    expect(m.fields).not.toContain("status");
    expect(m.fields).not.toContain("legacy_id");
    expect(m.fields).not.toContain("research_status");
  });

  it("files details under the spec's sections, kid and office lines included", () => {
    const by = (s: string) => m.details.filter((d) => d.section === s).map((d) => `${d.label}=${d.value}`);
    expect(by("Full specs")).toEqual([
      "Price=$59,995",
      "Kid=bunk room 6'5\" wide",
      "Office=dinette desk",
      "Note=no label here",
      "Loft=Over the living room",
      "Unique=Two baths",
    ]);
    expect(by("Truck & payload")).toEqual(["Truck=1-ton dually (3,200 pin)"]);
    expect(by("A/C")).toEqual(["A/C=Std: 2"]);
    expect(by("Travel days · slides in")).toEqual(["Slides in=4 slides: fridge ✔"]);
    expect(m.details.map((d) => d.position)).toEqual(m.details.map((_, i) => i));
  });

  it("maps kidRoom to the kid's-room result and the Office line to an unverified unknown", () => {
    expect(m.criteria).toEqual([
      { role: "kidRoom", result: "yes", note: "Rear bunk room with a door", verified: true },
      { role: "office", result: "unknown", note: "dinette desk", verified: false },
    ]);
    expect(mapRig("x", { ...old, kidRoom: false }, seed).criteria[0].result).toBe("no");
  });

  it("leaves a missing kidRoom unknown (unverified), with the kid detail line if kidSpace is empty", () => {
    const k = mapRig("x", { ...old, kidRoom: undefined, kidSpace: "" }, seed).criteria[0];
    expect(k).toEqual({ role: "kidRoom", result: "unknown", note: "bunk room 6'5\" wide", verified: false });
  });

  it("adds no office result without an Office line", () => {
    expect(mapRig("x", { ...old, details: ["Price: 1"] }, seed).criteria.map((c) => c.role)).toEqual(["kidRoom"]);
  });

  it("groups: shortlist wins, then shortlist2, else none", () => {
    expect(m.group).toBe("twoBedrooms");
    expect(mapRig("x", { ...old, shortlist: true }, seed).group).toBe("top");
    expect(mapRig("x", { ...old, shortlist2: false }, seed).group).toBeNull();
  });

  it("trims the note and drops an empty one", () => {
    expect(m.note).toBe("Liked it");
    expect(mapRig("x", { ...old, notes: "   " }, seed).note).toBeNull();
  });

  it("points at the photo file and its source page", () => {
    expect(m.photo).toEqual({ file: "roamer.jpg", sourceUrl: "https://maker.example/roamer" });
    expect(mapRig("x", { ...old, photo: undefined }, seed).photo).toBeNull();
  });

  it("falls back on unknown status/tone and skips a bad addedAt", () => {
    const r = mapRig("x", { ...old, status: "Maybe", tone: "great", addedAt: "yesterday" }, seed).rig;
    expect(r.status).toBe("New");
    expect(r.tone).toBeNull();
    expect(r).not.toHaveProperty("created_at");
  });

  it("names a rig from year, make and model, or its old id", () => {
    expect(nameRaw({ year: 2024, make: "A", model: "B" })).toBe("2024 A B");
    expect(mapRig("old-id", {}, seed).rig.name_raw).toBe("old-id");
  });
});

describe("expectedCounts", () => {
  it("counts what the import should write", () => {
    const rigs = [
      mapRig("a", { ...old, shortlist: true }, seed),
      mapRig("b", old, seed),
      mapRig("c", { ...old, shortlist2: false, notes: "", photo: undefined, details: [] }, seed),
    ];
    expect(expectedCounts(rigs)).toMatchObject({
      rigs: 3,
      top: 1,
      twoBedrooms: 1,
      importedNotes: 2,
      photos: 2,
      kidRoomResults: 3,
      officeResults: 2,
    });
  });
});

describe("checkSeed", () => {
  it("accepts a complete seed", () => {
    expect(checkSeed(seed)).toBe(seed);
  });
  it("names what's missing", () => {
    expect(() => checkSeed({ ...seed, criteria: [seed.criteria[0]], officeDetailLabel: "" })).toThrow(
      /role "office".*officeDetailLabel/,
    );
  });
});
