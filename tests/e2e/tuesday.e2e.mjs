// Tuesday slice at 375px, with no Claude calls (the e2e server runs with AI
// turned off; highlights and a re-check "land" by calling the database
// functions the server jobs use):
//   - highlights from a note show on the card; tapping one shows its note,
//     Pin and Dismiss save, "Open the notes" opens the notes;
//   - saving a note asks the server for highlights a few seconds later;
//   - editing a criterion turns the AI's answer into "?" with a banner and a
//     per-rig re-check button; our own answer to an edited criterion stays;
//   - a refused re-check says why; a re-check landing updates the card.
import { PHONE, sleep } from "./helpers.mjs";

export default async function tuesday(h) {
  const { check, admin, need } = h;
  if (process.env.E2E_RESEARCH === "1") {
    console.log("  SKIP  tuesday (needs AI turned off on the server)");
    return;
  }
  const user = await h.newUser("tuesday");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const listId = await h.listOf(user);

  // A rig with a detail line, two criteria (one answered by the AI, one by
  // us) and our note with four highlights.
  const [room, office] = need(
    await admin
      .from("list_criteria")
      .insert([
        { list_id: listId, name: "Second bedroom", kind: "must", position: 0 },
        { list_id: listId, name: "Office space", kind: "nice", position: 1 },
      ])
      .select("id, name, position")
      .order("position"),
    "criteria",
  );
  const rig = need(
    await admin
      .from("rigs")
      .insert({ list_id: listId, name_raw: "2026 Testline Ridge 395", research_status: "done" })
      .select("id")
      .single(),
    "rig",
  );
  need(
    await admin.from("rig_details").insert({ rig_id: rig.id, section: "Full specs", label: "Rooms", value: "Rear bunk room", origin: "ai" }),
    "detail",
  );
  need(
    await admin.from("rig_criteria").insert([
      { rig_id: rig.id, criterion_id: room.id, result: "yes", note: "Bunk room with a door", origin: "ai" },
      { rig_id: rig.id, criterion_id: office.id, result: "no", note: "We checked: no desk", origin: "user", verified: true },
    ], { defaultToNull: false }),
    "answers",
  );
  const body = "Steep stairs to the loft. Soft spot by the door. Dealer is Sam. Bunk room is 77 wide.";
  const note = need(
    await admin.from("rig_notes").insert({ rig_id: rig.id, author_id: user.id, body }).select("id").single(),
    "note",
  );
  need(
    await admin.rpc("apply_highlights", {
      p_note_id: note.id,
      p_body: body,
      p_texts: ["Steep stairs to the loft", "Soft spot by the door", "Dealer is Sam", "Bunk room is 77″ wide"],
    }),
    "highlights",
  );
  const highlightRow = async (text) =>
    need(await admin.from("rig_highlights").select("pinned, dismissed").eq("note_id", note.id).eq("text", text).single(), text);

  await page.reload();
  const card = page.locator("article:visible", { hasText: "Testline Ridge" });
  await card.waitFor();
  const fromNotes = card.getByRole("list", { name: "From our notes" });

  // ---- highlights ----
  check((await fromNotes.getByRole("listitem").count()) === 3, "three highlights show on the card");
  check((await card.getByRole("button", { name: "+1 more" }).count()) === 1, "…with +1 more");
  check((await page.getByText("What matters to you changed").count()) === 0, "no re-check banner while answers are current");
  check(await card.getByText("Bunk room with a door").isVisible(), "the AI's answer shows");

  await fromNotes.getByRole("button", { name: "Soft spot by the door" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.waitFor();
  const sheetText = await sheet.innerText();
  check(sheetText.includes("Pulled by the AI from your note") && sheetText.includes("Dealer is Sam."), "a highlight shows the note it came from");
  await sheet.getByRole("button", { name: "Pin" }).click();
  await sheet.getByRole("button", { name: "Unpin" }).waitFor();
  await sleep(1000);
  check((await highlightRow("Soft spot by the door")).pinned === true, "Pin saves");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  const first = await fromNotes.getByRole("listitem").first().innerText();
  check(first.includes("Soft spot by the door"), "a pinned highlight comes first");

  await card.getByRole("button", { name: "+1 more" }).click();
  await fromNotes.getByRole("button", { name: "Dealer is Sam" }).click();
  await sheet.getByRole("button", { name: "Dismiss" }).click();
  await sheet.waitFor({ state: "hidden" });
  await sleep(1000);
  check((await fromNotes.getByText("Dealer is Sam").count()) === 0, "Dismiss takes it off the card");
  check((await highlightRow("Dealer is Sam")).dismissed === true, "…and saves");
  await page.reload();
  await card.waitFor();
  check((await fromNotes.getByText("Dealer is Sam").count()) === 0, "…and it stays gone after a reload");

  await fromNotes.getByRole("button", { name: "Steep stairs" }).click();
  await sheet.getByRole("button", { name: "Open the notes" }).click();
  await sheet.waitFor({ state: "hidden" });
  check(await page.locator(`details#notes-${rig.id}`).evaluate((d) => d.open), "Open the notes opens the notes");

  // ---- a saved note asks for highlights a few seconds later ----
  const asked = page.waitForRequest((r) => r.url().endsWith("/api/highlights") && r.method() === "POST", { timeout: 15_000 });
  const t0 = Date.now();
  const box = card.getByLabel("Your note");
  await box.fill(`${body} Awning motor is loud.`);
  await box.blur();
  const request = await asked.catch(() => null);
  check(request !== null && JSON.parse(request.postData() ?? "{}").rigId === rig.id, "saving a note asks for its highlights");
  check(request !== null && Date.now() - t0 >= 3000, `…once it stops changing (${Date.now() - t0} ms)`);

  // ---- a criterion changes ----
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "List settings" }).waitFor();
  for (const name of ["Second bedroom", "Office space"]) {
    const what = page.getByLabel(`What counts for ${name}`);
    await what.fill("A real room with a door, not a loft");
    await what.blur();
  }
  await sleep(1500);
  check((await page.getByText(/not saved/i).count()) === 0, "criteria edits saved");
  await page.getByRole("link", { name: "← Back to the list" }).click();
  await card.waitFor();

  await card.getByText("Criterion changed: re-check").waitFor({ timeout: 10_000 });
  check(true, "the AI's answer to the edited criterion reads “Criterion changed: re-check”");
  check(
    (await card.getByRole("button", { name: /Unknown: Second bedroom/ }).count()) === 1,
    "…and is marked ? (unknown)",
  );
  check(await card.getByText("We checked: no desk").isVisible(), "our own answer to an edited criterion stays");
  check(await page.getByText("What matters to you changed.").isVisible(), "the re-check banner shows");
  check((await card.getByRole("button", { name: "↻ Re-check this rig" }).count()) === 1, "the card offers a re-check");

  // The criterion sheet says what to do.
  await card.getByRole("button", { name: /Second bedroom/ }).click();
  await sheet.waitFor();
  check((await sheet.getByRole("button", { name: /Re-check this rig/ }).count()) === 1, "the criterion sheet offers a re-check");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });

  // AI is off on this server: the refusal shows on the card.
  await page.getByRole("button", { name: "Re-check 1 rig" }).click();
  await card.getByText(/Re-check failed: AI is turned off/).waitFor({ timeout: 10_000 });
  check(true, "a refused re-check says why");
  check((await card.getByRole("button", { name: "Retry" }).count()) === 1, "…with Retry");

  // A re-check lands (as the server job would write it).
  const rev = need(await admin.from("list_criteria").select("revision").eq("id", room.id).single(), "revision").revision;
  check(rev === 2, "editing the criterion bumped its revision");
  const claim = need(await admin.rpc("claim_recheck", { p_list_id: listId, p_rig_ids: [rig.id], p_daily_limit: 1000 }), "claim");
  need(
    await admin.rpc("apply_recheck", {
      p_rig_id: rig.id,
      p_started_at: claim.started_at,
      p_payload: {
        criteria: [
          { criterion_id: room.id, revision: rev, result: "partial", note: "6′5″ wide by tape" },
          { criterion_id: office.id, revision: rev, result: "yes", note: "should never land" },
        ],
        verdict: "Close: the bunk room is narrow.",
        tone: "maybe",
      },
    }),
    "apply",
  );
  let landed = "";
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    landed = await card.innerText();
    if (landed.includes("6′5″ wide by tape")) break;
  }
  check(landed.includes("6′5″ wide by tape"), "a landed re-check shows on the card (realtime)");
  check(landed.includes("Close: the bunk room is narrow."), "…with its verdict");
  check(landed.includes("We checked: no desk") && !landed.includes("should never land"), "…and our own answer is untouched");
  check(!/Criterion changed|Re-check failed|Re-check this rig/.test(landed), "…and nothing waits for a re-check");
  check((await page.getByText("What matters to you changed.").count()) === 0, "the banner is gone");

  await context.close();
}
