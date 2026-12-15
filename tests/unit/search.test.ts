import { describe, expect, it } from "vitest";
import { matches, normalize, queryWords, searchText, type Searchable } from "@/lib/search";

const rig = (over: Partial<Searchable> = {}): Searchable => ({
  name_raw: "2026 Grand Design Solitude 414LJMJ",
  year: 2026,
  make: "Grand Design",
  model: "Solitude 414LJMJ",
  type: "Fifth wheel",
  location: "Pittsburgh, PA",
  seller: "Dealer",
  master: "Front, king",
  verdict: "A strong fit.",
  status: "New",
  ...over,
});
const find = (query: string, r = rig(), extra: string[] = []) => matches(searchText(r, extra), queryWords(query));

describe("quick search", () => {
  it("finds a rig by any part of its name, ignoring case", () => {
    expect(find("solitude")).toBe(true);
    expect(find("GRAND design")).toBe(true);
    expect(find("414")).toBe(true); // part of a floorplan code
    expect(find("414ljmj")).toBe(true);
  });

  it("every word must match, in any order", () => {
    expect(find("solitude pittsburgh")).toBe(true);
    expect(find("pittsburgh 2026")).toBe(true);
    expect(find("solitude denver")).toBe(false);
  });

  it("ignores punctuation and accents", () => {
    expect(find("pittsburgh pa")).toBe(true);
    expect(normalize("Kris & Hillary's Café")).toBe("kris hillarys cafe");
    expect(find("cafe", rig({ location: "Café Springs, CO" }))).toBe(true);
  });

  it("covers the card's values, status, and what's passed in (group, notes, highlights)", () => {
    expect(find("fifth wheel")).toBe(true);
    expect(find("king")).toBe(true);
    expect(find("favorite", rig({ status: "Favorite" }))).toBe(true);
    expect(find("sold", rig({ status: "Sold" }))).toBe(true);
    expect(find("bunk room", rig(), ["Love the bunk room."])).toBe(true);
    expect(find("top list", rig(), ["Top list"])).toBe(true);
  });

  it("an empty query matches everything; nulls are fine", () => {
    expect(queryWords("  ,  ")).toEqual([]);
    expect(find("")).toBe(true);
    expect(find("solitude", rig({ year: null, make: null, model: null, verdict: null }))).toBe(true);
  });
});
