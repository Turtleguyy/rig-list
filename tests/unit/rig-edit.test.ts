import { describe, expect, it } from "vitest";
import { diffRigEdit, editWrites, initialEditValues, quickAddFields, userFieldMeta, type EditValues } from "@/lib/rig-edit";
import type { Rig } from "@/lib/rig-types";

// Stored values that don't round-trip through the form's own cleanup:
// a scheme-less link, a comma inside a URL, an AI verdict with a trailing
// newline, CRLF line endings, padded text.
const rig: Rig = {
  id: "r",
  list_id: "l",
  name_raw: "2026 Test Rig 414",
  year: 2026,
  make: "Test",
  model: " Rig 414 ",
  type: null,
  photo_path: null,
  photo_source_url: null,
  photo_url: null,
  price: 74995,
  location: null,
  seller: null,
  listing_urls: ["https://dealer.com/search?ids=1,2"],
  tour_urls: ["https://tiktok.com/@d/video/1"],
  found_tour_urls: ["youtube.com/watch?v=x"],
  length_ft: 41.5,
  dry_weight_lb: 14200,
  gvwr_lb: null,
  pin_weight_lb: null,
  sleeps: 6,
  truck_class: "1-ton",
  master: null,
  verdict: "Strong layout.\r\nNeeds a dually.\n",
  tone: "maybe",
  status: "New",
  research_status: "done",
  research_error: null,
        recheck_status: null,
        recheck_error: null,
        recheck_started_at: null,
  research_started_at: null,
  research_progress: null,
  created_at: "2026-01-01",
};

/** What the browser submits: the initial strings with `edits` applied, and \n line endings. */
function submit(edits: Partial<EditValues> = {}): EditValues {
  const values = { ...initialEditValues(rig), ...edits };
  for (const k of Object.keys(values) as (keyof EditValues)[]) values[k] = values[k].replace(/\r\n?/g, "\n");
  return values;
}

describe("diffRigEdit", () => {
  it("writes nothing when nothing was touched, even values that don't round-trip", () => {
    expect(diffRigEdit(rig, submit())).toEqual({ patch: {}, errors: {} });
  });

  it("changing only the price writes only the price", () => {
    expect(diffRigEdit(rig, submit({ price: "$69,500" }))).toEqual({ patch: { price: 69500 }, errors: {} });
  });

  it("retyping the same value in another format writes nothing", () => {
    expect(diffRigEdit(rig, submit({ price: "$74,995", dry_weight_lb: "14,200 lb" })).patch).toEqual({});
  });

  it("clearing a value writes null (price → Ask, verdict → none)", () => {
    expect(diffRigEdit(rig, submit({ price: "", verdict: "  " })).patch).toEqual({ price: null, verdict: null });
  });

  it("an edited link list keeps commas inside URLs and adds https to new lines", () => {
    const { patch } = diffRigEdit(rig, submit({ listing_urls: "https://dealer.com/search?ids=1,2\nother.com/unit" }));
    expect(patch).toEqual({ listing_urls: ["https://dealer.com/search?ids=1,2", "https://other.com/unit"] });
  });

  it("trims edited text", () => {
    expect(diffRigEdit(rig, submit({ seller: "  Private  " })).patch).toEqual({ seller: "Private" });
  });

  it("validates numbers and requires a name", () => {
    const { patch, errors } = diffRigEdit(rig, submit({ sleeps: "6.5", length_ft: "long", name_raw: " " }));
    expect(patch).toEqual({});
    expect(errors).toEqual({
      sleeps: "Whole number, please.",
      length_ft: "Just the number, please.",
      name_raw: "A rig needs a name.",
    });
  });

  it("picks from the allowed truck classes and tones only", () => {
    expect(diffRigEdit(rig, submit({ truck_class: "1-ton dually", tone: "" })).patch).toEqual({
      truck_class: "1-ton dually",
      tone: null,
    });
    expect(diffRigEdit(rig, submit({ truck_class: "semi" })).patch).toEqual({ truck_class: null });
  });
});

describe("diffRigEdit while the rig changes under an open sheet", () => {
  // The sheet opened on `rig`; then fresh data / research updated the verdict
  // and length. The user changed only the price.
  const opened = initialEditValues(rig);
  const newer: Rig = { ...rig, verdict: "Research's newer verdict.", length_ft: 42 };
  const form = { ...opened, price: "69000" };

  it("writes only what the user edited, never stale copies of the rest", () => {
    expect(diffRigEdit(newer, form, opened)).toEqual({ patch: { price: 69000 }, errors: {} });
  });

  it("(without the opened values, the stale verdict and length would be written back)", () => {
    expect(Object.keys(diffRigEdit(newer, form).patch).sort()).toEqual(["length_ft", "price", "verdict"]);
  });

  it("an edited field still compares with the current rig (no-op if it already matches)", () => {
    expect(diffRigEdit(newer, { ...opened, length_ft: "42" }, opened).patch).toEqual({});
  });
});

describe("quickAddFields", () => {
  it("claims everything the user typed: name, and price and tour link when given", () => {
    expect(quickAddFields({ price: null, tourUrl: null })).toEqual(["name_raw"]);
    expect(quickAddFields({ price: 66995, tourUrl: "https://tiktok.com/@d/video/1" })).toEqual([
      "name_raw",
      "price",
      "tour_urls",
    ]);
  });
});

describe("userFieldMeta", () => {
  it("marks fields as ours and verified", () => {
    expect(userFieldMeta("r", ["tour_urls"])).toEqual([
      { rig_id: "r", field: "tour_urls", origin: "user", verified: true, source_url: null },
    ]);
  });
});

describe("editWrites", () => {
  it("marks the fields ours before writing the values, so research can't take them in between", async () => {
    const calls: string[] = [];
    const chain = (table: string) => {
      const q = {
        upsert: () => (calls.push(`${table}:upsert`), Promise.resolve({ error: null })),
        update: () => (calls.push(`${table}:update`), q),
        eq: () => q,
        select: () => Promise.resolve({ data: [{ id: "r" }], error: null }),
      };
      return q;
    };
    const db = { from: chain } as unknown as Parameters<typeof editWrites>[0];
    for (const step of editWrites(db, "r", { make: "Ours" }, userFieldMeta("r", ["make"]))) await step();
    expect(calls).toEqual(["rig_field_meta:upsert", "rigs:update"]);
  });
});
