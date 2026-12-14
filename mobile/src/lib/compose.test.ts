import { expect, test } from "bun:test";
import { adding, withoutDropped, signatureBlock, signedWith, signFrom, swapSignature, resting, scrollToShow, firstField, noRecipients, parseAddress, breakable, moved, moveEntry, otherLines, dropLine, chipLine, oneLine, answered, asNew, fromMailto, fromSaved, invalid, leftNote, listOf, opening, pick, recipientsOf, resolve, sendInput, settle, shownAs, suggest, toSaved, typed, without, type ComposeDraft, type DraftFile } from "./compose";
import type { Message } from "./types";

const msg = (id: string, from: string, labels: string[], extra: Partial<Message> = {}): Message => ({
  id, account_id: "a1", thread_id: "t1", internal_date: 1, from_name: "", from_email: from, to: [{ name: "", email: "me@x.dev" }], cc: [],
  subject: "Plans", snippet: "", text: `text of ${id}`, html: "", labels, message_id: `<${id}>`, references: "", attachments: [], ...extra,
});

test("a reply, reply all or forward is about the last message that was sent, never a draft at the end", () => {
  const ms = [msg("m1", "ada@x.dev", ["INBOX"]), msg("d1", "me@x.dev", ["DRAFT"], { to: [{ name: "", email: "zed@x.dev" }] })];
  expect(answered(ms)?.id).toBe("m1");
  for (const mode of ["reply", "replyAll", "forward"] as const) expect(opening(mode, "Plans", ms, ["me@x.dev"]).original?.id).toBe("m1");
  // the draft's recipients aren't the reply's
  expect(opening("replyAll", "Plans", ms, ["me@x.dev"])).toMatchObject({ to: "ada@x.dev", cc: "", subject: "Re: Plans" });
  expect(opening("forward", "Plans", ms, ["me@x.dev"])).toMatchObject({ to: "", subject: "Fwd: Plans" });
  expect(answered([msg("d1", "me@x.dev", ["DRAFT"])])).toBeUndefined();
});

test("Reply recognises a sent alias even when only the primary address is connected", () => {
  const incoming = msg("in", "lee@x.dev", ["INBOX"]);
  const outgoing = msg("out", "alias@x.dev", ["SENT"], { to: [{ name: "", email: "lee@x.dev" }] });
  for (const mode of ["reply", "replyAll"] as const) {
    expect(opening(mode, "Plans", [incoming, outgoing], ["me@x.dev"])).toMatchObject({ to: "lee@x.dev", cc: "", original: { id: "in" } });
    expect(opening(mode, "Plans", [outgoing], ["me@x.dev"])).toMatchObject({ to: "lee@x.dev", cc: "", original: { id: "out" } });
  }
});

test("a reply or forward begun on an earlier message answers that one, not the newest", () => {
  const ms = [
    msg("m1", "ada@x.dev", ["INBOX"], { to: [{ name: "", email: "me@x.dev" }], cc: [{ name: "", email: "cy@x.dev" }] }),
    msg("m2", "bob@x.dev", ["INBOX"]),
    msg("m3", "me@x.dev", ["SENT"], { to: [{ name: "", email: "bob@x.dev" }] }),
  ];
  expect(opening("reply", "Plans", ms, ["me@x.dev"], "m1")).toMatchObject({ to: "ada@x.dev", cc: "", original: { id: "m1" } });
  expect(opening("replyAll", "Plans", ms, ["me@x.dev"], "m1")).toMatchObject({ to: "ada@x.dev", cc: "cy@x.dev" });
  expect(opening("forward", "Plans", ms, ["me@x.dev"], "m1").original?.id).toBe("m1");
  // one of your own goes back to the people it went to
  expect(opening("reply", "Plans", ms, ["me@x.dev"], "m3")).toMatchObject({ to: "bob@x.dev", original: { id: "m3" } });
  // A missing message or draft falls back to the same incoming turn as the recipients.
  expect(opening("reply", "Plans", ms, ["me@x.dev"], "gone")).toMatchObject({ to: "bob@x.dev", original: { id: "m2" } });
  expect(opening("reply", "Plans", [...ms, msg("d1", "me@x.dev", ["DRAFT"])], ["me@x.dev"], "d1").original?.id).toBe("m2");
});

test("typing recipients: a comma or a space after a whole address finishes it; a name with spaces stays typing", () => {
  let r = typed({ entries: [], typing: "" }, "ada@x.dev,");
  expect(r).toEqual({ entries: ["ada@x.dev"], typing: "" });
  r = typed(r, "bob@x.dev ");
  expect(r).toEqual({ entries: ["ada@x.dev", "bob@x.dev"], typing: "" });
  r = typed(r, "Ada Love");
  expect(r.typing).toBe("Ada Love");
  // a pasted list is its addresses at once, quoted commas kept
  expect(typed({ entries: [], typing: "" }, '"Doe, Jane" <jane@x.dev>; bob@x.dev, ca')).toEqual({ entries: ['"Doe, Jane" <jane@x.dev>', "bob@x.dev"], typing: "ca" });
  expect(listOf({ entries: ["a@x.dev"], typing: " b@x.dev " })).toBe("a@x.dev, b@x.dev");
  expect(settle({ entries: ["a@x.dev"], typing: "b@x.dev" })).toEqual({ entries: ["a@x.dev", "b@x.dev"], typing: "" });
  expect(without({ entries: ["a@x.dev", "b@x.dev"], typing: "" }, 0).entries).toEqual(["b@x.dev"]);
  expect(recipientsOf("a@x.dev, Bob <b@x.dev>").entries).toEqual(["a@x.dev", "Bob <b@x.dev>"]);
});

test("a picked suggestion replaces what was typed, once, with its name", () => {
  const r = pick({ entries: ["a@x.dev"], typing: "ad" }, { name: "Ada Lovelace", email: "ada@x.dev" });
  expect(r).toEqual({ entries: ["a@x.dev", "Ada Lovelace <ada@x.dev>"], typing: "" });
  expect(pick(r, { name: "Ada", email: "ADA@x.dev" }).entries).toHaveLength(2);
  expect(pick({ entries: [], typing: "d" }, { name: "Doe, Jane", email: "j@x.dev" }).entries).toEqual(['"Doe, Jane" <j@x.dev>']);
});

test("recipients show as names; what isn't an address is caught before sending", () => {
  const names = new Map([["bob@x.dev", "Bob Stone"]]);
  expect(shownAs("Ada <ada@x.dev>", names)).toBe("Ada");
  expect(shownAs("bob@x.dev", names)).toBe("Bob Stone");
  expect(shownAs("cy@x.dev", names)).toBe("cy@x.dev");
  expect(invalid({ entries: ["ada@x.dev", "ada"], typing: "" }, { entries: [], typing: "bob@" })).toEqual(["ada", "bob@"]);
});

test("suggestions: starts-with beats contains, every word must match, taken addresses are left out", () => {
  const cs = [
    { name: "Ada Lovelace", email: "ada@x.dev", score: 1 },
    { name: "Grace Hopper", email: "grace@navy.mil", score: 5 },
    { name: "Canada Post", email: "post@canada.ca", score: 9 },
  ];
  expect(suggest(cs, "ada", new Set()).map((c) => c.email)).toEqual(["ada@x.dev", "post@canada.ca"]);
  expect(suggest(cs, "grace hop", new Set()).map((c) => c.email)).toEqual(["grace@navy.mil"]);
  expect(suggest(cs, "ada", new Set(["ada@x.dev"])).map((c) => c.email)).toEqual(["post@canada.ca"]);
  expect(suggest(cs, "  ", new Set())).toEqual([]);
});

test("what's sent: a reply quotes in its thread, a forward carries the message and its files", () => {
  const original = msg("m1", "ada@x.dev", ["INBOX"], { attachments: [{ id: "f1", filename: "a.pdf", mimeType: "application/pdf", size: 3 }] });
  const d: ComposeDraft = { id: "d1", mode: "reply", from: "a1", account: "a1", thread: "t1", to: "ada@x.dev", cc: "", bcc: "", subject: " Re: Plans ", body: "Yes" };
  expect(sendInput(resolve(d, original))).toEqual({ accountId: "a1", to: "ada@x.dev", cc: undefined, bcc: undefined, subject: "Re: Plans", text: "Yes", threadId: "t1", quote: "m1" });
  const fwd = resolve({ ...d, mode: "forward" }, original);
  expect(sendInput(fwd)).toMatchObject({ forward: "m1", attachments: [{ message: "m1", id: "f1" }] });
  expect(sendInput(fwd).threadId).toBeUndefined();
  expect(sendInput(resolve({ ...d, mode: "new" }, original))).not.toHaveProperty("quote");
  // a reopened draft keeps the message it answered, whatever the thread's last one is now
  expect(resolve({ ...d, quote: "m0" }, original).quote).toBe("m0");
});

test("a draft keeps in the web's shape and opens back as it was, reply all and Gmail's own body included", () => {
  const original = msg("m1", "ada@x.dev", ["INBOX"], { attachments: [{ id: "f1", filename: "a.pdf", mimeType: "application/pdf", size: 3 }] });
  const d = resolve({ id: "d1", mode: "replyAll", from: "a1", account: "a1", thread: "t1", to: "ada@x.dev", cc: "bob@x.dev", bcc: "", subject: "Re: Plans", body: "Yes" }, original);
  const s = toSaved(d);
  // the web composer knows a reply, in its thread, quoting the message
  expect(s).toMatchObject({ id: "d1", accountId: "a1", mode: "reply", threadId: "t1", quote: "m1", text: "Yes", cc: "bob@x.dev" });
  expect(fromSaved(JSON.parse(JSON.stringify(s)))).toEqual({ ...d, files: undefined, forward: undefined, original: undefined });
  // a forward's files come back as they went
  const f = resolve({ ...d, mode: "forward" }, original);
  expect(fromSaved(toSaved(f)).files).toEqual(f.files);
  expect(toSaved(f).threadId).toBeUndefined();
  // one written on the web, or in Gmail: Gmail's HTML goes until the body is edited, and its files go with it
  const gmail = fromSaved({ id: "g1", accountId: "a1", mode: "new", to: "z@x.dev", cc: "", subject: "Hi", text: "Hello", original: { html: "<b>Hello</b>", text: "Hello" },
    files: [{ key: "u1", kind: "upload", upload: "u1", filename: "b.png", size: 1, mimeType: "image/png" }] });
  expect(gmail).toMatchObject({ mode: "new", from: "a1", account: "a1", body: "Hello", bcc: "" });
  expect(sendInput(gmail)).toMatchObject({ text: "Hello", html: "<b>Hello</b>", attachments: [{ upload: "u1" }] });
  expect(sendInput({ ...gmail, body: "Hello again" })).not.toHaveProperty("html");
});

test("a draft opened again goes as it was saved: a reply quoted in its own body (Gmail's, or edited since) isn't quoted again", () => {
  const original = msg("m1", "ada@x.dev", ["INBOX"]);
  const html = '<div>Sure!</div><div class="gmail_quote">On Mon, Ada wrote:<blockquote>Lunch?</blockquote></div>';
  const opened = fromSaved({ id: "g1", accountId: "a1", mode: "reply", threadId: "t1", to: "ada@x.dev", cc: "", subject: "Re: Plans", text: "Sure!\n\n> Lunch?", original: { html, text: "Sure!\n\n> Lunch?" } });
  const d = resolve(opened, original, true);
  expect(d).toBe(opened);
  expect(toSaved(d)).toEqual(toSaved(opened));
  expect(sendInput(d)).toMatchObject({ threadId: "t1", html, quote: undefined });
  // edited, it still goes in its thread, with the quote it was written with and no second one
  expect(sendInput({ ...d, body: "Sure, at 1!\n\n> Lunch?" })).toMatchObject({ threadId: "t1", quote: undefined, text: "Sure, at 1!\n\n> Lunch?" });
  // one edited on the web drops Gmail's body there; opened here it stays unquoted, and unchanged, so nothing saves unasked
  const web = fromSaved({ id: "g1", accountId: "a1", mode: "reply", threadId: "t1", to: "ada@x.dev", cc: "", subject: "Re: Plans", text: "Edited\n\n> Lunch?" });
  expect(resolve(web, original, true)).toBe(web);
  // one saved by Tern keeps the message it quotes; a new reply pins it
  expect(resolve({ ...web, quote: "m0" }, original, true).quote).toBe("m0");
  expect(resolve({ ...web, original: undefined }, original).quote).toBe("m1");
});

test("Gmail's own body is saved only while it's untouched: once edited, the typed body is the draft, on the web too", () => {
  const html = "<div>Old Gmail body</div>";
  const d = fromSaved({ id: "g1", accountId: "a1", mode: "new", to: "ada@x.dev", cc: "", subject: "Plans", text: "Old Gmail body", original: { html, text: "Old Gmail body" } });
  expect(toSaved(d).original).toEqual({ html, text: "Old Gmail body" });
  const edited = toSaved({ ...d, body: "New text written on iPhone" });
  expect(edited.original).toBeUndefined();
  expect(edited.text).toBe("New text written on iPhone");
});

test("a mailto: link opens as a new message, addressed, with what it carries", () => {
  expect(fromMailto("mailto:ada@x.dev,bob@x.dev?subject=Hello%20there&cc=cy@x.dev&body=Line%201%0ALine%202")).toEqual({
    to: "ada@x.dev, bob@x.dev", cc: "cy@x.dev", bcc: "", subject: "Hello there", body: "Line 1\nLine 2",
  });
  expect(fromMailto("MAILTO:?to=ada+tern@x.dev&bcc=z@x.dev")).toMatchObject({ to: "ada+tern@x.dev", bcc: "z@x.dev" });
  expect(fromMailto("https://x.dev").to).toBe("");
});

test("the same person isn't added to a field twice, however they're typed, pasted or picked", () => {
  let r = typed({ entries: ["Ada <ada@x.dev>"], typing: "" }, "ADA@x.dev,");
  expect(r.entries).toEqual(["Ada <ada@x.dev>"]);
  r = typed(r, "bob@x.dev, bob@x.dev; Bob Stone <BOB@x.dev>, cy@x.dev ");
  expect(r).toEqual({ entries: ["Ada <ada@x.dev>", "bob@x.dev", "cy@x.dev"], typing: "" });
  expect(settle({ entries: ["cy@x.dev"], typing: "cy@x.dev" }).entries).toEqual(["cy@x.dev"]);
  expect(recipientsOf("a@x.dev, A <a@x.dev>, b@x.dev").entries).toEqual(["a@x.dev", "b@x.dev"]);
  // what isn't an address is told apart by what was typed
  expect(adding(["ada"], ["Ada", "bob"])).toEqual(["ada", "bob"]);
  // nor sent twice when it's typed again after the field already has it
  expect(listOf({ entries: ["Ada <ada@x.dev>"], typing: "ADA@x.dev" })).toBe("Ada <ada@x.dev>");
});

test("a reply or forward put away before its message loaded is pinned when it opens again, with a forward's files", () => {
  const original = msg("m2", "ada@x.dev", ["INBOX"], { attachments: [{ id: "f1", filename: "a.pdf", mimeType: "application/pdf", size: 3 }] });
  const reply: ComposeDraft = { id: "d1", mode: "reply", from: "a1", account: "a1", thread: "t1", to: "", cc: "", bcc: "", subject: "", body: "On my way" };
  // not loaded: it's kept as waiting, with the message it was begun on
  const early = resolve(reply, undefined, false, "m2");
  expect(early.pending).toEqual({ at: "m2" });
  const back = fromSaved(JSON.parse(JSON.stringify(toSaved(early))));
  expect(back.pending).toEqual({ at: "m2" });
  // opened again, it's pinned once the thread has loaded, and waits no more
  const later = resolve(back, original, true);
  expect(later.quote).toBe("m2");
  expect(later.pending).toBeUndefined();
  expect(sendInput(later)).toMatchObject({ threadId: "t1", quote: "m2" });
  // a forward carries the message and its files, beside one attached before it had loaded
  const photo = { key: "u1", kind: "upload" as const, upload: "u1", filename: "b.png", size: 1, mimeType: "image/png" };
  const fwd = fromSaved(toSaved(resolve({ ...reply, mode: "forward", files: [photo] }, undefined)));
  const f = resolve(fwd, original, true);
  expect(f.forward).toBe("m2");
  expect(f.files?.map((x) => x.key)).toEqual(["f1", "u1"]);
  // and the files it already carries aren't added twice as it re-renders
  expect(resolve({ ...reply, mode: "forward", files: f.files }, original).files?.map((x) => x.key)).toEqual(["f1", "u1"]);
});

test("a draft carried to another Tern goes as a new message, and says which files stayed behind", () => {
  const f = (name: string): DraftFile => ({ key: name, kind: "upload", upload: name, filename: name, size: 1, mimeType: "text/plain" });
  const d = asNew({ id: "d1", mode: "reply", from: "a1", account: "a1", thread: "t1", to: "ada@x.dev", cc: "", bcc: "", subject: "Re: Plans", body: "Hi", quote: "m1", files: [f("plan.pdf"), f("map.png")] });
  expect(d.mode).toBe("new");
  expect(d.files).toBeUndefined();
  expect(d.left).toEqual(["plan.pdf", "map.png"]);
  expect(asNew({ ...d, files: undefined }).left).toBeUndefined();
  expect(leftNote(["plan.pdf"])).toBe("plan.pdf stayed on the Tern this was written on. Attach it again to send it.");
  expect(leftNote(["plan.pdf", "map.png"])).toBe("plan.pdf and map.png stayed on the Tern this was written on. Attach them again to send them.");
  expect(leftNote(["a", "b", "c"])).toBe("3 attachments stayed on the Tern this was written on. Attach them again to send them.");
});

test("someone added to one line leaves the others, as in Mail", () => {
  const f = { to: recipientsOf("Ada <ada@x.com>, bob@x.com"), cc: recipientsOf("cy@x.com"), bcc: recipientsOf("dee@x.com") };
  // typed into Cc: moves out of To
  const a = moved(f, "cc", typed(f.cc, "ADA@x.com, "));
  expect(a.to.entries).toEqual(["bob@x.com"]);
  expect(a.cc.entries).toEqual(["cy@x.com", "ADA@x.com"]);
  expect(a.bcc).toBe(f.bcc);
  // moved back to To, from Bcc too
  const b = moved(a, "to", settle({ ...a.to, typing: "dee@x.com" }));
  expect(b.to.entries).toEqual(["bob@x.com", "dee@x.com"]);
  expect(b.bcc.entries).toEqual([]);
  // only what's gained moves: removing someone, or typing, leaves the other lines be
  const c = moved(f, "to", without(f.to, 0));
  expect(c.cc).toBe(f.cc);
  const d = moved(f, "cc", typed(f.cc, "bob@x"));
  expect(d.to).toBe(f.to);
});

test("a recipient dragged or moved to another line goes to its end and leaves its own", () => {
  const f = { to: recipientsOf("Ada <ada@x.com>, bob@x.com"), cc: { entries: ["cy@x.com"], typing: "half" }, bcc: recipientsOf("") };
  const a = moveEntry(f, "to", 0, "cc");
  expect(a.to.entries).toEqual(["bob@x.com"]);
  expect(a.cc).toEqual({ entries: ["cy@x.com", "Ada <ada@x.com>"], typing: "half" });
  expect(a.bcc).toBe(f.bcc);
  // and back again, to Bcc this time
  const b = moveEntry(a, "cc", 1, "bcc");
  expect(b.cc.entries).toEqual(["cy@x.com"]);
  expect(b.bcc.entries).toEqual(["Ada <ada@x.com>"]);
  // dropped on its own line, or from a place that's gone (removed while dragging): nothing changes
  expect(moveEntry(f, "to", 1, "to")).toBe(f);
  expect(moveEntry(f, "to", 5, "cc")).toBe(f);
  expect(otherLines("cc")).toEqual(["to", "bcc"]);
});

test("a dragged recipient lands on the line under the finger, or the nearest close by", () => {
  const lines = [
    { which: "to" as const, y: 100, height: 44 },
    { which: "cc" as const, y: 144, height: 88 },
    { which: "bcc" as const, y: 232, height: 44 },
  ];
  expect(dropLine(lines, 120)).toBe("to");
  expect(dropLine(lines, 200)).toBe("cc");
  expect(dropLine(lines, 250)).toBe("bcc");
  // just past the last line, or above the first: still them; far off: none
  expect(dropLine(lines, 284)).toBe("bcc");
  expect(dropLine(lines, 92)).toBe("to");
  expect(dropLine(lines, 400)).toBeNull();
  expect(dropLine(lines, 20)).toBeNull();
});

test("every line of names is as tall as the label's line, as the text grows", () => {
  // 6 pt above and below the first line make the field's 44 pt row
  expect(chipLine(1)).toBe(32);
  expect(chipLine(1.3)).toBeCloseTo(38.6);
  // the fields grow no further than twice their size, and shrink with the smaller sizes as the names' lines do
  expect(chipLine(3.1)).toBe(54);
  expect(chipLine(0.8)).toBeCloseTo(27.6);
});

test("a long address may break after its @", () => {
  expect(breakable("accounts.receivable@northwind.example.com")).toBe("accounts.receivable@​northwind.example.com");
  expect(breakable("Ada Lovelace")).toBe("Ada Lovelace");
});

test("a subject stays one line", () => {
  expect(oneLine("Lunch \non Friday")).toBe("Lunch on Friday");
  expect(oneLine("a\r\n\nb")).toBe("a b");
  expect(oneLine("Re: plans")).toBe("Re: plans");
});

test("replying to a name with a quote and a comma in it addresses one person", () => {
  const m = msg("m1", "bob@x.io", ["INBOX"], { from_name: 'Bob "B, Jr' });
  const o = opening("reply", "Hi", [m], ["me@x.io"]);
  const to = recipientsOf(o.to);
  expect(to.entries).toHaveLength(1);
  expect(invalid(to)).toEqual([]);
  expect(parseAddress(to.entries[0])).toEqual({ name: 'Bob "B, Jr', email: "bob@x.io" });
  // and as it's typed or pasted, and as it goes to Tern
  expect(typed(noRecipients, `${to.entries[0]}, `).entries).toEqual(to.entries);
  expect(listOf(to)).toBe(o.to);
});

test("the cursor starts where writing starts, in a reopened reply's body even before its message loads", () => {
  expect(firstField("new")).toBe("to");
  expect(firstField("reply")).toBe("body");
  const d = { mode: "reply" as const, to: "", subject: "", pending: { at: "m1" } };
  expect(firstField("reply", d)).toBe("body");
  expect(firstField("replyAll", { ...d, mode: "replyAll" })).toBe("body");
  // a forward still needs someone to send it to
  expect(firstField("forward", { ...d, mode: "forward" })).toBe("to");
  expect(firstField("new", { mode: "new", to: "a@x.io", subject: "", pending: undefined })).toBe("subject");
  expect(firstField("reply", { mode: "reply", to: "a@x.io", subject: "Re: hi", pending: undefined })).toBe("body");
});

test("a recipient field the cursor has left keeps to its last line of names; one being typed in needs room", () => {
  const r = { entries: ["Alexandra Konstantinopoulou-Smythe <alexandra.konstantinopoulou@example.dev>"], typing: "" };
  expect(resting(false, r)).toBe(true);
  expect(resting(true, r)).toBe(false);
  // half-typed and left (it settles on blur, but until then it shows): it keeps its room
  expect(resting(false, { ...r, typing: "bo" })).toBe(false);
  // empty, the text field is the whole field: a tap or VoiceOver finds it where it always is
  expect(resting(false, { entries: [], typing: "" })).toBe(false);
});

test("the subject being typed at the largest sizes is scrolled up above the keyboard, its last line first", () => {
  const view = { offset: 0, height: 300 };
  // shows whole already: no scroll
  expect(scrollToShow({ y: 100, height: 80 }, view)).toBeNull();
  // its end is under the keyboard: scroll just enough to show it
  expect(scrollToShow({ y: 250, height: 100 }, view)).toBe(58);
  // taller than what shows: the files keep their top in view, the subject its end (where the cursor is)
  expect(scrollToShow({ y: 100, height: 500 }, view)).toBe(92);
  expect(scrollToShow({ y: 100, height: 500 }, view, 8, "end")).toBe(308);
  // above what shows: back up to its top
  expect(scrollToShow({ y: 40, height: 60 }, { offset: 200, height: 300 })).toBe(32);
  // not laid out yet: nothing to do
  expect(scrollToShow({ y: 40, height: 0 }, view)).toBeNull();
  expect(scrollToShow({ y: 40, height: 60 }, { offset: 0, height: 0 })).toBeNull();
});

test("a new message or a reply starts with the account's signature under a blank line, the cursor's place above it", () => {
  expect(signatureBlock("Sam Rivera\nNorthwind  ")).toBe("\n\nSam Rivera\nNorthwind");
  expect(signatureBlock("  ")).toBe("");
  expect(signatureBlock(undefined)).toBe("");
  // an empty body gets it as it opens; an account without one leaves the body empty
  expect(swapSignature("", "", "Sam")).toBe("\n\nSam");
  expect(swapSignature("", "", "")).toBe("");
});

test("sending from another account swaps the signature, unless it was edited", () => {
  // untouched, or written above: the old one's place is taken
  expect(swapSignature("\n\nSam", "Sam", "Studio K")).toBe("\n\nStudio K");
  expect(swapSignature("Hi Marco,\n\nSee you then.\n\nSam", "Sam", "Studio K\nstudiok.dev")).toBe("Hi Marco,\n\nSee you then.\n\nStudio K\nstudiok.dev");
  // to an account with none, it goes
  expect(swapSignature("Hi\n\nSam", "Sam", "")).toBe("Hi");
  // from one with none, it's added under what's written
  expect(swapSignature("Hi Marco  \n", "", "Studio K")).toBe("Hi Marco\n\nStudio K");
  // edited or removed: the writer's, left alone
  expect(swapSignature("Hi\n\nSam R.", "Sam", "Studio K")).toBe("Hi\n\nSam R.");
  expect(swapSignature("Hi", "Sam", "Studio K")).toBe("Hi");
});

test("a Return typed under the signature still lets another account's take its place", () => {
  // the line typed under it stays under the new one
  expect(swapSignature("Hi Marco,\n\nSam\n", "Sam", "Studio K")).toBe("Hi Marco,\n\nStudio K\n");
  expect(swapSignature("\n\nSam\n\n", "Sam", "Studio K\nstudiok.dev")).toBe("\n\nStudio K\nstudiok.dev\n\n");
  // to an account with none, it goes, and the blank lines under it with it
  expect(swapSignature("Hi\n\nSam \n", "Sam", "")).toBe("Hi");
  // a draft reopened with a Return after it still has it as its signature
  expect(signedWith("Hi\n\nSam\n", "Sam")).toBe(true);
  expect(signedWith("Hi\n\nSam R.\n", "Sam")).toBe(false);
  expect(signedWith("Hi", "")).toBe(true);
});

test("a forward's file taken off stays off, and the rest still go", () => {
  const original = msg("m1", "ada@x.dev", ["INBOX"], {
    attachments: [{ id: "f1", filename: "deck.key", mimeType: "application/octet-stream", size: 22_000_000 }, { id: "f2", filename: "notes.pdf", mimeType: "application/pdf", size: 3 }],
  });
  const d: ComposeDraft = { id: "d1", mode: "forward", from: "a1", account: "a1", thread: "t1", to: "bo@x.dev", cc: "", bcc: "", subject: "Fwd: Plans", body: "" };
  // resolve adds what it forwards every time: the one taken off has to be left out after it
  const fwd = withoutDropped(resolve(d, original), new Set(["f1"]));
  expect(fwd.files?.map((f) => f.key)).toEqual(["f2"]);
  expect(sendInput(fwd).attachments).toEqual([{ message: "m1", id: "f2" }]);
  // saved and opened again, it's pinned as it was: nothing comes back
  expect(resolve(fwd, original, true).files?.map((f) => f.key)).toEqual(["f2"]);
  // nothing taken off: the same draft
  const all = resolve(d, original);
  expect(withoutDropped(all, new Set())).toBe(all);
});

test("a signature edited, then From switched through an account with none to one with its own: no second signature", () => {
  // Sam's signature edited, then From: Bo (no signature), then From: Studio K
  let at = signFrom("Hi\n\nSam R., CTO", "Sam", "");
  expect(at).toEqual({ body: "Hi\n\nSam R., CTO", signedAs: null });
  at = signFrom(at.body, at.signedAs, "Studio K");
  expect(at.body).toBe("Hi\n\nSam R., CTO");
  // one left as it was put there still swaps, and on again
  at = signFrom("Hi\n\nSam", "Sam", "");
  expect(at).toEqual({ body: "Hi", signedAs: "" });
  expect(signFrom(at.body, at.signedAs, "Studio K")).toEqual({ body: "Hi\n\nStudio K", signedAs: "Studio K" });
});


test("mixed group replies address and quote the same incoming message even when my note is newest", () => {
  const me = ["me@x.dev", "studio@x.dev"];
  const them = ["Tomás", "Dana", "Priya"].map((name, i) => ({ name, email: `${i}@example.test` }));
  const ms = [
    ...Array.from({ length: 58 }, (_, i) => msg(`early-${i}`, "other@x.dev", ["INBOX"])),
    msg("priya", them[2].email, ["INBOX"], { from_name: "Priya", cc: [them[1]] }),
    msg("mine", "STUDIO@x.dev", ["SENT"], { to: them }),
    msg("draft", "me@x.dev", ["DRAFT"]),
  ];
  for (const mode of ["reply", "replyAll"] as const) {
    const o = opening(mode, "Shift", ms, me);
    expect(o.to).toBe("Priya <2@example.test>");
    expect(o.cc).toBe(mode === "replyAll" ? "Dana <1@example.test>" : "");
    expect(o.original?.id).toBe("priya");
    const d = resolve({ id: "d", from: "a1", account: "a1", thread: "t1", mode, to: o.to, cc: o.cc, bcc: "", body: "Hi", subject: o.subject }, o.original);
    expect(sendInput(d)).toMatchObject({ quote: "priya", threadId: "t1", to: o.to });
    expect(toSaved(d).quote).toBe("priya");
    expect(opening(mode, "Shift", ms, me, "mine")).toMatchObject({ original: { id: "mine" }, to: "Tomás <0@example.test>, Dana <1@example.test>, Priya <2@example.test>" });
  }
  expect(opening("forward", "Shift", ms, me).original?.id).toBe("mine");
});


test("sent-only targets are unique visible recipients, never my accounts or a Bcc", () => {
  const mine = ["me@example.com", "studio@example.com"];
  const people = (...emails: string[]) => emails.map((email) => ({ email, name: "" }));
  const sent = { ...msg("sent", "ME@example.com", ["SENT"], {
    to: people("studio@example.com", "team@example.com", "TEAM@example.com"),
    cc: people("ME@example.com", "team@example.com", "dan@example.com"),
  }), bcc: people("hidden@example.com") };
  const reply = opening("reply", "Plans", [sent], mine);
  expect(reply).toMatchObject({ to: "team@example.com", cc: "", original: { id: "sent" } });
  const all = opening("replyAll", "Plans", [sent], mine);
  expect(all).toMatchObject({ to: "team@example.com", cc: "dan@example.com" });
  const d = resolve({ id: "d", from: "a1", account: "a1", thread: "t1", mode: "replyAll", to: all.to, cc: all.cc, bcc: "", body: "Hi", subject: all.subject }, all.original);
  expect(sendInput(d).bcc).toBeUndefined();
  expect(JSON.stringify(sendInput(d))).not.toContain("hidden@example.com");
  expect(opening("reply", "Plans", [{ ...sent, to: [], cc: [] }], mine).to).toBe("");
});
