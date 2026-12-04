import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeGmail } from "./fake-gmail";

const dir = mkdtempSync(join(tmpdir(), "tern-send-"));
process.env.TERN_HOME = dir;
const db = await import("../src/server/db");
const { seal } = await import("../src/server/crypto");
const { events } = await import("../src/server/events");
const { quota } = await import("../src/server/gmail");
const { createApp } = await import("../src/server/app");

const demo = createApp({ demo: true });
const live = createApp({ demo: false });
type Sent = { status: number; error?: string; id?: string; threadId?: string; sendAt?: number };
const call = async (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) => {
  const res = await app.request(path, {
    method,
    headers: { "x-tern": "1", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...((await res.json()) as Record<string, unknown>) } as Sent & Record<string, unknown>;
};
const send = (body: Record<string, unknown>, app = demo) => call(app, "POST", "/api/send", { accountId: "a", subject: "Hi", text: "hello", ...body });
const upload = async (name: string, data: string | Uint8Array, type = "text/plain") => {
  const res = await live.request(`/api/uploads?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "x-tern": "1", "content-type": type }, body: data });
  return { status: res.status, ...((await res.json()) as { id: string; error?: string; size: number; mimeType: string }) };
};

let gmail: FakeGmail;
let uninstall = () => {};
beforeAll(() => {
  db.openDb(join(dir, "t.db"));
  const token = seal(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_at: Date.now() + 3_600_000 }));
  db.upsertAccount({ id: "a", email: "me@x.io", name: "Me", token });
  db.upsertAccount({ id: "b", email: "me@y.io", name: "Me", token });
  db.upsertMessages([
    {
      id: "1", account_id: "a", thread_id: "t", internal_date: Date.UTC(2026, 11, 2, 15, 0), from_name: "Bo", from_email: "bo@x.io", to: [{ name: "Me", email: "me@x.io" }], cc: [],
      subject: "Lunch?", snippet: "", text: "lunch?\nat noon", html: "<html><head><style>p{}</style></head><body><p>lunch? <b>at noon</b></p></body></html>",
      labels: ["INBOX"], message_id: "<1@x.io>", references: "<0@x.io>", attachments: [{ id: "att-1", filename: "menu.pdf", mimeType: "application/pdf", size: 9 }],
    },
  ]);
  gmail = new FakeGmail({ messages: 0, minuteMs: 6_000 });
  gmail.files["1/att-1"] = new TextEncoder().encode("%PDF-menu");
  quota.minuteMs = gmail.minuteMs;
  uninstall = gmail.install();
});
afterAll(() => uninstall());

/** The decoded body of the first part of type `type` in an RFC 822 message. */
function part(mime: string, type: string) {
  const at = mime.indexOf(`Content-Type: ${type}`);
  if (at < 0) return null;
  const start = mime.indexOf("\r\n\r\n", at) + 4;
  return Buffer.from(mime.slice(start, mime.indexOf("\r\n--", start)).replace(/\r\n/g, ""), "base64").toString();
}
const headers = (mime: string) => mime.slice(0, mime.indexOf("\r\n\r\n"));

test("a recipient that isn't an address is refused with a 400 that names it", async () => {
  expect(await send({ to: "not-an-address" })).toEqual({ status: 400, error: "“not-an-address” isn't an email address" });
  expect(await send({ to: "bo@x.io", cc: "ann, cy@" })).toEqual({ status: 400, error: "“ann”, “cy@” aren't email addresses" });
  expect(await send({ to: "bo@x.io", bcc: "nope" })).toEqual({ status: 400, error: "“nope” isn't an email address" });
  expect((await send({ to: " " })).status).toBe(400);
});

test("a semicolon-separated list sends to each address", async () => {
  const { status, threadId } = await send({ to: "a@b.com; c@d.com" });
  expect(status).toBe(200);
  expect(db.threadMessages("a", threadId!)[0].to.map((a) => a.email)).toEqual(["a@b.com", "c@d.com"]);
});

test("a reply sent from an account the thread isn't in is refused", async () => {
  const res = await send({ accountId: "b", threadId: "t", to: "bo@x.io" });
  expect(res.status).toBe(400);
  expect(res.error).toContain("me@y.io");
  expect((await send({ threadId: "t", to: "bo@x.io" })).status).toBe(200);
});

test("a formatted reply goes to Gmail as HTML and plain text, in its thread, with the message it answers quoted", async () => {
  const before = gmail.sent.length;
  const res = await send(
    { to: "Bo <bo@x.io>", threadId: "t", quote: "1", subject: "Re: Lunch?", html: "Sure, <b>noon</b> works.<div><ul><li>bring the <a href=\"https://x.io/menu\">menu</a></li><li>and Sam</li></ul></div>" },
    live,
  );
  expect(res.status).toBe(200);
  const [sent] = gmail.sent.slice(before);
  expect(sent.threadId).toBe("t");
  const head = headers(sent.mime);
  expect(head).toContain("To: Bo <bo@x.io>");
  expect(head).toContain("In-Reply-To: <1@x.io>");
  expect(head).toContain("References: <0@x.io> <1@x.io>");
  expect(head).toContain("multipart/alternative");
  expect(part(sent.mime, "text/plain")).toBe(
    "Sure, noon works.\n- bring the menu (https://x.io/menu)\n- and Sam\n\nOn Wed, Dec 2, 2026 at " +
      new Date(Date.UTC(2026, 11, 2, 15, 0)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) +
      ", Bo <bo@x.io> wrote:\n> lunch?\n> at noon",
  );
  const html = part(sent.mime, "text/html")!;
  expect(html).toContain("Sure, <b>noon</b> works.");
  expect(html).toContain('<blockquote class="gmail_quote"');
  expect(html).toContain("<p>lunch? <b>at noon</b></p>");
  // the quoted message's own page wrapper and styles stay out of the reply
  expect(html).not.toContain("<head>");
  expect(html).not.toContain("<style>");
  // it's fetched back and filed in the thread
  expect(db.threadMessages("a", "t").some((m) => m.id === sent.id && m.labels.includes("SENT"))).toBe(true);
});

test("a forward carries the original's files and new ones, under a note, with Bcc kept out of To", async () => {
  const up = await upload("notes – café.txt", "see you there");
  expect(up.status).toBe(200);
  expect(up).toMatchObject({ size: 13, mimeType: "text/plain" });
  const before = gmail.sent.length;
  const res = await send(
    { to: "", bcc: "ann@x.io", subject: "Fwd: Lunch?", forward: "1", html: "FYI", attachments: [{ message: "1", id: "att-1" }, { upload: up.id }] },
    live,
  );
  expect(res.status).toBe(200);
  const [sent] = gmail.sent.slice(before);
  const head = headers(sent.mime);
  expect(head).not.toContain("To:");
  expect(head).toContain("Bcc: ann@x.io");
  expect(head).toContain("multipart/mixed");
  expect(part(sent.mime, "text/plain")).toContain("FYI\n\n---------- Forwarded message ---------\nFrom: Bo <bo@x.io>\n");
  expect(part(sent.mime, "text/plain")).toContain("Subject: Lunch?\nTo: Me <me@x.io>\n\nlunch?\nat noon");
  expect(part(sent.mime, "application/pdf")).toBe("%PDF-menu");
  expect(sent.mime).toContain('Content-Disposition: attachment; filename="notes _ caf_.txt"; filename*=UTF-8\'\'notes%20%E2%80%93%20caf%C3%A9.txt');
  expect(part(sent.mime, "text/plain; name=")).toBe("see you there");
  // what was uploaded for it is gone once it's sent
  expect(db.getUpload(up.id)).toBeNull();
});

test("a message too big for a JSON body goes to Gmail as an upload", async () => {
  const big = await upload("photo.jpg", new Uint8Array(4_000_000).fill(7), "image/jpeg");
  const before = gmail.sent.length;
  expect((await send({ to: "bo@x.io", attachments: [{ upload: big.id }] }, live)).status).toBe(200);
  const [sent] = gmail.sent.slice(before);
  expect(sent.upload).toBe(true);
  expect(Buffer.from(part(sent.mime, "image/jpeg")!, "latin1").length).toBeGreaterThan(0);
});

test("attachments are checked before the send is queued", async () => {
  expect(await send({ to: "bo@x.io", attachments: [{ upload: "gone" }] }, live)).toEqual({ status: 400, error: "An attachment didn't finish uploading. Attach it again." });
  expect((await send({ to: "bo@x.io", attachments: [{ message: "1", id: "nope" }] }, live)).status).toBe(400);
  db.saveUpload({ id: "huge1", filename: "a.bin", mimeType: "application/octet-stream", size: 14 * 1024 * 1024, data: new Uint8Array(1) });
  db.saveUpload({ id: "huge2", filename: "b.bin", mimeType: "application/octet-stream", size: 14 * 1024 * 1024, data: new Uint8Array(1) });
  expect(await send({ to: "bo@x.io", attachments: [{ upload: "huge1" }, { upload: "huge2" }] }, live)).toEqual({
    status: 400, error: "Attachments come to 28 MB; Gmail takes up to 25 MB",
  });
  expect((await upload("empty.txt", "")).status).toBe(400);
});

test("a held send can be undone until it goes, and says when it went", async () => {
  const seen: unknown[] = [];
  const off = events.on((e) => e.type === "send" && seen.push(e));
  try {
    const before = gmail.sent.length;
    const undone = await send({ to: "bo@x.io", subject: "Never mind", delayMs: 150 }, live);
    expect(undone.status).toBe(200);
    expect(undone.sendAt).toBeGreaterThan(Date.now());
    expect((await call(live, "DELETE", `/api/send/${undone.id}`)).status).toBe(200);

    const kept = await send({ to: "bo@x.io", subject: "On my way", delayMs: 150 }, live);
    await Bun.sleep(600);
    expect(gmail.sent.slice(before).map((m) => /Subject: (.*)/.exec(m.mime)?.[1])).toEqual(["On my way"]);
    expect(seen).toEqual([{ type: "send", id: kept.id, status: "sent", accountId: "a", threadId: `t${gmail.sent.at(-1)!.id}` }]);
    // gone to Gmail: too late to take back
    expect(await call(live, "DELETE", `/api/send/${kept.id}`)).toEqual({ status: 409, error: "It's already sent." });
  } finally {
    off();
  }
});

test("a send asked for again (its answer lost as the connection dropped) is the same send, never a second message", async () => {
  const before = gmail.sent.length;
  const first = await send({ to: "bo@x.io", subject: "Only once", delayMs: 150, draft: { id: "once" } }, live);
  // the phone never heard back, so it asks again with the same draft: while held, after it went
  const held = await send({ to: "bo@x.io", subject: "Only once", delayMs: 150, draft: { id: "once" } }, live);
  expect(held).toMatchObject({ status: 200, id: first.id, sendAt: first.sendAt });
  await Bun.sleep(500);
  const late = await send({ to: "bo@x.io", subject: "Only once", delayMs: 150, draft: { id: "once" } }, live);
  expect(late).toMatchObject({ status: 200, id: first.id });
  expect(late.sendAt).toBeUndefined();
  await Bun.sleep(400);
  expect(gmail.sent.slice(before).map((m) => /Subject: (.*)/.exec(m.mime)?.[1])).toEqual(["Only once"]);
  // taken back with Undo, it's a new send when asked for again
  const undone = await send({ to: "bo@x.io", subject: "Twice", delayMs: 5_000, draft: { id: "twice" } }, live);
  expect((await call(live, "DELETE", `/api/send/${undone.id}`)).status).toBe(200);
  const again = await send({ to: "bo@x.io", subject: "Twice", delayMs: 5_000, draft: { id: "twice" } }, live);
  expect(again.id).not.toBe(undone.id);
  expect((await call(live, "DELETE", `/api/send/${again.id}`)).status).toBe(200);
});

test("a send asked for again more than a day after it went is still that send: Tern keeps which drafts it sent for 30 days", async () => {
  const { resumeOutbox } = await import("../src/server/actions");
  const { Database } = await import("bun:sqlite");
  const before = gmail.sent.length;
  const first = await send({ to: "bo@x.io", subject: "Days later", delayMs: 100, draft: { id: "days-later" } }, live);
  await Bun.sleep(400);
  expect(gmail.sent.length).toBe(before + 1);
  const went = (await outbox(first.id!))!.threadId;
  expect(went).toBeTruthy();
  // the phone lost the answer and was out of reach for two days: Tern has let go of the send itself by then
  const raw = new Database(join(dir, "t.db"));
  const aged = (days: number) => {
    const at = Date.now() - days * 86400_000;
    raw.query("UPDATE outbox SET updated_at = ? WHERE id = ?").run(at, first.id!);
    if (days > 30) raw.query("UPDATE sent_drafts SET sent_at = ? WHERE draft_id = ?").run(at, "days-later");
  };
  try {
    aged(2);
    resumeOutbox(false);
    expect(await outbox(first.id!)).toBeUndefined();
    const late = await send({ to: "bo@x.io", subject: "Days later", delayMs: 100, draft: { id: "days-later" } }, live);
    // with the conversation it went into, so the phone refreshes that one too
    expect(late).toMatchObject({ status: 200, id: first.id, threadId: went });
    expect(late.sendAt).toBeUndefined();
    await Bun.sleep(300);
    expect(gmail.sent.length).toBe(before + 1);
    // after 30 days the record goes too: what's asked for then is a new message
    aged(31);
    resumeOutbox(false);
    const fresh = await send({ to: "bo@x.io", subject: "Days later", delayMs: 5_000, draft: { id: "days-later" } }, live);
    expect(fresh.id).not.toBe(first.id);
    expect(fresh.sendAt).toBeGreaterThan(Date.now());
    expect((await call(live, "DELETE", `/api/send/${fresh.id}`)).status).toBe(200);
  } finally {
    raw.close();
  }
});

type Outbox = { sends: { id: string; status: string; error: string | null; threadId: string | null; draft: unknown }[] };
const outbox = async (id: string) => ((await call(live, "GET", "/api/outbox")) as unknown as Outbox).sends.find((s) => s.id === id);

test("a held send outlives a restart: it goes when Tern is back, and the page that sent it can ask how it went", async () => {
  const { pauseOutbox, resumeOutbox } = await import("../src/server/actions");
  const before = gmail.sent.length;
  const held = await send({ to: "bo@x.io", subject: "Across a restart", delayMs: 150, draft: { id: "d1", subject: "Across a restart" } }, live);
  // Tern stops before it's due: nothing goes, and it's still on disk with the composer's copy
  pauseOutbox();
  await Bun.sleep(300);
  expect(gmail.sent.length).toBe(before);
  expect(await outbox(held.id!)).toMatchObject({ status: "held", draft: { id: "d1" } });
  // back up, past when it was due: it goes at once, and Undo can't reach it any more
  resumeOutbox(false);
  await Bun.sleep(200);
  expect(gmail.sent.slice(before).map((m) => /Subject: (.*)/.exec(m.mime)?.[1])).toEqual(["Across a restart"]);
  expect(await outbox(held.id!)).toMatchObject({ status: "sent", threadId: `t${gmail.sent.at(-1)!.id}`, draft: null });
  expect((await call(live, "DELETE", `/api/send/${held.id}`)).status).toBe(409);
});

test("a send Tern can't finish after a restart is failed, says why, and keeps its draft to open again", async () => {
  const { INTERRUPTED, pauseOutbox, resumeOutbox } = await import("../src/server/actions");
  // Gmail had this one when Tern stopped: it may have gone, so it isn't sent twice
  db.holdSend({ id: "mid", accountId: "a", input: JSON.stringify({ accountId: "a", to: "bo@x.io", subject: "?" }), draft: '{"id":"d2"}', sendAt: Date.now() });
  db.moveSend("mid", "held", "sending");
  // this one's file is gone by the time it's due
  const file = await upload("notes.txt", "notes");
  const gone = await send({ to: "bo@x.io", subject: "With notes", attachments: [{ upload: file.id }], delayMs: 5_000, draft: { id: "d3" } }, live);
  pauseOutbox();
  db.deleteUploads([file.id]);
  db.holdSend({ id: "due", accountId: "a", input: JSON.stringify({ accountId: "a", to: "bo@x.io", subject: "x", attachments: [{ upload: file.id }] }), sendAt: Date.now() - 1 });

  const seen: unknown[] = [];
  const off = events.on((e) => e.type === "send" && seen.push(e));
  try {
    resumeOutbox(false);
    await Bun.sleep(100);
    expect(await outbox("mid")).toMatchObject({ status: "failed", error: INTERRUPTED, draft: { id: "d2" } });
    expect(await outbox("due")).toMatchObject({ status: "failed", error: "An attachment didn't finish uploading. Attach it again." });
    expect(seen).toEqual([{ type: "send", id: "due", status: "failed", accountId: "a", error: "An attachment didn't finish uploading. Attach it again." }]);
    // still held, and still undoable after the restart
    expect(await outbox(gone.id!)).toMatchObject({ status: "held", draft: { id: "d3" } });
    expect((await call(live, "DELETE", `/api/send/${gone.id}`)).status).toBe(200);
    expect(await outbox(gone.id!)).toBeUndefined();
    // opened again: dealt with
    expect((await call(live, "DELETE", "/api/outbox/mid")).status).toBe(200);
    expect(await outbox("mid")).toBeUndefined();
  } finally {
    off();
  }
});

test("contacts rank whom you write to over who writes to you, and leave out machines", async () => {
  const at = Date.now() - 3_600_000;
  db.upsertMessages([
    { id: "c1", account_id: "a", thread_id: "c1", internal_date: at, from_name: "Me", from_email: "me@x.io", to: [{ name: "Ada L", email: "Ada@x.io" }], cc: [{ name: "", email: "noreply@shop.io" }],
      subject: "", snippet: "", text: "", html: "", labels: ["SENT"], message_id: "", references: "", attachments: [] },
    { id: "c2", account_id: "a", thread_id: "c2", internal_date: at + 1, from_name: "Ada Lovelace", from_email: "ada@x.io", to: [], cc: [],
      subject: "", snippet: "", text: "", html: "", labels: ["INBOX"], message_id: "", references: "", attachments: [] },
    { id: "c3", account_id: "a", thread_id: "c3", internal_date: at, from_name: "GitHub", from_email: "notifications@github.com", to: [], cc: [],
      subject: "", snippet: "", text: "", html: "", labels: ["INBOX"], message_id: "", references: "", attachments: [] },
    ...["c5", "c6"].map((id) => ({ id, account_id: "a", thread_id: id, internal_date: at, from_name: "Cy", from_email: "cy@x.io", to: [], cc: [],
      subject: "", snippet: "", text: "", html: "", labels: ["INBOX"], message_id: "", references: "", attachments: [] })),
    { id: "c4", account_id: "a", thread_id: "c4", internal_date: at, from_name: "Spammy", from_email: "win@prize.io", to: [], cc: [],
      subject: "", snippet: "", text: "", html: "", labels: ["SPAM"], message_id: "", references: "", attachments: [] },
  ]);
  const { contacts } = (await call(demo, "GET", "/api/contacts")) as unknown as { contacts: { name: string; email: string }[] };
  const emails = contacts.map((c) => c.email);
  // written to once and heard from once beats only heard from twice
  expect(emails.indexOf("ada@x.io")).toBeLessThan(emails.indexOf("cy@x.io"));
  // the latest name they went by
  expect(contacts.find((c) => c.email === "ada@x.io")!.name).toBe("Ada Lovelace");
  // written to, so kept, though it looks automated
  expect(emails).toContain("noreply@shop.io");
  expect(emails).not.toContain("notifications@github.com");
  expect(emails).not.toContain("win@prize.io");
  // you've written to Bo most of all
  expect(emails[0]).toBe("bo@x.io");
});

test("each account keeps its own signature", async () => {
  expect((await call(demo, "PATCH", "/api/accounts/a", { signature: "Sam\nNorthwind  \n\n" })).status).toBe(200);
  const { accounts } = (await call(demo, "GET", "/api/accounts")) as unknown as { accounts: { id: string; signature: string }[] };
  expect(accounts.find((a) => a.id === "a")!.signature).toBe("Sam\nNorthwind");
  expect(accounts.find((a) => a.id === "b")!.signature).toBe("");
});
