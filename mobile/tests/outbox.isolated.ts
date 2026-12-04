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
const toast = { id: 0, text: null as string | null, undo: null as (() => void) | null, show(text: string, undo?: () => void) { toast.text = text; toast.undo = undo ?? null; toast.id++; }, hide() { toast.text = null; } };
const reopenListeners = new Set<() => void>();
const sendListeners = new Set<(e: { id: string; status: string; accountId: string; error?: string | null }) => void>();
// while set, the outbox answers only once it's let go: the live stream can tell meanwhile
let gate: Promise<void> | null = null;
// while set, a send reaches Tern only once it's let go: a slow link
let sendGate: Promise<void> | null = null;
let asked = 0;
let token = "t";
// the ids Tern gives the next sends; "s1" once they run out
const sendIds: string[] = [];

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
const { create } = await import("zustand");
const { QueryClient } = await import("@tanstack/react-query");
const queryClient = new QueryClient();
const session = create<{ loaded: boolean; pairing: { server: string; token: string } }>(() => ({ loaded: true, pairing: { server: SERVER, token } }));
mock.module(`${WORK}/src/lib/session.ts`, () => ({
  useSession: { getState: () => ({ ...session.getState(), pairing: { server: SERVER, token } }), setState: session.setState, subscribe: session.subscribe },
}));
// Tern out of reach (sends get no answer at all), or refusing them
let unreachable = false;
let refusal: string | null = null;
const sent: string[] = [];
const saved: string[] = [];
mock.module(`${WORK}/src/lib/drafts.ts`, () => ({ openAgain: (d: ComposeDraft) => opened.push(d), returned: () => {}, sending: () => {}, saveDraft: async (d: ComposeDraft) => (saved.push(d.id), true) }));
mock.module(`${WORK}/src/lib/client.ts`, () => ({
  useToast: { getState: () => toast },
  noAnswer: (e: unknown) => e instanceof ApiError && e.status === 0,
  queryClient,
  sendListeners,
  reopenListeners,
  beforeSignOut: new Set(),
  apiAt: () => ({ outbox: async () => [] }),
  api: {
    send: async (_m: unknown, d: { id: string }) => {
      if (sendGate) await sendGate;
      if (unreachable) throw new ApiError(0, "Can't reach Tern.");
      if (refusal) throw new ApiError(400, refusal);
      sent.push(d.id);
      return { id: sendIds.shift() ?? "s1", sendAt: Date.now() + 7000 };
    },
    outbox: async () => {
      asked++;
      if (gate) await gate;
      return outbox;
    },
    dismissSend: async (id: string) => (dismissed.push(id), { ok: true }),
    cancelSend: async () => ({ ok: true }),
  },
}));

const { ApiError } = await import("../src/lib/api");
const { useConnection } = await import("../src/lib/connection");
const { afterSent, heldDraftsIn, send, reconcileSends, takeBack, useGoingInto, useOutbox } = await import("../src/lib/outbox");

const draft = (id: string, subject = "Plans"): ComposeDraft => ({ id, mode: "new", from: "a1", to: "ada@x.dev", cc: "", bcc: "", subject, body: "Hi" });
const row = (id: string, status: OutboxSend["status"], d?: ComposeDraft, error?: string): OutboxSend => ({ id, accountId: "a1", status, sendAt: Date.now() - 1000, error: error ?? null, draft: d ? toSaved(d) : null });
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  outbox = [];
  dismissed.length = opened.length = alerts.length = 0;
  files.clear();
  toast.hide();
  gate = sendGate = null;
  asked = 0;
  unreachable = false;
  refusal = null;
  sent.length = saved.length = 0;
  sendIds.length = 0;
  queryClient.clear();
  useOutbox.setState({ queued: [] });
  useConnection.setState({ online: true });
});

/** Tern stops answering, then (`back`) answers again, as the probe hears it. */
function outOfReach() {
  unreachable = true;
  useConnection.setState({ online: false });
  return () => {
    unreachable = false;
    useConnection.setState({ online: true });
  };
}

test("sent while Tern can't be reached: it waits in the Outbox, kept on the phone, and goes once Tern answers", async () => {
  const back = outOfReach();
  // resolves: the composer closes, nothing is lost and nothing is an error
  await send(draft("o1", "Train times"));
  expect(toast.text).toBe("In the Outbox. It sends once Tern answers.");
  expect(useOutbox.getState().queued.map((q) => q.draft.id)).toEqual(["o1"]);
  expect((files.get("outbox.json") as { draft: ComposeDraft }[]).map((q) => q.draft.subject)).toEqual(["Train times"]);
  back();
  await settle();
  expect(sent).toEqual(["o1"]);
  expect(useOutbox.getState().queued).toEqual([]);
  expect(files.get("outbox.json")).toBeUndefined();
  // held for Undo as any send
  expect(toast.text).toBe("Sending…");
});

test("the Outbox's Undo (or its bar) takes the message back into the composer, unsent", async () => {
  const back = outOfReach();
  await send(draft("o2"));
  expect(takeBack()).toBe(true);
  expect(opened.map((d) => d.id)).toEqual(["o2"]);
  back();
  await settle();
  expect(sent).toEqual([]);
  expect(files.get("outbox.json")).toBeUndefined();
});

test("a tap on the Outbox bar while its message is on its way is answered: it says it's sending, and Undo follows", async () => {
  const back = outOfReach();
  await send(draft("g1", "Lunch"));
  let go!: () => void;
  sendGate = new Promise((r) => (go = r));
  back();
  await settle();
  toast.show("Archived");
  // before, the tap only took the list's toast away, and nothing else happened
  expect(takeBack()).toBe(false);
  expect(opened).toEqual([]);
  expect(toast.text).toBe("Sending…");
  // nothing to undo till Tern has it
  expect(toast.undo).toBeNull();
  sendGate = null;
  go();
  await settle();
  await settle();
  expect(sent).toEqual(["g1"]);
  // held for Undo, as any send
  expect(toast.text).toBe("Sending…");
  expect(toast.undo).not.toBeNull();
});

test("that tap's \"Sending…\" goes again if Tern drops before it has the message", async () => {
  const back = outOfReach();
  await send(draft("g2", "Lunch"));
  let go!: () => void;
  sendGate = new Promise((r) => (go = r));
  back();
  await settle();
  expect(takeBack()).toBe(false);
  expect(toast.text).toBe("Sending…");
  unreachable = true;
  go();
  await settle();
  await settle();
  expect(sent).toEqual([]);
  expect(useOutbox.getState().queued.map((q) => q.draft.id)).toEqual(["g2"]);
  expect(toast.text).toBeNull();
});

test("in the Outbox as the app closed: it goes once the app is open again and Tern answers", async () => {
  files.set("outbox.json", [{ server: SERVER, draft: draft("o3"), at: 1 }]);
  useOutbox.setState({ queued: [{ server: SERVER, draft: draft("o3"), at: 1 }] });
  session.setState({ loaded: false });
  session.setState({ loaded: true });
  await new Promise((r) => setTimeout(r, 1_100));
  expect(sent).toEqual(["o3"]);
  expect(files.get("outbox.json")).toBeUndefined();
});

test("refused once Tern answers (an address, a file gone): it says why, keeps it in Drafts, and opens it", async () => {
  const back = outOfReach();
  await send(draft("o4", "Plans"));
  refusal = "“ada@” isn't an email address";
  back();
  await settle();
  expect(alerts.map((a) => [a.title, a.message])).toEqual([["“Plans” wasn't sent", "“ada@” isn't an email address"]]);
  expect(saved).toEqual(["o4"]);
  alerts[0].buttons.find((b) => b.text === "Open Draft")!.onPress!();
  expect(opened.map((d) => d.id)).toEqual(["o4"]);
  expect(useOutbox.getState().queued).toEqual([]);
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

test("taken back from the Outbox while an older one is going: the one taken back isn't sent behind the person's back", async () => {
  const back = outOfReach();
  await send(draft("q0", "First"));
  await send(draft("q1", "Second"));
  expect(useOutbox.getState().queued.map((q) => q.draft.id)).toEqual(["q0", "q1"]);
  // Tern answers again, on a slow link: the first is on its way
  let go!: () => void;
  sendGate = new Promise((r) => (go = r));
  back();
  await settle();
  // meanwhile, a tap on the Outbox bar takes the newest back into the composer to change it
  expect(takeBack()).toBe(true);
  expect(opened.map((d) => d.id)).toEqual(["q1"]);
  expect(useOutbox.getState().queued.map((q) => q.draft.id)).toEqual(["q0"]);
  sendGate = null;
  go();
  await settle();
  await settle();
  // only the first went: the second is in the composer, being changed
  expect(sent).toEqual(["q0"]);
});

test("a reply held for Undo: its conversation leaves its draft out till it's back with the message sent", async () => {
  const reply: ComposeDraft = { ...draft("d9", "Re: Plans"), mode: "reply", thread: "t9" };
  await send(reply);
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t9")).toEqual(["d9"]);
  for (const l of sendListeners) l({ id: "s1", status: "sent", accountId: "a1", threadId: "t9" } as Parameters<typeof l>[0]);
  // gone, but the conversation hasn't come back yet with the sent message: still left out, so it doesn't flash back
  expect(useGoingInto.getState().held.size).toBe(1);
  await settle();
  expect(useGoingInto.getState().held.size).toBe(0);
});

test("a held reply taken back with Undo shows as the draft again, and a new message never hid one", async () => {
  await send({ ...draft("d10", "Re: Plans"), mode: "reply", thread: "t10" });
  expect(useGoingInto.getState().held.size).toBe(1);
  toast.undo?.();
  await settle();
  expect(useGoingInto.getState().held.size).toBe(0);
  await send(draft("d11"));
  expect(useGoingInto.getState().held.size).toBe(0);
});

test("two replies held at once on one conversation: each leaves out its own draft, and only its own", async () => {
  sendIds.push("s20", "s21");
  await send({ ...draft("d20", "Re: Plans"), mode: "reply", thread: "t20" });
  await send({ ...draft("d21", "Re: Plans"), mode: "reply", thread: "t20" });
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t20")).toEqual(["d20", "d21"]);
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t9")).toEqual([]);
  for (const l of sendListeners) l({ id: "s20", status: "sent", accountId: "a1", threadId: "t20" } as Parameters<typeof l>[0]);
  await settle();
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t20")).toEqual(["d21"]);
  toast.undo?.();
  await settle();
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t20")).toEqual([]);
});

test("sent, a reply's draft stays left out till the conversation comes back without it, not just till the first refresh", async () => {
  // real Gmail: Tern says sent before Gmail has let go of the draft, so the first refresh still has it
  const key = ["thread", "a1", "t30"];
  const msg = (id: string, draftId?: string) => ({ id, internal_date: 1, labels: draftId ? ["DRAFT"] : ["INBOX"], draft_id: draftId });
  queryClient.setQueryData(key, { messages: [msg("m1"), msg("m2", "d30")] });
  sendIds.push("s30");
  await send({ ...draft("d30", "Re: Plans"), mode: "reply", thread: "t30" });
  for (const l of sendListeners) l({ id: "s30", status: "sent", accountId: "a1", threadId: "t30" } as Parameters<typeof l>[0]);
  await settle();
  await settle();
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t30")).toEqual(["d30"]);
  // another draft's change doesn't end it; the draft gone from the conversation does
  queryClient.setQueryData(key, { messages: [msg("m1"), msg("m2", "d30"), msg("m4", "other")] });
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t30")).toEqual(["d30"]);
  queryClient.setQueryData(key, { messages: [msg("m1"), msg("m3")] });
  expect(heldDraftsIn(useGoingInto.getState(), "a1", "t30")).toEqual([]);
});

test("sent, a reply's draft Gmail never lets go of shows again after a while, once a fetch since says it's still there", async () => {
  const was = afterSent.ms;
  afterSent.ms = 20;
  try {
    // Gmail keeps the draft: every fetch of the conversation still has it
    let fetched = 0;
    await queryClient.fetchQuery({ queryKey: ["thread", "a1", "t31"], queryFn: async () => (fetched++, { messages: [{ id: "m2", labels: ["DRAFT"], draft_id: "d31" }] }) });
    sendIds.push("s31");
    await send({ ...draft("d31", "Re: Plans"), mode: "reply", thread: "t31" });
    for (const l of sendListeners) l({ id: "s31", status: "sent", accountId: "a1", threadId: "t31" } as Parameters<typeof l>[0]);
    await settle();
    expect(heldDraftsIn(useGoingInto.getState(), "a1", "t31")).toEqual(["d31"]);
    await new Promise((r) => setTimeout(r, 40));
    // the copy from before the send wasn't enough: it was fetched again, open or not, and that still had it
    expect(fetched).toBe(2);
    expect(heldDraftsIn(useGoingInto.getState(), "a1", "t31")).toEqual([]);
  } finally {
    afterSent.ms = was;
  }
});

test("a sent reply's draft left in a conversation you've left isn't shown again from the cache once Tern has let it go", async () => {
  const was = afterSent.ms;
  afterSent.ms = 20;
  try {
    const key = ["thread", "a1", "t40"];
    const msg = (id: string, draftId?: string) => ({ id, internal_date: 1, labels: draftId ? ["DRAFT"] : ["INBOX"], draft_id: draftId });
    // Tern's copy of the conversation: the reply's draft is in it till Tern lets go of it
    let tern = { messages: [msg("m1"), msg("m2", "d40")] };
    // the reader had it open (folded: the thread's screen), then went back to the list: the query has no observer now
    await queryClient.fetchQuery({ queryKey: key, queryFn: async () => tern });
    sendIds.push("s40");
    await send({ ...draft("d40", "Re: Plans"), mode: "reply", thread: "t40" });
    for (const l of sendListeners) l({ id: "s40", status: "sent", accountId: "a1", threadId: "t40" } as Parameters<typeof l>[0]);
    await settle();
    // Tern lets go of the draft a moment later, and says so (the "threads" event invalidates the conversation)
    tern = { messages: [msg("m1"), msg("m3")] };
    await queryClient.invalidateQueries({ queryKey: key });
    await new Promise((r) => setTimeout(r, 40));
    // reopening the conversation now: what the reader draws first, from the cache, while it fetches
    const cached = queryClient.getQueryData<typeof tern>(key)!.messages;
    const hidden = new Set(heldDraftsIn(useGoingInto.getState(), "a1", "t40"));
    const { withoutHeldReply } = await import("../src/lib/reader");
    const shown = withoutHeldReply(cached, hidden);
    // Tern no longer has the draft, so the reader should never draw it in red
    expect(shown.map((m) => m.id)).not.toContain("m2");
  } finally {
    afterSent.ms = was;
  }
});

test("an action on a conversation you've left, after its reply went, doesn't count as a fetch: the stale draft stays out", async () => {
  const was = afterSent.ms;
  afterSent.ms = 20;
  try {
    const key = ["thread", "a1", "t50"];
    const msg = (id: string, draftId?: string) => ({ id, internal_date: 1, labels: draftId ? ["DRAFT"] : ["INBOX"], draft_id: draftId });
    type One = { thread: { labels: string[] }; messages: ReturnType<typeof msg>[] };
    let tern: One = { thread: { labels: ["INBOX"] }, messages: [msg("m1"), msg("m2", "d50")] };
    await queryClient.fetchQuery({ queryKey: key, queryFn: async () => tern });
    sendIds.push("s50");
    await send({ ...draft("d50", "Re: Plans"), mode: "reply", thread: "t50" });
    for (const l of sendListeners) l({ id: "s50", status: "sent", accountId: "a1", threadId: "t50" } as Parameters<typeof l>[0]);
    await settle();
    tern = { thread: { labels: [] }, messages: [msg("m1"), msg("m3")] };
    await queryClient.invalidateQueries({ queryKey: key });
    await new Promise((r) => setTimeout(r, 2));
    // back on the list, swipe the conversation to archive it: patchCaches (client.ts) patches the cached copy
    const one = queryClient.getQueryData<One>(key)!;
    queryClient.setQueryData(key, { ...one, thread: { ...one.thread, labels: [] } });
    await queryClient.invalidateQueries({ queryKey: key });
    await new Promise((r) => setTimeout(r, 40));
    const cached = queryClient.getQueryData<One>(key)!.messages;
    const hidden = new Set(heldDraftsIn(useGoingInto.getState(), "a1", "t50"));
    const { withoutHeldReply } = await import("../src/lib/reader");
    expect(withoutHeldReply(cached, hidden).map((m) => m.id)).not.toContain("m2");
  } finally {
    afterSent.ms = was;
  }
});

test("a sent reply's draft stays left out past the cap while the conversation can't be fetched", async () => {
  const was = afterSent.ms;
  afterSent.ms = 20;
  try {
    let offline = false;
    await queryClient.fetchQuery({
      queryKey: ["thread", "a1", "t41"],
      queryFn: async () => {
        if (offline) throw new Error("offline");
        return { messages: [{ id: "m2", labels: ["DRAFT"], draft_id: "d41" }] };
      },
    });
    sendIds.push("s41");
    await send({ ...draft("d41", "Re: Plans"), mode: "reply", thread: "t41" });
    for (const l of sendListeners) l({ id: "s41", status: "sent", accountId: "a1", threadId: "t41" } as Parameters<typeof l>[0]);
    await settle();
    offline = true;
    await new Promise((r) => setTimeout(r, 40));
    expect(heldDraftsIn(useGoingInto.getState(), "a1", "t41")).toEqual(["d41"]);
  } finally {
    afterSent.ms = was;
  }
});
