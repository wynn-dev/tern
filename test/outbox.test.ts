import { afterEach, beforeEach, expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { toast as sonner } from "sonner";
import { reconcile, sendDraft, sendEvent, undoLastSend } from "../src/web/lib/outbox";
import { editCompose, liveDraft, useStore, type ComposeDraft } from "../src/web/lib/store";

globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0) as unknown as number; // sonner dismisses on a frame
const realFetch = globalThis.fetch;
// a draft another file left open would keep the composer, so Undo couldn't bring one back
beforeEach(() => useStore.getState().closeCompose());
afterEach(() => {
  globalThis.fetch = realFetch;
  useStore.getState().closeCompose();
});

/** A fake server: `routes` answers "METHOD /path"; every call is recorded. */
function server(routes: Record<string, unknown>) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push(key);
    return Response.json(routes[key] ?? { ok: true });
  }) as typeof fetch;
  return calls;
}

const draft = (id: string, p: Partial<ComposeDraft> = {}): ComposeDraft => ({ id, to: "bo@x.io", cc: "", subject: `About ${id}`, text: "hi", mode: "new", ...p });
const toasts = () => sonner.getToasts().map((t) => ("title" in t ? `${"type" in t ? t.type : ""}: ${t.title}` : ""));
const qc = () => {
  const q = new QueryClient();
  q.setQueryData(["accounts"], { accounts: [{ id: "a", email: "me@x.io" }] });
  return q;
};

test("a send held when the page reloaded gets its Undo back, and Undo brings the draft back", async () => {
  const calls = server({
    "GET /api/outbox": { sends: [{ id: "s1", accountId: "a", status: "held", error: null, threadId: null, sendAt: Date.now() + 3000, draft: draft("d1") }] },
  });
  await reconcile(qc());
  expect(toasts()).toContain("loading: Sending…");
  expect(undoLastSend()).toBe(true);
  await Bun.sleep(0);
  expect(calls).toContain("DELETE /api/send/s1");
  expect(useStore.getState().compose).toMatchObject({ id: "d1", subject: "About d1" });
  expect(undoLastSend()).toBe(false);
});

test("a send that failed while nobody was listening says so once, and opening it clears it on the server", async () => {
  const failed = { id: "s2", accountId: "a", status: "failed", error: "Tern restarted while sending this.", threadId: null, sendAt: 0, draft: draft("d2") };
  server({ "GET /api/outbox": { sends: [failed] } });
  await reconcile(qc());
  await reconcile(qc());
  expect(toasts().filter((t) => t === "error: Not sent: Tern restarted while sending this.")).toHaveLength(1);
  const t = sonner.getToasts().find((x) => "title" in x && x.title === "Not sent: Tern restarted while sending this.")!;
  const calls = server({});
  (t as { action: { onClick: (e: unknown) => void } }).action.onClick({ preventDefault() {} });
  await Bun.sleep(0);
  expect(calls).toContain("DELETE /api/outbox/s2");
  expect(useStore.getState().compose).toMatchObject({ id: "d2", problem: "Not sent: Tern restarted while sending this." });
});

test("a send goes with its draft, and its result arrives as an event or, missed, from the outbox", async () => {
  let posted: Record<string, unknown> = {};
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === "/api/send") posted = JSON.parse(String(init!.body));
    return Response.json(url === "/api/send" ? { id: `id-${posted.subject}`, sendAt: Date.now() + 5000 } : { sends: [{ id: "id-Two", accountId: "a", status: "sent", threadId: "t2", sendAt: 0, error: null, draft: null }] });
  }) as typeof fetch;
  const q = qc();
  useStore.getState().openCompose(draft("one", { subject: "One" }));
  await sendDraft(draft("one", { subject: "One" }), { accountId: "a", to: "bo@x.io", subject: "One" }, "me@x.io", q);
  expect(posted).toMatchObject({ subject: "One", delayMs: 5000, draft: { id: "one", subject: "One" } });
  expect(useStore.getState().compose).toBeNull();
  sendEvent({ id: "id-One", status: "sent", accountId: "a" });
  expect(toasts()).toContain("success: Sent");

  await sendDraft(draft("two", { subject: "Two" }), { accountId: "a", to: "bo@x.io", subject: "Two" }, "me@x.io", q);
  // the event was missed (Tern restarted): the outbox says it went, and there's nothing left to undo
  await reconcile(q);
  expect(undoLastSend()).toBe(false);
});

test("Undo, or Open on a failed send, while another draft with edits is open loses neither", async () => {
  const realConfirm = globalThis.confirm;
  globalThis.confirm = () => false;
  try {
    const calls = server({ "POST /api/send": { id: "s3", sendAt: Date.now() + 5000 } });
    const q = qc();
    useStore.getState().openCompose(draft("A"));
    await sendDraft(draft("A"), { accountId: "a", to: "bo@x.io", subject: "About A" }, "me@x.io", q);
    // B, written in, keeps the composer when asked
    useStore.getState().openCompose(draft("B", { text: "" }));
    editCompose({ ...liveDraft()!, text: "Half of B" });
    expect(undoLastSend()).toBe(true);
    await Bun.sleep(0);
    expect(calls).toContain("DELETE /api/send/s3");
    expect(useStore.getState().compose!.id).toBe("B");
    // A waits in its toast; with the composer free, Open brings it back
    const t = sonner.getToasts().find((x) => "id" in x && x.id === "send-A") as { action: { onClick: (e: unknown) => void } } | undefined;
    expect(t).toBeDefined();
    useStore.getState().closeCompose();
    let prevented = false;
    t!.action.onClick({ preventDefault: () => (prevented = true) });
    expect(prevented).toBe(false);
    expect(useStore.getState().compose).toMatchObject({ id: "A", subject: "About A" });

    // a failed send's Open keeps its toast, and the server's copy, while the composer is taken
    editCompose({ ...liveDraft()!, text: "More of A" });
    server({ "GET /api/outbox": { sends: [{ id: "s4", accountId: "a", status: "failed", error: "Quota", threadId: null, sendAt: 0, draft: draft("C") }] } });
    await reconcile(q);
    const f = sonner.getToasts().find((x) => "title" in x && x.title === "Not sent: Quota") as { action: { onClick: (e: unknown) => void } };
    const after = server({});
    f.action.onClick({ preventDefault: () => (prevented = true) });
    await Bun.sleep(0);
    expect(prevented).toBe(true);
    expect(after).not.toContain("DELETE /api/outbox/s4");
    expect(useStore.getState().compose!.id).toBe("A");
  } finally {
    globalThis.confirm = realConfirm;
  }
});
