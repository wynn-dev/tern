// A send held for Undo on one Tern when the phone switches to another (src/lib/client.ts's switchPairing, or signing
// out and pairing elsewhere): the new Tern's reconcile mustn't forget it, so pairing with the first Tern again still
// says how it went. It mocks the app's client and React Native for the whole process, so it is not a *.test file.
import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { join } from "node:path";
import { toSaved, type ComposeDraft } from "../src/lib/compose";
import type { OutboxSend } from "../src/lib/sends";

const WORK = join(import.meta.dir, "..");
const A = "http://tern-a";
const B = "http://tern-b";
let server = A;
let token = "t";
const outboxes = new Map<string, OutboxSend[]>();
const alerts: { title: string; message: string; buttons: { text: string; onPress?: () => void }[] }[] = [];
const opened: ComposeDraft[] = [];
const dismissed: string[] = [];
const keepers = new Set<() => void>();
const files = new Map<string, unknown>();
const toast = { id: 0, text: null as string | null, show(text: string) { toast.text = text; toast.id++; }, hide() { toast.text = null; } };

mock.module("react-native", () => ({ Alert: { alert: (title: string, message: string, buttons: (typeof alerts)[number]["buttons"]) => alerts.push({ title, message, buttons }) } }));
mock.module("expo-haptics", () => ({
  notificationAsync: async () => {},
  selectionAsync: async () => {},
  impactAsync: async () => {},
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy", Soft: "soft", Rigid: "rigid" },
}));
mock.module(`${WORK}/src/lib/local.ts`, () => ({
  readLocal: (name: string) => files.get(name) ?? null,
  writeLocal: (name: string, v: unknown) => (v === null ? files.delete(name) : files.set(name, v)),
}));
mock.module(`${WORK}/src/lib/session.ts`, () => ({ useSession: { getState: () => ({ pairing: { server, token } }), subscribe: () => () => {} } }));
mock.module(`${WORK}/src/lib/drafts.ts`, () => ({ openAgain: (d: ComposeDraft) => opened.push(d), returned: () => {}, sending: () => {}, saveDraft: async () => true }));
mock.module(`${WORK}/src/lib/client.ts`, () => ({
  useToast: { getState: () => toast },
  noAnswer: () => false,
  queryClient: { invalidateQueries: async () => {} },
  sendListeners: new Set(),
  reopenListeners: new Set(),
  beforeSignOut: keepers,
  // the Tern a pairing that ended was with, asked with that pairing
  apiAt: (conn: { server: string }) => ({
    outbox: async () => outboxes.get(conn.server) ?? [],
    dismissSend: async (id: string) => (dismissed.push(id), { ok: true }),
  }),
  api: {
    send: async () => ({ id: "s1", sendAt: Date.now() + 7000 }),
    outbox: async () => outboxes.get(server) ?? [],
    dismissSend: async () => ({ ok: true }),
    cancelSend: async () => ({ ok: true }),
  },
}));

const { send, reconcileSends } = await import("../src/lib/outbox");
const draft: ComposeDraft = { id: "d1", mode: "new", from: "a1", to: "ada@x.dev", cc: "", bcc: "", subject: "Plans", body: "Hi" };

beforeEach(() => {
  server = A;
  outboxes.clear();
  alerts.length = opened.length = dismissed.length = 0;
  files.clear();
  toast.hide();
});
afterEach(() => jest.useRealTimers());

/** As switchPairing does: what's open is kept, the pairing becomes `to`'s, and the old Tern's pill goes. */
function switchTo(to: string) {
  for (const keep of keepers) keep();
  server = to;
  toast.hide();
}
const drain = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test("a send held on Tern A when the phone switches to Tern B is still told once paired with A again", async () => {
  await send(draft);
  expect(toast.text).toBe("Sending…");
  // Switch: the pairing is now B's, and the app asks B's outbox (Live's effect on the server changing)
  server = B;
  await reconcileSends();
  // meanwhile Gmail refused it on A
  outboxes.set(A, [{ id: "s1", accountId: "a1", status: "failed", sendAt: Date.now() - 1000, error: "Recipient address rejected", draft: toSaved(draft) }]);
  // paired with A again
  server = A;
  await reconcileSends();
  expect(alerts.map((a) => a.title)).toEqual(["“Plans” wasn't sent"]);
});

test("switched to Tern B during the hold: A is asked once the send has had time to go, and the pill says it went", async () => {
  jest.useFakeTimers();
  await send(draft);
  switchTo(B);
  expect(toast.text).toBe(null);
  outboxes.set(A, [{ id: "s1", accountId: "a1", status: "sent", sendAt: Date.now(), draft: null }]);
  jest.advanceTimersByTime(9_001);
  await drain();
  expect(toast.text).toBe("“Plans” was sent");
  // told: B's outbox, or A's once paired with it again, says nothing more
  expect(files.has("held-sends.json")).toBe(false);
});

test("switched during the hold and Gmail refused it: the alert, its draft opening as a new message on B, A told it's dealt with", async () => {
  jest.useFakeTimers();
  await send({ ...draft, files: [{ key: "f1", kind: "upload", upload: "u1", filename: "plan.pdf", size: 10, mimeType: "application/pdf" }] });
  switchTo(B);
  // still on its way to Gmail at first: asked again
  outboxes.set(A, [{ id: "s1", accountId: "a1", status: "sending", sendAt: Date.now(), draft: null }]);
  jest.advanceTimersByTime(9_001);
  await drain();
  expect(alerts).toHaveLength(0);
  outboxes.set(A, [{ id: "s1", accountId: "a1", status: "failed", error: "Recipient address rejected", sendAt: Date.now(), draft: toSaved(draft) }]);
  jest.advanceTimersByTime(4_001);
  await drain();
  expect(alerts.map((a) => a.title)).toEqual(["“Plans” wasn't sent"]);
  alerts[0].buttons.find((b) => b.text === "Open Draft")!.onPress!();
  expect(dismissed).toEqual(["s1"]);
  expect(opened.map((d) => [d.mode, d.subject, d.id === draft.id, d.left])).toEqual([["new", "Plans", false, ["plan.pdf"]]]);
});

test("a held send is matched to its Tern paired again at another address", async () => {
  files.set("held-sends.json", [{ id: "s3", server: "http://tern-a.lan", subject: "Moved" }]);
  // the same Tern, paired again and reached this time at its Tailscale name
  token = "t-again";
  outboxes.set(A, [{ id: "s3", accountId: "a1", status: "failed", error: "Message too large", sendAt: Date.now() - 1000, draft: toSaved(draft) }]);
  await reconcileSends();
  expect(alerts.map((a) => a.title)).toEqual(["“Plans” wasn't sent"]);
  expect(files.has("held-sends.json")).toBe(false);
});
