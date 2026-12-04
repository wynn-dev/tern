import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeGmail } from "./fake-gmail";

const dir = mkdtempSync(join(tmpdir(), "tern-drafts-"));
process.env.TERN_HOME = dir;
const db = await import("../src/server/db");
const { seal } = await import("../src/server/crypto");
const { quota } = await import("../src/server/gmail");
const { pacing, resumeDrafts, syncDraft } = await import("../src/server/drafts");
const { createApp } = await import("../src/server/app");

const live = createApp({ demo: false });
const demo = createApp({ demo: true });
type Res = { status: number; error?: string; draft?: Record<string, unknown> } & Record<string, unknown>;
const call = async (method: string, path: string, body?: unknown, app = live) => {
  const res = await app.request(path, {
    method,
    headers: { "x-tern": "1", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...((await res.json()) as Record<string, unknown>) } as Res;
};
/** Save draft `id` as the composer does, and wait for its copy to reach Gmail. */
const save = async (id: string, input: Record<string, unknown>, app = live) => {
  const r = await call("PUT", `/api/drafts/${id}`, { accountId: "a", to: "", subject: "", text: "", ...input, draft: { id, mode: "new", ...input } }, app);
  await syncDraft(id, app === demo);
  return r;
};
const subject = (mime: string) => /Subject: (.*)/.exec(mime)?.[1];

let gmail: FakeGmail;
let uninstall = () => {};
beforeAll(() => {
  db.openDb(join(dir, "t.db"));
  const token = seal(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_at: Date.now() + 3_600_000 }));
  db.upsertAccount({ id: "a", email: "me@x.io", name: "Me", token });
  db.upsertAccount({ id: "b", email: "me@y.io", name: "Me", token });
  gmail = new FakeGmail({ messages: 0, minuteMs: 6_000 });
  quota.minuteMs = gmail.minuteMs;
  uninstall = gmail.install();
});
afterAll(() => uninstall());

test("a draft is kept as it's saved and copied to Gmail; later saves replace that one Gmail draft", async () => {
  expect((await save("d1", { to: "bo@x.io", subject: "Plans", html: "<div>Half <b>a</b> thought</div>" })).status).toBe(200);
  const [first] = [...gmail.drafts.values()];
  expect(subject(first.mime)).toBe("Plans");
  expect(first.mime).toContain("To: bo@x.io");
  // its message is in Tern, as a draft, and Drafts lists it
  expect(db.getMessage("a", first.messageId)?.labels).toEqual(["DRAFT"]);

  await save("d1", { to: "bo@x.io, cy@x.io", subject: "Plans for Friday", html: "<div>A whole thought</div>" });
  expect(gmail.drafts.size).toBe(1);
  const now = gmail.drafts.get(first.id)!;
  expect(subject(now.mime)).toBe("Plans for Friday");
  expect(gmail.draftSaves.filter((s) => s.id === first.id).map((s) => s.method)).toEqual(["POST", "PUT"]);
  // Gmail gave it a new message; the old one is gone from Tern
  expect(db.getMessage("a", first.messageId)).toBeNull();
  expect(db.getMessage("a", now.messageId)?.subject).toBe("Plans for Friday");
  // a reload gets back what the composer had
  expect((await call("GET", "/api/drafts/d1")).draft).toMatchObject({ id: "d1", subject: "Plans for Friday" });
});

test("half-written drafts save: no one to send to yet, or an address still being typed", async () => {
  expect((await save("d2", { subject: "Ideas" })).status).toBe(200);
  expect((await save("d3", { to: "bo@x.io, cy@", subject: "Typing" })).status).toBe(200);
  const subjects = [...gmail.drafts.values()].map((d) => subject(d.mime));
  expect(subjects).toContain("Ideas");
  expect(subjects).toContain("Typing");
});

test("saves that come in while one is on its way to Gmail are folded into one more", async () => {
  const before = gmail.draftSaves.length;
  for (const s of ["One", "Two", "Three", "Four"]) await call("PUT", "/api/drafts/d4", { accountId: "a", to: "bo@x.io", subject: s, text: s, draft: { id: "d4" } });
  await syncDraft("d4", false);
  const saves = gmail.draftSaves.slice(before);
  expect(saves.length).toBeLessThanOrEqual(2);
  expect(subject(gmail.drafts.get(saves[0].id)!.mime)).toBe("Four");
});

test("a draft Gmail won't take is still kept, says why, and goes to Gmail at the next start", async () => {
  gmail.refuseDrafts = "Backend Error";
  try {
    expect((await save("d5", { to: "bo@x.io", subject: "Offline" })).status).toBe(200);
    expect(await call("GET", "/api/drafts/d5")).toMatchObject({ status: 200, error: "Backend Error", draft: { subject: "Offline" } });
    expect([...gmail.drafts.values()].some((d) => subject(d.mime) === "Offline")).toBe(false);
  } finally {
    gmail.refuseDrafts = undefined;
  }
  resumeDrafts(false);
  await syncDraft("d5", false);
  expect([...gmail.drafts.values()].some((d) => subject(d.mime) === "Offline")).toBe(true);
  expect((await call("GET", "/api/drafts/d5")).error).toBeNull();
});

test("changing From moves the draft to the other account's Gmail", async () => {
  await save("d6", { to: "bo@x.io", subject: "From where" });
  const was = db.getDraft("d6")!;
  await save("d6", { accountId: "b", to: "bo@x.io", subject: "From where" });
  const now = db.getDraft("d6")!;
  expect(now).toMatchObject({ gmailAccount: "b" });
  expect(gmail.drafts.has(was.gmailId!)).toBe(false);
  expect(gmail.drafts.has(now.gmailId!)).toBe(true);
  expect(db.getMessage("a", was.messageId!)).toBeNull();
});

test("a sent draft leaves Drafts, in Gmail too, and a save still on its way can't bring it back", async () => {
  await save("d7", { to: "bo@x.io", subject: "Sending this" });
  const gmailId = db.getDraft("d7")!.gmailId!;
  const sent = await call("POST", "/api/send", { accountId: "a", to: "bo@x.io", subject: "Sending this", text: "hi", delayMs: 100, draft: { id: "d7" } });
  expect(sent.status).toBe(200);
  // held for Undo: still a draft
  expect(gmail.drafts.has(gmailId)).toBe(true);
  await Bun.sleep(500);
  expect(gmail.drafts.has(gmailId)).toBe(false);
  expect(await call("PUT", "/api/drafts/d7", { accountId: "a", to: "bo@x.io", subject: "Late save", draft: { id: "d7" } })).toMatchObject({ status: 409 });
  expect((await call("GET", "/api/drafts/d7")).status).toBe(404);
});

test("discarding a draft deletes it here and in Gmail, and a later save (another tab) can't bring it back", async () => {
  await save("d8", { to: "bo@x.io", subject: "Never mind" });
  const row = db.getDraft("d8")!;
  expect(await call("DELETE", "/api/drafts/d8")).toMatchObject({ status: 200, ok: true });
  expect(gmail.drafts.has(row.gmailId!)).toBe(false);
  expect(db.getMessage("a", row.messageId!)).toBeNull();
  expect(await call("GET", "/api/drafts/d8")).toMatchObject({ status: 404 });
  // a tab that still has it open saves: it's told the draft is gone, and Gmail doesn't get it again
  expect(await save("d8", { to: "bo@x.io", subject: "Never mind", text: "still typing" })).toMatchObject({ status: 409 });
  expect([...gmail.drafts.values()].some((d) => subject(d.mime) === "Never mind")).toBe(false);
});

test("deleted from Drafts in another tab, the draft open in this one can't put it back either", async () => {
  await save("d8b", { to: "bo@x.io", subject: "Scrap this" });
  const row = db.getDraft("d8b")!;
  expect(await call("POST", "/api/drafts/discard", { accountId: "a", messageId: row.messageId })).toMatchObject({ status: 200, ok: true, id: "d8b" });
  expect(await save("d8b", { to: "bo@x.io", subject: "Scrap this", text: "ab" })).toMatchObject({ status: 409 });
  expect([...gmail.drafts.values()].some((d) => subject(d.mime) === "Scrap this")).toBe(false);
});

test("a draft written in Gmail opens with its Bcc and files, and saving it replaces that Gmail draft", async () => {
  // a draft Gmail has, synced into Tern as a message
  const mime = ["From: me@x.io", "To: Bo <bo@x.io>", "Bcc: boss@x.io", "Subject: From my phone", "", "typed on the train"].join("\r\n");
  gmail.drafts.set("rg", { id: "rg", messageId: "gm1", mime });
  gmail.files["gm1/f1"] = new TextEncoder().encode("ticket");
  db.upsertMessages([{
    id: "gm1", account_id: "a", thread_id: "tg", internal_date: Date.now(), from_name: "Me", from_email: "me@x.io", to: [{ name: "Bo", email: "bo@x.io" }], cc: [],
    subject: "From my phone", snippet: "", text: "typed on the train", html: "", labels: ["DRAFT"], message_id: "", references: "",
    attachments: [{ id: "f1", filename: "ticket.txt", mimeType: "text/plain", size: 6 }],
  }]);
  const { status, draft } = await call("POST", "/api/drafts/open", { accountId: "a", messageId: "gm1" });
  expect(status).toBe(200);
  expect(draft).toMatchObject({ mode: "new", to: "Bo <bo@x.io>", bcc: "boss@x.io", subject: "From my phone", text: "typed on the train" });
  // Gmail's body as it is, which the composer keeps until the body's edited
  expect(draft!.original).toEqual({ text: "typed on the train" });
  const files = draft!.files as { upload: string; filename: string }[];
  expect(files.map((f) => f.filename)).toEqual(["ticket.txt"]);
  expect(new TextDecoder().decode(db.getUpload(files[0].upload)!.data)).toBe("ticket");

  const id = draft!.id as string;
  await call("PUT", `/api/drafts/${id}`, { accountId: "a", to: "Bo <bo@x.io>", bcc: "boss@x.io", subject: "From my desk", text: "finished", attachments: [{ upload: files[0].upload }], draft: { ...draft, subject: "From my desk" } });
  await syncDraft(id, false);
  const now = gmail.drafts.get("rg")!;
  expect(subject(now.mime)).toBe("From my desk");
  expect(now.mime).toContain('filename="ticket.txt"');
  // opened again, by its new message: the same draft of ours
  expect((await call("POST", "/api/drafts/open", { accountId: "a", messageId: now.messageId })).draft).toMatchObject({ id, subject: "From my desk" });
});

test("a draft with files goes to Gmail at most once a minute while it's written, and at once when it's put away", async () => {
  db.saveUpload({ id: "pf1", filename: "plan.pdf", mimeType: "application/pdf", size: 4, data: new TextEncoder().encode("plan") });
  const input = { accountId: "a", to: "bo@x.io", text: "see attached", attachments: [{ upload: "pf1" }] };
  const put = (subject: string, now = "") => call("PUT", `/api/drafts/d11${now}`, { ...input, subject, draft: { id: "d11", mode: "new", subject } });
  await put("Plan v1");
  await syncDraft("d11", false);
  const gid = db.getDraft("d11")!.gmailId!;
  expect(subject(gmail.drafts.get(gid)!.mime)).toBe("Plan v1");
  const pushes = () => gmail.draftSaves.filter((s) => s.id === gid).length;
  const was = pushes();
  // typing on: Tern has each save, and Gmail, which would take the file again each time, waits its turn
  expect((await put("Plan v2")).status).toBe(200);
  await put("Plan v3");
  await Bun.sleep(20);
  expect(pushes()).toBe(was);
  expect(JSON.parse(db.getDraft("d11")!.draft).subject).toBe("Plan v3");
  // put away (Esc): it goes now
  await put("Plan v4", "?now=1");
  await syncDraft("d11", false);
  expect(pushes()).toBe(was + 1);
  expect(subject(gmail.drafts.get(gid)!.mime)).toBe("Plan v4");
  // and once its turn comes, without being asked
  pacing.filesMs = 30;
  try {
    await put("Plan v5");
    await Bun.sleep(80);
    await syncDraft("d11", false);
    expect(subject(gmail.drafts.get(gid)!.mime)).toBe("Plan v5");
  } finally {
    pacing.filesMs = 60_000;
  }
});

test("files on a draft still in Drafts are kept however old; other old uploads go", async () => {
  db.saveUpload({ id: "old1", filename: "a.txt", mimeType: "text/plain", size: 1, data: new TextEncoder().encode("a") });
  db.saveUpload({ id: "old2", filename: "b.txt", mimeType: "text/plain", size: 1, data: new TextEncoder().encode("b") });
  await save("d12", { to: "bo@x.io", subject: "Keeps a file", attachments: [{ upload: "old1" }] });
  // a start long after: everything is past its time
  db.pruneUploads(-1);
  expect(db.getUpload("old1")).not.toBeNull();
  expect(db.getUpload("old2")).toBeNull();
  // once it's gone from Drafts, so can its file
  await call("DELETE", "/api/drafts/d12");
  db.pruneUploads(-1);
  expect(db.getUpload("old1")).toBeNull();
});

test("a new message's draft stays in its conversation as it's saved again, so the reader and Drafts keep finding it", async () => {
  await save("d13", { to: "bo@x.io", subject: "Plans", text: "v1" });
  const first = db.getDraft("d13")!;
  const thread = db.getMessage("a", first.messageId!)!.thread_id;
  await save("d13", { to: "bo@x.io", subject: "Plans", text: "v2" });
  const now = db.getDraft("d13")!;
  expect(now.messageId).not.toBe(first.messageId);
  expect(db.getMessage("a", now.messageId!)!.thread_id).toBe(thread);
  // what the reader shows for that conversation, and its Edit and Delete, still work
  expect((await call("GET", `/api/threads/a/${thread}`)).status).toBe(200);
  expect((await call("POST", "/api/drafts/open", { accountId: "a", threadId: thread })).draft).toMatchObject({ id: "d13", text: "v2" });
  expect(await call("POST", "/api/drafts/discard", { accountId: "a", threadId: thread })).toMatchObject({ status: 200, ok: true, id: "d13" });
});

test("in the demo a draft is a message in Drafts, in the thread it answers", async () => {
  db.upsertMessages([{
    id: "q1", account_id: "a", thread_id: "tq", internal_date: Date.now() - 1000, from_name: "Bo", from_email: "bo@x.io", to: [{ name: "Me", email: "me@x.io" }], cc: [],
    subject: "Lunch?", snippet: "", text: "lunch?", html: "", labels: ["INBOX"], message_id: "<q1@x.io>", references: "", attachments: [],
  }]);
  await save("d9", { mode: "reply", threadId: "tq", to: "bo@x.io", subject: "Re: Lunch?", text: "Sure", quote: "q1" }, demo);
  const listed = db.queryThreads({ view: "drafts", account: "a" });
  expect(listed.map((t) => t.thread_id)).toContain("tq");
  expect(db.threadMessages("a", "tq").map((m) => m.labels)).toEqual([["INBOX"], ["DRAFT"]]);
  // a draft doesn't answer the thread
  expect(db.getThread("a", "tq")!.thread.subject).toBe("Lunch?");
});

test("Drafts counts its conversations; one opens by its thread, and deleting one written in Gmail takes it out of Gmail", async () => {
  const before = db.counts().accounts.a.drafts;
  gmail.drafts.set("rz", { id: "rz", messageId: "gz1", mime: ["From: me@x.io", "To: cy@x.io", "Subject: Old idea", "", "someday"].join("\r\n") });
  db.upsertMessages([{
    id: "gz1", account_id: "a", thread_id: "tz", internal_date: Date.now(), from_name: "Me", from_email: "me@x.io", to: [{ name: "", email: "cy@x.io" }], cc: [],
    subject: "Old idea", snippet: "", text: "someday", html: "", labels: ["DRAFT"], message_id: "", references: "", attachments: [],
  }]);
  expect(db.counts().accounts.a.drafts).toBe(before + 1);
  // Drafts lists it by the draft: who it's to, when it was saved
  const row = db.queryThreads({ view: "drafts" }).find((t) => t.thread_id === "tz");
  expect(row?.draft).toMatchObject({ to: [{ email: "cy@x.io" }] });
  expect(db.queryThreads({ view: "inbox" }).every((t) => !t.draft)).toBe(true);
  // opened from the list, by its conversation
  const opened = (await call("POST", "/api/drafts/open", { accountId: "a", threadId: "tz" })).draft as { id: string };
  expect(opened).toMatchObject({ subject: "Old idea", text: "someday" });

  // a second one, never opened in Tern: the bin deletes it in Gmail
  gmail.drafts.set("ry", { id: "ry", messageId: "gy1", mime: ["From: me@x.io", "Subject: Scrap", "", "x"].join("\r\n") });
  db.upsertMessages([{
    id: "gy1", account_id: "a", thread_id: "ty", internal_date: Date.now(), from_name: "Me", from_email: "me@x.io", to: [], cc: [],
    subject: "Scrap", snippet: "", text: "x", html: "", labels: ["DRAFT"], message_id: "", references: "", attachments: [],
  }]);
  expect(await call("POST", "/api/drafts/discard", { accountId: "a", messageId: "gy1" })).toMatchObject({ status: 200, ok: true });
  expect(gmail.drafts.has("ry")).toBe(false);
  expect(db.getMessage("a", "gy1")).toBeNull();
  // and one opened in Tern goes the same way, by its thread
  // saying which of Tern's it was, for a composer that has it open
  expect(await call("POST", "/api/drafts/discard", { accountId: "a", threadId: "tz" })).toMatchObject({ status: 200, ok: true, id: opened.id });
  expect(gmail.drafts.has("rz")).toBe(false);
  expect(db.counts().accounts.a.drafts).toBe(before);
  expect((await call("POST", "/api/drafts/open", { accountId: "a", threadId: "tz" })).status).toBe(400);
});

test("a conversation's drafts carry the composer's id for them, so a phone can tell its held reply from a draft beside it", async () => {
  db.upsertMessages([{
    id: "quiz1", account_id: "a", thread_id: "quiz", internal_date: Date.now() - 60_000, from_name: "Bo", from_email: "bo@x.io", to: [{ name: "Me", email: "me@x.io" }], cc: [],
    subject: "Quiz", snippet: "", text: "?", html: "", labels: ["INBOX"], message_id: "<quiz1@x.io>", references: "", attachments: [],
  }]);
  await save("older", { to: "bo@x.io", subject: "Re: Quiz", text: "begun yesterday", threadId: "quiz", mode: "reply" });
  await save("reply", { to: "bo@x.io", subject: "Re: Quiz", text: "sure", threadId: "quiz", mode: "reply" });
  const thread = async () => ((await call("GET", "/api/threads/a/quiz")) as unknown as { messages: { id: string; labels: string[]; draft_id?: string }[] }).messages;
  expect((await thread()).map((m) => m.draft_id ?? null)).toEqual([null, "older", "reply"]);
  // sent: closed, its message still there till Gmail lets go of it, and still known by its id meanwhile
  db.closeDraft("reply");
  expect((await thread()).map((m) => m.draft_id ?? null)).toEqual([null, "older", "reply"]);
});

test("a draft Tern didn't write says so (draft_id null), so a phone can tell this Tern from one that sends no ids at all", async () => {
  db.upsertMessages([
    {
      id: "gm1", account_id: "a", thread_id: "gmq", internal_date: Date.now() - 60_000, from_name: "Bo", from_email: "bo@x.io", to: [{ name: "Me", email: "me@x.io" }], cc: [],
      subject: "Gmail's", snippet: "", text: "?", html: "", labels: ["INBOX"], message_id: "<gm1@x.io>", references: "", attachments: [],
    },
    {
      id: "gm2", account_id: "a", thread_id: "gmq", internal_date: Date.now() - 30_000, from_name: "Me", from_email: "me@x.io", to: [{ name: "Bo", email: "bo@x.io" }], cc: [],
      subject: "Re: Gmail's", snippet: "", text: "begun in Gmail", html: "", labels: ["DRAFT"], message_id: "<gm2@x.io>", references: "", attachments: [],
    },
  ]);
  const { messages } = (await call("GET", "/api/threads/a/gmq")) as unknown as { messages: Record<string, unknown>[] };
  expect(messages.map((m) => ("draft_id" in m ? m.draft_id : "absent"))).toEqual(["absent", null]);
});
