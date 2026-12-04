import { haptic } from "./haptics";
import { Alert } from "react-native";
import { hashKey } from "@tanstack/react-query";
import { create } from "zustand";
import type { Connection } from "./api";
import { api, apiAt, beforeSignOut, noAnswer, queryClient, reopenListeners, sendListeners, useToast } from "./client";
import { useConnection, whenAnswering } from "./connection";
import { asNew, fromSaved, sendInput, toSaved, type ComposeDraft, type SavedDraft } from "./compose";
import { openAgain, returned, saveDraft, sending } from "./drafts";
import { keepOpenDraft } from "./kept";
import { readLocal, writeLocal } from "./local";
import { outcome, sentWhileAway, type OutboxSend, type Pending } from "./sends";
import { useSession } from "./session";
import type { SendEvent } from "./types";

/**
 * How long the server holds a send before it goes. The Undo pill shows for 5 s; the hold outlasts it, so an Undo
 * tapped as the pill leaves still reaches the server in time.
 */
export const HOLD_MS = 7_000;

/** `conn`: the pairing it was sent with, to ask that Tern how it went should the pairing end during the hold. */
type Held = { draft: ComposeDraft; toast: number; conn: Connection; sendAt: number };
/** Sends the server is holding or handing to Gmail, by its id, until it says how they went. */
const held = new Map<string, Held>();

/**
 * Held replies' drafts, by send id: the conversation each is going into and the draft it went from. Tern keeps the
 * reply in Drafts while it holds it, so the reader would show it as a draft being written, in red, for the seconds
 * before it shows as sent: it leaves out that draft, by its id (Reader), as Mail shows nothing until the message has
 * gone. A draft begun beside it, or one a quick reply never saved, stays.
 */
type GoingInto = { account: string; thread: string; draft: string };
export const useGoingInto = create<{ held: ReadonlyMap<string, GoingInto> }>(() => ({ held: new Map() }));
/** The drafts of replies held for this conversation, in the order they were sent. */
export const heldDraftsIn = (s: { held: ReadonlyMap<string, GoingInto> }, account: string, thread: string) =>
  [...s.held.values()].filter((g) => g.account === account && g.thread === thread).map((g) => g.draft);
const goingInto = (id: string, draft: ComposeDraft) => {
  const { accountId, threadId } = sendInput(draft);
  if (threadId) useGoingInto.setState((s) => ({ held: new Map(s.held).set(id, { account: accountId, thread: threadId, draft: draft.id }) }));
};
const goneFrom = (id: string) =>
  useGoingInto.getState().held.has(id) && useGoingInto.setState((s) => {
    const held = new Map(s.held);
    held.delete(id);
    return { held };
  });

/**
 * Tern says a reply went before Gmail has let go of its draft, so the conversation can come back with it once more:
 * it stays left out till the conversation comes back without it. After `ms`, a conversation fetched since that still
 * has it means Gmail kept it (it's in Drafts there too), so it shows again. A copy cached from before says nothing (one
 * you've left isn't refetched), even patched since by an action on it: the conversation is fetched then, open or not,
 * and the draft stays out till that lands.
 */
export const afterSent = { ms: 30_000 };
function goneOnceLeft(id: string) {
  const g = useGoingInto.getState().held.get(id);
  if (!g) return;
  const key = ["thread", g.account, g.thread];
  const hash = hashKey(key);
  const still = () => !!queryClient.getQueryData<{ messages?: { draft_id?: string }[] }>(key)?.messages?.some((m) => m.draft_id === g.draft);
  if (!still()) return void goneFrom(id);
  // a fetch of it asked for since the reply went, and answered: not an action's patch of the copy (archive, star, Undo)
  let asked = false;
  let fresh = false;
  let late = false;
  const done = () => {
    clearTimeout(cap);
    off();
    goneFrom(id);
  };
  const cap = setTimeout(() => {
    late = true;
    if (fresh) return done();
    void queryClient.refetchQueries({ queryKey: key, exact: true, type: "all" });
  }, afterSent.ms);
  const off = queryClient.getQueryCache().subscribe((e) => {
    if (e.query.queryHash !== hash) return;
    if (e.type === "updated" && e.action.type === "fetch") asked = true;
    if (e.type === "updated" && e.action.type === "success" && !e.action.manual && asked) fresh = true;
    if (!still() || (late && fresh)) done();
  });
}

/**
 * The same sends, kept on the phone: Tern sends a held one whether or not the app is still open, so if it's closed
 * (or put away, which stops the event stream) during the hold, `reconcileSends` asks Tern how each went once it's back.
 */
const FILE = "held-sends.json";
const pending = () => readLocal<Pending[]>(FILE) ?? [];
const remember = (p: Pending) => writeLocal(FILE, [...pending().filter((x) => x.id !== p.id), p]);
/** Stops keeping it, once told: false when it had already been told (by the stream, the outbox or a follow-up). */
const forget = (id: string) => {
  const all = pending();
  const left = all.filter((x) => x.id !== id);
  writeLocal(FILE, left.length ? left : null);
  return left.length < all.length;
};
const connNow = (): Connection => {
  const p = useSession.getState().pairing;
  return { server: p?.server ?? "", token: p?.token ?? null };
};

const toastShowing = (id: number) => {
  const t = useToast.getState();
  return !t.text || t.id === id;
};

const refresh = (accountId: string, threadId?: string) => {
  void queryClient.invalidateQueries({ queryKey: ["threads"] });
  return threadId ? queryClient.invalidateQueries({ queryKey: ["thread", accountId, threadId] }) : Promise.resolve();
};

/** The pill while Tern holds it: Undo takes it back into the composer. */
function hold(id: string, draft: ComposeDraft, sendAt: number) {
  useToast.getState().show("Sending…", () => void undo(id));
  held.set(id, { draft, toast: useToast.getState().id, conn: connNow(), sendAt });
  goingInto(id, draft);
}

/**
 * Messages sent while Tern couldn't be reached (or whose answer was lost as the connection dropped), as Mail's Outbox
 * keeps them: on the phone, across a relaunch, till Tern answers, then sent as any other (held for Undo). Asking again
 * is safe: Tern knows a send by its draft's id, so one that did reach it isn't sent twice. A bar over the toolbar
 * shows them (UndoPill); a tap takes the newest back into the composer.
 */
type Queued = { server: string; draft: ComposeDraft; at: number };
const QUEUED = "outbox.json";
export const useOutbox = create<{ queued: Queued[] }>(() => ({ queued: readLocal<Queued[]>(QUEUED) ?? [] }));
const queue = (queued: Queued[]) => {
  useOutbox.setState({ queued });
  writeLocal(QUEUED, queued.length ? queued : null);
};
const unqueue = (id: string) => queue(useOutbox.getState().queued.filter((q) => q.draft.id !== id));
/** Being asked of Tern right now: not to be taken back into the composer meanwhile. */
const going = new Set<string>();

/** Tern has it: held for Undo (the pill), or sent already (asked for again after it went). */
function accepted(draft: ComposeDraft, r: Awaited<ReturnType<typeof api.send>>) {
  haptic.success();
  if (!r.sendAt) {
    useToast.getState().show("Sent");
    void refresh(sendInput(draft).accountId, r.threadId);
    return;
  }
  remember({ id: r.id, server: connNow().server, subject: draft.subject, at: Date.now() });
  hold(r.id, draft, r.sendAt);
}

/**
 * Send what the composer holds. Resolves once the server has it (held for Undo, so the composer can close), or, when
 * Tern doesn't answer, once it's in the Outbox to go when Tern does. Throws when it's refused outright (a bad address,
 * a file gone), so the composer stays open with what you wrote.
 */
export async function send(draft: ComposeDraft) {
  const input = sendInput(draft);
  // the send takes it out of Drafts once it goes; till then no save may put it back
  sending(draft.id);
  let r: Awaited<ReturnType<typeof api.send>>;
  try {
    r = await api.send({ ...input, delayMs: HOLD_MS }, toSaved(draft));
  } catch (e) {
    const server = connNow().server;
    if (noAnswer(e) && server) {
      queue([...useOutbox.getState().queued.filter((q) => q.draft.id !== draft.id), { server, draft, at: Date.now() }]);
      haptic.select();
      useToast.getState().show("In the Outbox. It sends once Tern answers.", () => void takeBack(draft.id));
      sendQueuedOnceBack();
      return;
    }
    returned(draft.id);
    throw e;
  }
  accepted(draft, r);
}

/** The pill a tap on the Outbox said while its message was on its way: taken away if Tern drops before it has it. */
let onItsWay: number | null = null;

/** Back into the composer, out of the Outbox (its Undo, or a tap on its bar). False while it's being sent. */
export function takeBack(id = useOutbox.getState().queued.filter((q) => q.server === connNow().server).at(-1)?.draft.id) {
  const q = useOutbox.getState().queued.find((x) => x.draft.id === id);
  if (q && going.has(q.draft.id)) {
    // too late to change: the tap is answered, and its Undo follows as soon as Tern holds it
    useToast.getState().show("Sending…");
    onItsWay = useToast.getState().id;
    return false;
  }
  useToast.getState().hide();
  if (!q) return false;
  unqueue(q.draft.id);
  returned(q.draft.id);
  haptic.select();
  openAgain(q.draft);
  return true;
}

/** Sends what's in the Outbox for this Tern, oldest first; any still not answered waits for the next answer. */
export async function sendQueued() {
  const server = connNow().server;
  for (const { draft } of useOutbox.getState().queued) {
    // the queue as it is by now: one taken back into the composer, or sent by another round, has left it
    const q = useOutbox.getState().queued.find((x) => x.draft.id === draft.id);
    if (!q || q.server !== server || going.has(q.draft.id)) continue;
    going.add(q.draft.id);
    sending(q.draft.id);
    try {
      const r = await api.send({ ...sendInput(q.draft), delayMs: HOLD_MS }, toSaved(q.draft));
      unqueue(q.draft.id);
      accepted(q.draft, r);
    } catch (e) {
      // a tap's "Sending…" was wrong after all: it's still waiting, or the alert says why it can't go
      if (onItsWay === useToast.getState().id) useToast.getState().hide();
      if (noAnswer(e)) {
        sendQueuedOnceBack();
        return;
      }
      // refused now that Tern has it (an address, a file gone meanwhile): back to Drafts, with the way to it
      unqueue(q.draft.id);
      returned(q.draft.id);
      void saveDraft(q.draft).catch(() => {});
      haptic.error();
      const subject = q.draft.subject.trim();
      Alert.alert(subject ? `“${subject}” wasn't sent` : "Your message wasn't sent", e instanceof Error ? e.message : String(e), [
        { text: "Close", style: "cancel" },
        { text: "Open Draft", isPreferred: true, onPress: () => openAgain(q.draft) },
      ]);
    } finally {
      going.delete(q.draft.id);
    }
  }
}
let waking = false;
/** Once Tern answers (and a moment at least, so a link dropping every other request isn't asked in a loop). */
function sendQueuedOnceBack() {
  if (waking) return;
  waking = true;
  void Promise.all([whenAnswering(), new Promise((r) => setTimeout(r, 1_000))]).then(() => {
    waking = false;
    return sendQueued();
  });
}
// Tern answering again, the app opening on what the Outbox kept: what's in it goes
useConnection.subscribe((s, prev) => {
  if (s.online && !prev.online && useOutbox.getState().queued.length) void sendQueued();
});
useSession.subscribe((s, prev) => {
  if (s.loaded && !prev.loaded && useOutbox.getState().queued.length) sendQueuedOnceBack();
});

async function undo(id: string) {
  const h = held.get(id);
  useToast.getState().hide();
  if (!h) return;
  haptic.select();
  try {
    await api.cancelSend(id);
    held.delete(id);
    goneFrom(id);
    forget(id);
    // back in Drafts as it was sent, not as it was last saved
    returned(h.draft.id);
    void saveDraft(h.draft).catch(() => {});
    openAgain(h.draft);
  } catch (e) {
    useToast.getState().show(e instanceof Error && /already sent/i.test(e.message) ? "It had already gone" : `Couldn't undo: ${e instanceof Error ? e.message : e}`);
  }
}

/** Gmail refused it: say so by its subject, with the way back to the draft. Either answer and Tern stops keeping it. */
function refused(id: string, draft: ComposeDraft, error: string | null | undefined, there = api, open = openAgain) {
  // it's still in Drafts: the server only takes it out once it's sent
  returned(draft.id);
  haptic.error();
  const dealt = () => void there.dismissSend(id).catch(() => {});
  Alert.alert(draft.subject.trim() ? `“${draft.subject.trim()}” wasn't sent` : "Your message wasn't sent", error ?? "Gmail refused it.", [
    { text: "Close", style: "cancel", onPress: dealt },
    {
      text: "Open Draft",
      isPreferred: true,
      onPress: () => {
        dealt();
        open(draft);
      },
    },
  ]);
}

/** How a held send went, from the event stream (or the outbox): Sent, or Gmail's reason with the way back to the draft. */
function settled(e: Pick<SendEvent, "id" | "status" | "accountId" | "threadId" | "error">) {
  const h = held.get(e.id);
  if (!h) return;
  held.delete(e.id);
  forget(e.id);
  if (e.status === "sent") {
    // only over the pill it replaces: never over another action's Undo
    if (toastShowing(h.toast)) useToast.getState().show("Sent");
    // its draft stays out of the reader till the conversation comes back with the message sent in its place
    void refresh(e.accountId, e.threadId).finally(() => goneOnceLeft(e.id));
    return;
  }
  goneFrom(e.id);
  refused(e.id, h.draft, e.error);
}

sendListeners.add(settled);
// the stream was down (Tern restarted, the Wi-Fi dropped) with the app open: a send may have settled unheard
reopenListeners.add(() => {
  void reconcileSends();
  void sendQueued();
});

const draftOf = (d: unknown): ComposeDraft | null => (d && typeof d === "object" && typeof (d as SavedDraft).id === "string" ? fromSaved(d as SavedDraft) : null);

/**
 * The pairing ended during the hold (switched to another Tern, or signed out): the Undo pill went with that Tern's
 * stream, which would have said how it went. So that Tern is asked, with the pairing it was sent with, once the send
 * has had time to go: it went (the pill says so), or Gmail refused it (the alert, with the way back to what was
 * written, as a new message on the Tern paired now). A Tern that can't be asked tells it once paired with it again.
 */
const FOLLOW_MS = 2_000;
async function followUp(id: string, h: Held) {
  const there = apiAt(h.conn);
  for (let i = 1; i <= 5; i++) {
    await new Promise((r) => setTimeout(r, Math.max(h.sendAt - Date.now(), 0) + FOLLOW_MS * i));
    let s: OutboxSend | undefined;
    try {
      s = (await there.outbox()).find((x) => x.id === id);
    } catch {
      return;
    }
    if (s?.status === "held" || s?.status === "sending") continue;
    // told already: paired with that Tern again, whose outbox said
    if (!forget(id) || !s) return;
    if (s.status === "sent") useToast.getState().show(sentWhileAway([h.draft.subject]));
    else refused(id, h.draft, s.error, there, (d) => {
      const now = useSession.getState().pairing?.server;
      // signed out: it opens once the phone is paired again, as an open draft would have
      if (!now) keepOpenDraft(h.conn.server, d);
      else openAgain(now === h.conn.server ? d : asNew(d));
    });
    return;
  }
}
beforeSignOut.add(() => {
  for (const [id, h] of held) {
    held.delete(id);
    goneFrom(id);
    void followUp(id, h);
  }
});

let asking = false;
/** The pairing (its token) whose Tern was last asked about other Terns' sends: once per pairing, not each time the app's back. */
let looked: string | null = null;
/**
 * Catch up with Tern's outbox as the app opens or comes back: a send held when the app closed says it went (or why
 * it didn't, with its draft); one still held gets its Undo back. Nothing is said twice: each is forgotten once told.
 */
export async function reconcileSends() {
  const { server, token } = connNow();
  const mine = pending();
  if (!server || !mine.length || asking) return;
  if (looked === token && !mine.some((p) => p.server === server)) return;
  asking = true;
  try {
    const sends = await api.outbox();
    // as they are now, not as they were asked about: the stream may have told one meanwhile (which mustn't be said
    // twice, or come back as held), and a send made meanwhile isn't in the answer, so it's kept as it is
    const asked = new Set(mine.map((p) => p.id));
    const now = pending();
    const r = outcome(now.filter((p) => asked.has(p.id)), server, sends);
    const keep = [...r.keep, ...now.filter((p) => !asked.has(p.id))];
    writeLocal(FILE, keep.length ? keep : null);
    looked = token;
    const away: string[] = [];
    for (const [p, s] of r.sent) {
      if (held.has(s.id)) settled({ id: s.id, accountId: s.accountId, threadId: s.threadId ?? undefined, status: "sent" });
      else {
        away.push(p.subject);
        void refresh(s.accountId, s.threadId ?? undefined);
      }
    }
    if (away.length) useToast.getState().show(sentWhileAway(away));
    for (const [, s] of r.failed) {
      const d = held.get(s.id)?.draft ?? draftOf(s.draft);
      held.delete(s.id);
      goneFrom(s.id);
      if (d) refused(s.id, d, s.error);
    }
    // still held after the app was closed: its Undo comes back while Tern has it
    for (const [, s] of r.held) {
      const d = draftOf(s.draft);
      if (d && !held.has(s.id) && s.sendAt > Date.now()) {
        sending(d.id);
        hold(s.id, d, s.sendAt);
      }
    }
  } catch {
    // Tern can't be reached: asked again when it can
  } finally {
    asking = false;
  }
}
