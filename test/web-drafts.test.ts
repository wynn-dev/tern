import { afterEach, beforeEach, expect, test } from "bun:test";
import { toast as sonner } from "sonner";

// a page's storage, for the draft a reload opens again
const stored = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
} as Storage;
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0) as unknown as number;

const drafts = await import("../src/web/lib/drafts");
const { editCompose, liveDraft, useStore } = await import("../src/web/lib/store");

const realFetch = globalThis.fetch;
type Call = { key: string; body?: Record<string, unknown> };
let calls: Call[] = [];
/** A fake server: `routes` answers "METHOD /path" (a number is an error status); every call is recorded. */
function server(routes: Record<string, unknown> = {}) {
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const r = routes[key];
    if (typeof r === "number") return Response.json({ error: "Nope" }, { status: r });
    return Response.json(r ?? { ok: true });
  }) as typeof fetch;
}
const s = () => useStore.getState();
const toasts = () => sonner.getToasts().map((t) => ("title" in t ? String(t.title) : ""));
/** The "Saved to Drafts" toast of draft `id`, if it has had one. */
const savedToast = (id: string) => sonner.getToasts().find((t) => t.id === `draft-${id}` && "title" in t && t.title === "Saved to Drafts");
const action = (title: string) => (sonner.getToasts().findLast((t) => "title" in t && t.title === title) as { action: { onClick: (e: unknown) => void } }).action;
/** Open a draft as the composer does, and type into it. */
const write = (p: Record<string, unknown>) => {
  s().openCompose({ accountId: "a", to: "bo@x.io", subject: "Plans", ...p });
  editCompose({ ...liveDraft()!, base: "" });
  editCompose({ ...liveDraft()!, text: "Half a thought" });
  return liveDraft()!;
};

beforeEach(() => server());
afterEach(() => {
  globalThis.fetch = realFetch;
  s().closeCompose();
  stored.clear();
});

test("a draft with something written saves a moment after the last change, with what it sends", async () => {
  const d = write({ id: "w1" });
  drafts.scheduleSave(d, true);
  drafts.scheduleSave(d, true);
  expect(calls).toHaveLength(0);
  await Bun.sleep(drafts.SAVE_MS + 100);
  expect(calls.map((c) => c.key)).toEqual(["PUT /api/drafts/w1"]);
  expect(calls[0].body).toMatchObject({ accountId: "a", to: "bo@x.io", subject: "Plans", text: "Half a thought", draft: { id: "w1", mode: "new" } });
  // the open draft is remembered, for a reload
  expect(stored.get("tern-open-draft")).toBe("w1");
});

test("an untouched draft isn't saved", async () => {
  s().openCompose({ id: "w2", accountId: "a" });
  drafts.scheduleSave(liveDraft()!, false);
  await Bun.sleep(drafts.SAVE_MS + 100);
  expect(calls).toHaveLength(0);
});

test("Esc saves it to Drafts at once and says so, with an Open that brings it back", async () => {
  write({ id: "w3" });
  s().putAwayCompose();
  await Bun.sleep(5);
  // to Gmail at once too, not when its turn comes
  expect(calls.map((c) => c.key)).toEqual(["PUT /api/drafts/w3?now=1"]);
  expect(toasts()).toContain("Saved to Drafts");
  expect(stored.has("tern-open-draft")).toBe(false);
  action("Saved to Drafts").onClick({ preventDefault() {} });
  expect(s().compose).toMatchObject({ id: "w3", text: "Half a thought" });
});

test("the bin deletes a saved draft, in Gmail too, and Undo brings it back as a new draft", async () => {
  const d = write({ id: "w4" });
  await drafts.saveNow(d);
  s().discardCompose();
  await Bun.sleep(5);
  expect(calls.map((c) => c.key)).toEqual(["PUT /api/drafts/w4", "DELETE /api/drafts/w4"]);
  // a save due for it is dropped
  await drafts.saveNow(d);
  server();
  action("Draft discarded").onClick({ preventDefault() {} });
  await Bun.sleep(5);
  const back = s().compose!;
  expect(back.id).not.toBe("w4");
  expect(back.text).toBe("Half a thought");
  expect(calls.map((c) => c.key)).toEqual([`PUT /api/drafts/${back.id}`]);
});

test("a draft sent or deleted elsewhere (409) says so, and Esc keeps what it holds as a new draft", async () => {
  server({ "PUT /api/drafts/w5": 409 });
  const d = write({ id: "w5" });
  expect(await drafts.saveNow(d)).toBe(false);
  expect(toasts().some((t) => /Couldn't save/.test(t))).toBe(false);
  server();
  s().putAwayCompose();
  await Bun.sleep(5);
  expect(calls).toHaveLength(1);
  expect(calls[0].key).not.toBe("PUT /api/drafts/w5?now=1");
  expect(calls[0].body).toMatchObject({ text: "Half a thought" });
  expect(toasts()).toContain("Saved to Drafts");
});

test("one being sent isn't saved, and Undo makes it a draft again", async () => {
  const e = write({ id: "w6" });
  drafts.sending(e);
  drafts.scheduleSave(e, true);
  expect(await drafts.saveNow(e)).toBe(false);
  expect(calls).toHaveLength(0);
  drafts.keep(e);
  await Bun.sleep(5);
  expect(calls.map((c) => c.key)).toEqual(["PUT /api/drafts/w6"]);
});

test("a page reloaded with a draft open opens it again, saying whether Gmail has it", async () => {
  stored.set("tern-open-draft", "w7");
  server({ "GET /api/drafts/w7": { draft: { id: "w7", mode: "new", to: "bo@x.io", cc: "", subject: "Back", text: "still here" }, error: "Backend Error" } });
  await drafts.restoreOpenDraft();
  expect(s().compose).toMatchObject({ id: "w7", subject: "Back" });
  // the status the composer shows: saved in Tern, not yet in Gmail; a `draft` event clears it
  drafts.draftEvent({ id: "w7", saved: true });
  // and once only
  s().closeCompose();
  await drafts.restoreOpenDraft();
  expect(s().compose).toBeNull();
});

test("Drafts opens one of Tern's drafts as it was, and deletes one in Gmail", async () => {
  // one from Gmail is shown cut down, which needs a document: test/composer.dom.tsx opens those
  server({ "POST /api/drafts/open": { draft: { id: "g1", mode: "new", to: "", cc: "", subject: "From Gmail", text: "hi", html: "<div>hi</div>", base: "x" } } });
  await drafts.openFromDrafts("a", { threadId: "t1" });
  expect(calls[0]).toMatchObject({ key: "POST /api/drafts/open", body: { accountId: "a", threadId: "t1" } });
  expect(s().compose).toMatchObject({ id: "g1", html: "<div>hi</div>" });
  s().closeCompose();
  server();
  // true when it went: the reader then leaves a conversation that was only this draft
  expect(await drafts.discardFromDrafts("a", { messageId: "m9" })).toBe(true);
  expect(calls[0]).toMatchObject({ key: "POST /api/drafts/discard", body: { accountId: "a", messageId: "m9" } });
  expect(toasts()).toContain("Draft deleted");
  server({ "POST /api/drafts/discard": 400 });
  expect(await drafts.discardFromDrafts("a", { messageId: "m9" })).toBe(false);
  expect(toasts()).toContain("Couldn't delete the draft: Nope");
});

test("deleting from the reader the draft open in the composer closes it there, with an Undo", async () => {
  write({ id: "w8" });
  server({ "POST /api/drafts/discard": { ok: true, id: "w8" } });
  expect(await drafts.discardFromDrafts("a", { messageId: "m8" })).toBe(true);
  expect(s().compose).toBeNull();
  expect(calls.map((c) => c.key)).toEqual(["POST /api/drafts/discard"]);
  server();
  action("Draft deleted").onClick({ preventDefault() {} });
  await Bun.sleep(5);
  expect(s().compose).toMatchObject({ text: "Half a thought" });
  expect(s().compose!.id).not.toBe("w8");
  expect(calls.map((c) => c.key)).toEqual([`PUT /api/drafts/${s().compose!.id}`]);
});

test("a draft opened from Drafts saves only once it's edited: not as it opens, nor on Esc, nor for an edit undone", async () => {
  server({ "POST /api/drafts/open": { draft: { id: "g2", accountId: "a", mode: "new", to: "bo@x.io", cc: "", subject: "Kept", text: "as it was", base: "x" } } });
  await drafts.openFromDrafts("a", { messageId: "m2" });
  // the composer sets it up: its base (from when it was written) says it's edited, but Tern has it as it is
  drafts.draftOpened(liveDraft()!);
  drafts.scheduleSave(liveDraft()!, true);
  await Bun.sleep(drafts.SAVE_MS + 100);
  expect(drafts.unsavedEdits()).toBe(false);
  s().putAwayCompose();
  await Bun.sleep(5);
  expect(calls.map((c) => c.key)).toEqual(["POST /api/drafts/open"]);

  // opened again and typed in, then the typing undone before it saved: nothing to save
  await drafts.openFromDrafts("a", { messageId: "m2" });
  drafts.draftOpened(liveDraft()!);
  editCompose({ ...liveDraft()!, text: "as it was, and more" });
  drafts.scheduleSave(liveDraft()!, true);
  // the tab closing now would lose it: the browser asks first
  expect(drafts.unsavedEdits()).toBe(true);
  editCompose({ ...liveDraft()!, text: "as it was" });
  drafts.scheduleSave(liveDraft()!, true);
  expect(drafts.unsavedEdits()).toBe(false);
  await Bun.sleep(drafts.SAVE_MS + 100);
  expect(calls.filter((c) => c.key.startsWith("PUT"))).toEqual([]);

  // a real edit saves once, and Esc after it has nothing more to save, but still says where it is
  editCompose({ ...liveDraft()!, subject: "Kept, and changed" });
  drafts.scheduleSave(liveDraft()!, true);
  await Bun.sleep(drafts.SAVE_MS + 100);
  expect(calls.filter((c) => c.key.startsWith("PUT")).map((c) => c.body?.subject)).toEqual(["Kept, and changed"]);
  s().putAwayCompose();
  await Bun.sleep(5);
  expect(calls.filter((c) => c.key.startsWith("PUT"))).toHaveLength(1);
  expect(savedToast("g2")).toBeDefined();
});

test("Esc a moment after the last autosave still says Saved to Drafts and sends it to Gmail at once", async () => {
  server();
  s().openCompose({ id: "e1", accountId: "a", to: "bo@x.io", subject: "Contract" });
  editCompose({ ...liveDraft()!, base: "" });
  // a draft with a file, written and then left for a moment: the autosave runs
  editCompose({ ...liveDraft()!, text: "Signed copy attached", files: [{ key: "f1", kind: "upload", upload: "u1", filename: "c.pdf", size: 10, mimeType: "application/pdf" }] as never });
  drafts.scheduleSave(liveDraft()!, true);
  await Bun.sleep(drafts.SAVE_MS + 100);
  expect(calls.map((c) => c.key)).toEqual(["PUT /api/drafts/e1"]);
  expect(savedToast("e1")).toBeUndefined();
  // then Esc, with nothing typed since
  s().putAwayCompose();
  await Bun.sleep(20);
  // the server holds a file-carrying draft back from Gmail for up to a minute unless ?now=1 comes
  expect(savedToast("e1")).toBeDefined();
  expect(calls.map((c) => c.key)).toEqual(["PUT /api/drafts/e1", "PUT /api/drafts/e1?now=1"]);
});

test("a save finishing over a newer composer does not offer a stale Open action", async () => {
  write({ id: "earlier" });
  s().putAwayCompose();
  s().openCompose({ id: "later", accountId: "a" });
  drafts.draftOpened(liveDraft()!);
  await Bun.sleep(5);
  expect(calls.map((c) => c.key)).toEqual(["PUT /api/drafts/earlier?now=1"]);
  expect(savedToast("earlier")).toBeUndefined();
  expect(liveDraft()?.id).toBe("later");
});
