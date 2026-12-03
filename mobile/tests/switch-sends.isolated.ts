// A send held for Undo on one Tern when the phone switches to another (src/lib/client.ts's switchPairing, or signing
// out and pairing elsewhere): the new Tern's reconcile mustn't forget it, so pairing with the first Tern again still
// says how it went. It mocks the app's client and React Native for the whole process, so it is not a *.test file.
import { beforeEach, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { toSaved, type ComposeDraft } from "../src/lib/compose";
import type { OutboxSend } from "../src/lib/sends";

const WORK = join(import.meta.dir, "..");
const A = "http://tern-a";
const B = "http://tern-b";
let server = A;
const outboxes = new Map<string, OutboxSend[]>();
const alerts: { title: string; message: string }[] = [];
const files = new Map<string, unknown>();
const toast = { id: 0, text: null as string | null, show(text: string) { toast.text = text; toast.id++; }, hide() { toast.text = null; } };

mock.module("react-native", () => ({ Alert: { alert: (title: string, message: string) => alerts.push({ title, message }) } }));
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
mock.module(`${WORK}/src/lib/session.ts`, () => ({ useSession: { getState: () => ({ pairing: { server, token: "t" } }) } }));
mock.module(`${WORK}/src/lib/drafts.ts`, () => ({ openAgain: () => {}, returned: () => {}, sending: () => {}, saveDraft: async () => true }));
mock.module(`${WORK}/src/lib/client.ts`, () => ({
  useToast: { getState: () => toast },
  queryClient: { invalidateQueries: async () => {} },
  sendListeners: new Set(),
  reopenListeners: new Set(),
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
  alerts.length = 0;
  files.clear();
  toast.hide();
});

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
