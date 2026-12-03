import { expect, test } from "bun:test";
import { initials, listDate, participantsLine, replyRecipients, replySubject, withoutQuote } from "./format";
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
  expect(participantsLine({ participants: [{ name: "", email: "bob@x.dev" }] })).toBe("bob");
  expect(participantsLine({ participants: [{ name: "Ada Lovelace", email: "ada@x.dev" }, { name: "Me Self", email: "me@x.dev" }] }, "me@x.dev")).toBe("Ada, me");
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

test("withoutQuote trims quoted history off the end", () => {
  expect(withoutQuote("Sounds good.\n\nOn Mon, Ada wrote:\n> hi\n> there\n")).toEqual({ body: "Sounds good.", quoted: true });
  expect(withoutQuote("No quote here\n> but this is inline\nand continues")).toEqual({ body: "No quote here\n> but this is inline\nand continues", quoted: false });
});
