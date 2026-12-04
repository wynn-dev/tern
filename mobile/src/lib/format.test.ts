import { expect, test } from "bun:test";
import { accountSubtitle, unreadLabel, wrapsAt, answerTitle, attachmentKind, downloaded, draftEdited, foldAttachments, initials, isSvg, linkify, listDate, offersReplyAll, originalHeading, participantsLine, recipientsLine, subjectOf, textDirection, textBlocks, replyRecipients, replySubject, withoutQuote } from "./format";
import type { Message } from "./types";

const now = new Date(2026, 11, 2, 15, 0);

test("listDate: time today, Yesterday, weekday, then a date", () => {
  expect(listDate(new Date(2026, 11, 2, 9, 41).getTime(), now)).toMatch(/9:41/);
  expect(listDate(new Date(2026, 11, 1, 23, 0).getTime(), now)).toBe("Yesterday");
  expect(listDate(new Date(2026, 10, 28, 12, 0).getTime(), now)).toBe(new Date(2026, 10, 28).toLocaleDateString(undefined, { weekday: "long" }));
  expect(listDate(new Date(2026, 5, 1).getTime(), now)).not.toMatch(/2026|26$/);
  expect(listDate(new Date(2024, 5, 1).getTime(), now)).toMatch(/24/);
});

test("participantsLine", () => {
  expect(participantsLine({ participants: [{ name: "Ada Lovelace", email: "ada@x.dev" }] })).toBe("Ada Lovelace");
  // no name: the whole address, as Mail shows it, since "alerts" alone doesn't say whose
  expect(participantsLine({ participants: [{ name: "", email: "alerts@status.northwind.io" }] })).toBe("alerts@status.northwind.io");
  // among several, a nameless one is its address's own part, to stay short
  expect(participantsLine({ participants: [{ name: "Ada Lovelace", email: "ada@x.dev" }, { name: " ", email: "bob@x.dev" }] })).toBe("Ada, bob");
  expect(participantsLine({ participants: [] })).toBe("No Sender");
  expect(participantsLine({ participants: [{ name: "Ada Lovelace", email: "ada@x.dev" }, { name: "Me Self", email: "me@x.dev" }] }, "me@x.dev")).toBe("Ada, me");
});

test("subjectOf says No Subject for none, as Mail does", () => {
  expect(subjectOf("  Plans ")).toBe("Plans");
  expect(subjectOf("")).toBe("No Subject");
  expect(subjectOf("   ")).toBe("No Subject");
  expect(subjectOf(null)).toBe("No Subject");
});

test("initials", () => {
  expect(initials({ name: "Ada Lovelace", email: "a@x" })).toBe("AL");
  expect(initials({ name: "", email: "zed@x" })).toBe("Z");
  expect(initials({ name: "“Stripe”", email: "s@x" })).toBe("S");
});

test("replySubject adds Re: once", () => {
  expect(replySubject("Lunch")).toBe("Re: Lunch");
  expect(replySubject("RE: Lunch")).toBe("RE: Lunch");
});

const msg = (from: string, to: string[], cc: string[] = []): Message => ({
  id: from, account_id: "a", thread_id: "t", internal_date: 0, from_name: "", from_email: from, subject: "", snippet: "", text: "", html: "",
  labels: [], message_id: "", references: "", attachments: [], to: to.map((email) => ({ name: "", email })), cc: cc.map((email) => ({ name: "", email })),
});

test("reply goes to the last sender who isn't me; reply all adds the rest but me", () => {
  const thread = [msg("ada@x.dev", ["me@x.dev", "bob@x.dev"], ["cy@x.dev"]), msg("me@x.dev", ["ada@x.dev"])];
  expect(replyRecipients(thread, ["me@x.dev"], false)).toEqual({ to: "ada@x.dev", cc: "" });
  expect(replyRecipients(thread, ["ME@x.dev"], true)).toEqual({ to: "ada@x.dev", cc: "bob@x.dev, cy@x.dev" });
  expect(replyRecipients([msg("me@x.dev", ["ada@x.dev"])], ["me@x.dev"], false)).toEqual({ to: "ada@x.dev", cc: "" });
});

test("a reply keeps each recipient's name, quoted when it has a comma", () => {
  const named = (email: string, name: string) => ({ name, email });
  const m: Message = { ...msg("linda@x.dev", ["me@x.dev"]), from_name: "Mom", to: [named("me@x.dev", "Me"), named("bo@x.dev", "Lee, Bo")], cc: [named("cy@x.dev", "")] };
  expect(replyRecipients([m], ["me@x.dev"], false)).toEqual({ to: "Mom <linda@x.dev>", cc: "" });
  expect(replyRecipients([m], ["me@x.dev"], true)).toEqual({ to: "Mom <linda@x.dev>", cc: '"Lee, Bo" <bo@x.dev>, cy@x.dev' });
});

test("Reply All is offered when a message has more than one person on it besides me, mine included, as in Mail and Gmail", () => {
  // from Ada to me alone: Reply is all there is
  expect(offersReplyAll(msg("ada@x.dev", ["me@x.dev"]), ["me@x.dev"])).toBe(false);
  // from Ada to me and Bob, or Cc'ing Cy
  expect(offersReplyAll(msg("ada@x.dev", ["me@x.dev", "bob@x.dev"]), ["me@x.dev"])).toBe(true);
  expect(offersReplyAll(msg("ada@x.dev", ["me@x.dev"], ["cy@x.dev"]), ["ME@x.dev"])).toBe(true);
  // my own message: to Ada alone, no; to Ada and Bob, yes (it was hidden, as Reply already reaches both)
  expect(offersReplyAll(msg("me@x.dev", ["ada@x.dev"]), ["me@x.dev"])).toBe(false);
  expect(offersReplyAll(msg("me@x.dev", ["ada@x.dev", "bob@x.dev"]), ["me@x.dev"])).toBe(true);
  // another of my own addresses on it isn't another person
  expect(offersReplyAll(msg("ada@x.dev", ["me@x.dev", "me@work.dev"]), ["me@x.dev", "me@work.dev"])).toBe(false);
});

test("the answer sheet names the message: who and when, and how it starts", () => {
  const m = { ...msg("ada@x.dev", ["me@x.dev"]), from_name: "Ada Lovelace", internal_date: new Date(2026, 11, 2, 9, 41).getTime(), snippet: "Lunch  on\nFriday?" };
  expect(answerTitle(m, ["me@x.dev"], now)).toEqual({ title: `Ada Lovelace · Today at ${new Date(m.internal_date).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`, message: "Lunch on Friday?" });
  expect(answerTitle({ ...m, from_email: "ME@x.dev" }, ["me@x.dev"], now).title).toStartWith("You · Today at");
  const long = answerTitle({ ...m, snippet: "word ".repeat(40) }, [], now).message!;
  expect(long.length).toBeLessThanOrEqual(90);
  expect(long).toEndWith("word…");
  expect(answerTitle({ ...m, snippet: "" }, [], now).message).toBeUndefined();
});

test("withoutQuote trims quoted history off the end", () => {
  expect(withoutQuote("Sounds good.\n\nOn Mon, Ada wrote:\n> hi\n> there\n")).toEqual({ body: "Sounds good.", quoted: true });
  expect(withoutQuote("No quote here\n> but this is inline\nand continues")).toEqual({ body: "No quote here\n> but this is inline\nand continues", quoted: false });
});

test("a reply counts as written in only once it differs from how it started", () => {
  const blank = { to: "", cc: "", bcc: "", subject: "", body: "" };
  const reply = { to: "ada@x.dev", cc: "bob@x.dev", bcc: "", subject: "Re: Lunch", body: "\n\nOn 2 Dec 2026, Ada <ada@x.dev> wrote:\n> lunch?" };
  // untouched: no "Delete Draft?"
  expect(draftEdited(reply, reply)).toBe(false);
  expect(draftEdited(blank, blank)).toBe(false);
  // typed into, then emptied again (or only spaces)
  expect(draftEdited({ ...reply, body: `  ${reply.body}` }, reply)).toBe(false);
  // something written: asks, as before
  expect(draftEdited({ ...reply, body: `Sure!${reply.body}` }, reply)).toBe(true);
  expect(draftEdited({ ...reply, to: "ada@x.dev, cy@x.dev" }, reply)).toBe(true);
  expect(draftEdited({ ...reply, subject: "Re: Lunch tomorrow" }, reply)).toBe(true);
  expect(draftEdited({ ...blank, to: "ada@x.dev" }, blank)).toBe(true);
  expect(draftEdited({ ...blank, subject: "Hi" }, blank)).toBe(true);
});

test("withoutQuote takes the attribution Gmail wraps onto two lines, and keeps a message that's only a quote", () => {
  const wrapped = "Love it.\n\n-- \nAna\n\nOn Tue, Dec 2, 2026 at 9:41 AM, Studio K <\nhello@studiok.dev> wrote:\n> Hi Ana,\n>\n> Attached.\n";
  expect(withoutQuote(wrapped)).toEqual({ body: "Love it.\n\n-- \nAna", quoted: true });
  expect(withoutQuote("> only\n> quoted\n")).toEqual({ body: "> only\n> quoted", quoted: false });
});

test("recipientsLine: names, me for my own addresses, Cc after To", () => {
  const a = (name: string, email: string) => ({ name, email });
  expect(recipientsLine({ to: [a("Sam Rivera", "Sam@northwind.io"), a("", "dana@x.dev")], cc: [a("Priya N", "p@x.dev")] }, ["sam@northwind.io"])).toBe("To: me, dana@x.dev  Cc: Priya N");
  expect(recipientsLine({ to: [], cc: [] })).toBe("To: undisclosed recipients");
  expect(recipientsLine({ to: [], cc: [a("Ada", "ada@x.dev")] })).toBe("Cc: Ada");
});

test("attachmentKind by type, or by name when the type is generic", () => {
  expect(attachmentKind({ filename: "receipt.pdf", mimeType: "application/pdf" })).toBe("pdf");
  expect(attachmentKind({ filename: "IMG_2041.HEIC", mimeType: "application/octet-stream" })).toBe("image");
  expect(attachmentKind({ filename: "Q4.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).toBe("spreadsheet");
  expect(attachmentKind({ filename: "notes.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })).toBe("document");
  expect(attachmentKind({ filename: "invite.ics", mimeType: "text/calendar" })).toBe("calendar");
  expect(attachmentKind({ filename: "blob", mimeType: "application/octet-stream" })).toBe("file");
});

test("an SVG is an image, but not one the photo viewer can draw", () => {
  for (const a of [{ filename: "logo.svg", mimeType: "image/svg+xml" }, { filename: "Logo.SVG", mimeType: "application/octet-stream" }]) {
    expect(attachmentKind(a)).toBe("image");
    expect(isSvg(a)).toBe(true);
  }
  expect(isSvg({ filename: "IMG_2041.HEIC", mimeType: "image/heic" })).toBe(false);
});

test("linkify: web and mail addresses, and international phone numbers, but not order numbers or dates", () => {
  const links = (t: string) =>
    linkify(t)
      .filter((p) => p.href)
      .map((p) => [p.text, p.href]);
  expect(links("see https://lumenhotels.com/spa. Or mail ana+web@lumenhotels.com")).toEqual([
    ["https://lumenhotels.com/spa", "https://lumenhotels.com/spa"],
    ["ana+web@lumenhotels.com", "mailto:ana+web@lumenhotels.com"],
  ]);
  expect(links("Call me on +34 612 345 678 if easier.")).toEqual([["+34 612 345 678", "tel:+34612345678"]]);
  expect(links("+1 (415) 555-0100 | northwind.io")).toEqual([["+1 (415) 555-0100", "tel:+14155550100"]]);
  expect(links("Receipt #2381-0042, paid 2026-12-03, up +18% on Q3, ref 0612 345 678")).toEqual([]);
  expect(
    linkify("Call +34 612 345 678.")
      .map((p) => p.text)
      .join(""),
  ).toBe("Call +34 612 345 678.");
});

test("a download says how far it has got, against the server's size or else the mail's", () => {
  expect(downloaded(13_002_342, 148_220_412, 1)).toEqual({ text: "12.4 MB of 141.4 MB", share: 13_002_342 / 148_220_412 });
  expect(downloaded(512_000, -1, 1_024_000).text).toBe("500 KB of 1000 KB");
  // the mail's size was wrong: no share to show, only what's arrived
  expect(downloaded(3_000_000, -1, 48_213)).toEqual({ text: "2.9 MB", share: null });
});

test("a long run of attachments folds after the first three, saying how many more and how big", () => {
  const items = Array.from({ length: 11 }, (_, i) => ({ id: i, size: 1024 * 1024 }));
  const f = foldAttachments(items, false);
  expect(f.shown.map((a) => a.id)).toEqual([0, 1, 2]);
  expect(f.more).toEqual({ count: 8, size: 8 * 1024 * 1024 });
  expect(foldAttachments(items, true)).toEqual({ shown: items, more: null });
  // one hidden row is no saving: four show whole
  expect(foldAttachments(items.slice(0, 4), false).more).toBeNull();
  expect(foldAttachments(items.slice(0, 5), false).more?.count).toBe(2);
});

test("an account with no name, on a Tern that says nothing of its calendar, has no line under it in Settings", () => {
  expect(accountSubtitle({ name: "", calendar: undefined })).toBe("");
  expect(accountSubtitle({ name: "  ", calendar: undefined })).toBe("");
  expect(accountSubtitle({ name: "Ada", calendar: undefined })).toBe("Ada");
  expect(accountSubtitle({ name: "", calendar: { granted: true, status: "ok" } as never })).toBe("Mail, Calendar");
  expect(accountSubtitle({ name: "Ada", calendar: { granted: false } as never })).toBe("Ada · Mail · Calendar not allowed");
});

test("an address or host in Settings may break after its @ and its domain's dots at the large sizes, and reads the same", () => {
  expect(wrapsAt("sam.rivera@gmail.com")).toBe("sam.rivera@\u200Bgmail.\u200Bcom");
  expect(wrapsAt("forge.tail1234.ts.net:7528")).toBe("forge.\u200Btail1234.\u200Bts.\u200Bnet:7528");
  // nothing after a trailing dot to break before
  expect(wrapsAt("end.")).toBe("end.");
  expect(wrapsAt("sam.rivera@gmail.com").replaceAll("\u200B", "")).toBe("sam.rivera@gmail.com");
});

test("VoiceOver hears whether the Unread filter is on from its name", () => {
  expect(unreadLabel(true)).toBe("Unread Only, On");
  expect(unreadLabel(false)).toBe("Unread Only");
});

test("textDirection: by the first letter with a direction", () => {
  expect(textDirection("مرحباً سام،")).toBe("rtl");
  expect(textDirection("היי סאם, ה-deadline")).toBe("rtl");
  // digits and punctuation first don't decide; the first letter does
  expect(textDirection("17:00 — סיכום")).toBe("rtl");
  expect(textDirection("Q4: סיכום הפגישה")).toBe("ltr");
  expect(textDirection("Hello")).toBe("ltr");
  expect(textDirection("")).toBe("ltr");
  expect(textDirection(null)).toBe("ltr");
});

test("textBlocks: a long text in blocks at line breaks, nothing lost", () => {
  expect(textBlocks("short")).toEqual(["short"]);
  const log = Array.from({ length: 4000 }, (_, i) => `line ${i} p99=120ms ok`).join("\n");
  const blocks = textBlocks(log);
  expect(blocks.length).toBeGreaterThan(20);
  expect(blocks.every((b) => b.length <= 3000)).toBe(true);
  // each block ends where a line did: put back with the line breaks they stand for, it is the whole text
  expect(blocks.join("\n")).toBe(log);
  expect(blocks[1].startsWith("line ")).toBe(true);
  // one line longer than a block: at a space, else anywhere
  const words = "word ".repeat(1000).trim();
  expect(textBlocks(words, 300).join(" ")).toBe(words);
  const blob = "x".repeat(700);
  expect(textBlocks(blob, 300)).toEqual(["x".repeat(300), "x".repeat(300), "x".repeat(100)]);
});

test("originalHeading: the quoted message's whole date, as the reply carries it, never \"On Today at\"", () => {
  const m = { from_name: "Mom", from_email: "linda@example.com", internal_date: Date.now() - 60_000, subject: "Sunday dinner?" };
  const year = String(new Date().getFullYear());
  const reply = originalHeading(m, "reply");
  expect(reply.heading).toStartWith("On ");
  expect(reply.heading).toEndWith(", Mom wrote:");
  expect(reply.heading).not.toMatch(/Today|Yesterday/);
  expect(reply.heading).toContain(year);
  expect(reply.meta).toBeNull();
  // a forward's lines are labelled as in the message: the date under "Date:", not a bare "Today at"
  const fwd = originalHeading({ ...m, from_name: "" }, "forward");
  expect(fwd.heading).toBe("Forwarded message");
  expect(fwd.meta!.split("\n")).toEqual(["From: linda@example.com", expect.stringMatching(new RegExp(`^Date: .*${year}.* at `)), "Subject: Sunday dinner?"]);
});
