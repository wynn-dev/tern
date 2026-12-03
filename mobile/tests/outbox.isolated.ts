// Sends held for Undo (src/lib/outbox.ts) against a fake Tern, when the app didn't hear how they went: the event
// stream was down as one settled, or the app was closed during the hold. Each still says it went, or why it didn't
// with the way back to its draft, once, when the app asks Tern's outbox. It mocks the app's client and React Native
// for the whole process, so it is not a *.test file: `bun run test` runs it in a process of its own.
import { beforeEach, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { toSaved, type ComposeDraft } from "../src/lib/compose";
import type { OutboxSend } from "../src/lib/sends";

const WORK = join(import.meta.dir, "..");
const SERVER = "http://tern";
let outbox: OutboxSend[] = [];
const dismissed: string[] = [];
const opened: ComposeDraft[] = [];
const alerts: { title: string; message: string; buttons: { text: string; onPress?: () => void }[] }[] = [];
const files = new Map<string, unknown>();
const toast = { id: 0, text: null as string | null, show(text: string) { toast.text = text; toast.id++; }, hide() { toast.text = null; } };
const reopenListeners = new Set<() => void>();
const sendListeners = new Set<(e: { id: string; status: string; accountId: string; error?: string | null }) => void>();
// while set, the outbox answers only once it's let go: the live stream can tell meanwhile
let gate: Promise<void> | null = null;
let asked = 0;
let token = "t";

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
mock.module(`${WORK}/src/lib/session.ts`, () => ({ useSession: { getState: () => ({ pairing: { server: SERVER, token } }) } }));
mock.module(`${WORK}/src/lib/drafts.ts`, () => ({ openAgain: (d: ComposeDraft) => opened.push(d), returned: () => {}, sending: () => {}, saveDraft: async () => true }));
mock.module(`${WORK}/src/lib/client.ts`, () => ({
  useToast: { getState: () => toast },
  queryClient: { invalidateQueries: async () => {} },
  sendListeners,
  reopenListeners,
  beforeSignOut: new Set(),
  apiAt: () => ({ outbox: async () => [] }),
  api: {
    send: async () => ({ id: "s1", sendAt: Date.now() + 7000 }),
    outbox: async () => {
      asked++;
      if (gate) await gate;
      return outbox;
    },
    dismissSend: async (id: string) => (dismissed.push(id), { ok: true }),
    cancelSend: async () => ({ ok: true }),
  },
}));

const { send, reconcileSends } = await import("../src/lib/outbox");

const draft = (id: string, subject = "Plans"): ComposeDraft => ({ id, mode: "new", from: "a1", to: "ada@x.dev", cc: "", bcc: "", subject, body: "Hi" });
const row = (id: string, status: OutboxSend["status"], d?: ComposeDraft, error?: string): OutboxSend => ({ id, accountId: "a1", status, sendAt: Date.now() - 1000, error: error ?? null, draft: d ? toSaved(d) : null });
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  outbox = [];
  dismissed.length = opened.length = alerts.length = 0;
  files.clear();
  toast.hide();
  gate = null;
  asked = 0;
});

/** The outbox, asked now, answers once `go` is called. */
function holdOutbox() {
  let go!: () => void;
  gate = new Promise((r) => (go = r));
  return () => {
    gate = null;
    go();
  };
}

test("Gmail refused it while the stream was down: the alert shows once the stream is back", async () => {
  await send(draft("d1"));
  expect(toast.text).toBe("Sending…");
  // no `send` event came: the stream was down as it failed. It comes back:
  outbox = [row("s1", "failed", draft("d1"), "Recipient address rejected")];
  for (const l of reopenListeners) l();
  await settle();
  expect(alerts).toHaveLength(1);
  expect(alerts[0].title).toBe("“Plans” wasn't sent");
  expect(alerts[0].message).toBe("Recipient address rejected");
  // Open Draft brings back what was sent, and Tern stops keeping the failed send
  alerts[0].buttons.find((b) => b.text === "Open Draft")!.onPress!();
  expect(opened.map((d) => d.id)).toEqual(["d1"]);
  expect(dismissed).toEqual(["s1"]);
  // said once: asking again says nothing more
  await reconcileSends();
  expect(alerts).toHaveLength(1);
});

test("the app was closed during the hold: reopened, it says which went and which didn't", async () => {
  // what the phone kept as the app closed; nothing of it is in memory any more
  files.set("held-sends.json", [
    { id: "s2", server: SERVER, subject: "Lunch" },
    { id: "s3", server: SERVER, subject: "Invoice" },
    { id: "s4", server: SERVER, subject: "Later" },
  ]);
  outbox = [row("s2", "sent"), row("s3", "failed", draft("d3", "Invoice"), "Message too large"), { ...row("s4", "sending") }];
  await reconcileSends();
  expect(toast.text).toBe("“Lunch” was sent");
  expect(alerts.map((a) => a.title)).toEqual(["“Invoice” wasn't sent"]);
  alerts[0].buttons.find((b) => b.text === "Close")!.onPress!();
  expect(dismissed).toEqual(["s3"]);
  // the one still on its way to Gmail is asked about again next time
  expect(files.get("held-sends.json")).toEqual([{ id: "s4", server: SERVER, subject: "Later", at: expect.any(Number) }]);
  outbox = [row("s4", "sent")];
  await reconcileSends();
  expect(toast.text).toBe("“Later” was sent");
  expect(files.has("held-sends.json")).toBe(false);
});

test("the live stream says it went while the outbox is being asked: Sent once, and no Sending… pill with Undo after", async () => {
  await send(draft("d5"));
  const go = holdOutbox();
  const asking = reconcileSends();
  // asked as the hold ran: the outbox's answer has it held
  outbox = [{ ...row("s1", "held", draft("d5")), sendAt: Date.now() + 5000 }];
  for (const l of sendListeners) l({ id: "s1", status: "sent", accountId: "a1" });
  expect(toast.text).toBe("Sent");
  const told = toast.id;
  go();
  await asking;
  expect(toast.text).toBe("Sent");
  expect(toast.id).toBe(told);
  // and an answer that has it sent doesn't say so again
  outbox = [row("s1", "sent")];
  await reconcileSends();
  expect(toast.id).toBe(told);
});

test("Gmail refused it, told by the stream and the outbox at once: one alert", async () => {
  await send(draft("d6"));
  const go = holdOutbox();
  const asking = reconcileSends();
  outbox = [row("s1", "failed", draft("d6"), "Recipient address rejected")];
  for (const l of sendListeners) l({ id: "s1", status: "failed", accountId: "a1", error: "Recipient address rejected" });
  go();
  await asking;
  expect(alerts).toHaveLength(1);
});

test("a send made while the outbox is being asked is still kept", async () => {
  files.set("held-sends.json", [{ id: "s7", server: SERVER, subject: "Old" }]);
  const go = holdOutbox();
  const asking = reconcileSends();
  await send(draft("d8"));
  outbox = [row("s7", "sent")];
  go();
  await asking;
  expect((files.get("held-sends.json") as { id: string }[]).map((p) => p.id)).toEqual(["s1"]);
});

test("another Tern's sends are looked for once, not each time the app's back, and dropped once that Tern would have forgotten them", async () => {
  const day = 86400_000;
  files.set("held-sends.json", [
    { id: "o1", server: "http://other", subject: "Kept", at: Date.now() - day },
    { id: "o2", server: "http://other", subject: "Gone", at: Date.now() - 31 * day },
  ]);
  // paired with this Tern
  token = "t2";
  await reconcileSends();
  expect(asked).toBe(1);
  expect((files.get("held-sends.json") as { id: string }[]).map((p) => p.id)).toEqual(["o1"]);
  await reconcileSends();
  await reconcileSends();
  expect(asked).toBe(1);
});
