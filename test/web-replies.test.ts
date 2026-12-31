import { expect, test } from "bun:test";
import { prepare } from "../src/server/actions";
import { getThread, openDb, upsertAccount, upsertMessages } from "../src/server/db";
import { buildMime } from "../src/server/mime";
import { replyDraft, sentMessages } from "../src/web/components/reader";
import type { Message } from "../src/web/lib/api";
import { draftInput } from "../src/web/lib/compose";

// Exercise the real desktop → draft → MIME boundary, never the delivery or queue path.
test("group, earlier and sent-only replies match the source across To/Cc, quote and reply headers", () => {
  openDb(":memory:");
  const me = "sam@example.test";
  upsertAccount({ id: "work", email: me, name: "Sam", token: null });
  const addresses = (...emails: string[]) => emails.map((email) => ({ name: "", email: `${email}@example.test` }));
  const msg = (i: number, thread: string, from: string, to: string[], cc: string[] = []) => ({
    id: `m${i}`, account_id: "work", thread_id: thread, internal_date: Date.UTC(2026, 11, i),
    from_name: from, from_email: `${from}@example.test`, to: addresses(...to), cc: addresses(...cc),
    subject: "Handoff", text: `Only message ${i}`, html: "", snippet: "", labels: [from === "sam" ? "SENT" : "INBOX"],
    attachments: [], message_id: `<m${i}@example.test>`, references: `<parent${i}@example.test>`,
  });
  const dana = msg(1, "group", "dana", ["sam", "tomas"], ["priya", "TOMAS"]);
  const priya = msg(2, "group", "priya", ["tomas", "dana", "SAM"], ["priya", "TOMAS"]);
  const sam = msg(3, "group", "sam", ["tomas", "dana", "priya"]);
  const first = msg(4, "sent-only", "sam", ["dana"]);
  const last = msg(5, "sent-only", "sam", ["SAM", "tomas", "TOMAS"], ["sam", "priya", "tomas"]);
  const draft = { ...msg(6, "sent-only", "sam", ["other"]), labels: ["DRAFT"] };
  upsertMessages([dana, priya, sam, first, last, draft]);
  const check = (source: Message, all: boolean, to: string[], cc: string[], explicit = false) => {
    const { thread, messages } = getThread("work", source.thread_id)!;
    // Even if an extended client has a Bcc field, never fold it into a reply.
    const candidates = (explicit ? [source] : sentMessages(messages)).map((m) => ({ ...m, bcc: addresses("hidden") }));
    const reply = replyDraft(thread, candidates, me, all);
    expect(reply.quote).toBe(source.id);
    expect(reply.quoted).toContain(source.text);
    const input = draftInput({ ...reply, id: "draft", text: "Thanks" }, "work");
    const { out } = prepare(input);
    expect(out.to.map((a) => a.email)).toEqual(addresses(...to).map((a) => a.email));
    expect(out.cc?.map((a) => a.email)).toEqual(addresses(...cc).map((a) => a.email));
    expect(out.bcc).toEqual([]);
    expect(out.text).toContain(`> ${source.text}`);
    const headers = buildMime(out).split("\r\n\r\n", 1)[0];
    expect(headers).toContain(`In-Reply-To: ${source.message_id}`);
    expect(headers).toContain(`References: ${source.references} ${source.message_id}`);
    expect(headers).not.toContain("Bcc:");
    expect(headers).not.toContain("hidden@example.test");
  };
  check(priya, false, ["priya"], []);
  check(priya, true, ["priya"], ["tomas", "dana"]);
  check(dana, true, ["dana"], ["tomas", "priya"], true);
  check(sam, false, ["tomas", "dana", "priya"], [], true);
  // Only Gmail's SENT label identifies this newer send-as address as mine.
  const alias = { ...msg(7, "group", "alias", ["lee"], ["sam", "jo"]), labels: ["SENT"] };
  upsertMessages([alias]);
  check(priya, false, ["priya"], []);
  check(priya, true, ["priya"], ["tomas", "dana"]);
  check(alias, true, ["lee"], ["jo"], true);
  check(last, false, ["tomas"], []);
  check(last, true, ["tomas"], ["priya"]);
  check(first, true, ["dana"], [], true);
  const bccOnly = { ...last, to: addresses("SAM"), cc: [], bcc: addresses("hidden") };
  const sent = getThread("work", "sent-only")!.thread;
  expect(replyDraft(sent, [bccOnly], me, true)).toMatchObject({ to: "", cc: "" });
});
