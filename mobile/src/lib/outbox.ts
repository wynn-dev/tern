import * as Haptics from "expo-haptics";
import { Alert } from "react-native";
import { api, queryClient, reopenListeners, sendListeners, useToast } from "./client";
import { fromSaved, sendInput, toSaved, type ComposeDraft, type SavedDraft } from "./compose";
import { openAgain, returned, saveDraft, sending } from "./drafts";
import { readLocal, writeLocal } from "./local";
import { outcome, sentWhileAway, type Pending } from "./sends";
import { useSession } from "./session";
import type { SendEvent } from "./types";

/**
 * How long the server holds a send before it goes. The Undo pill shows for 5 s; the hold outlasts it, so an Undo
 * tapped as the pill leaves still reaches the server in time.
 */
export const HOLD_MS = 7_000;

type Held = { draft: ComposeDraft; toast: number };
/** Sends the server is holding or handing to Gmail, by its id, until it says how they went. */
const held = new Map<string, Held>();

/**
 * The same sends, kept on the phone: Tern sends a held one whether or not the app is still open, so if it's closed
 * (or put away, which stops the event stream) during the hold, `reconcileSends` asks Tern how each went once it's back.
 */
const FILE = "held-sends.json";
const pending = () => readLocal<Pending[]>(FILE) ?? [];
const remember = (p: Pending) => writeLocal(FILE, [...pending().filter((x) => x.id !== p.id), p]);
const forget = (id: string) => {
  const left = pending().filter((x) => x.id !== id);
  writeLocal(FILE, left.length ? left : null);
};

const toastShowing = (id: number) => {
  const t = useToast.getState();
  return !t.text || t.id === id;
};

const refresh = (accountId: string, threadId?: string) => {
  void queryClient.invalidateQueries({ queryKey: ["threads"] });
  if (threadId) void queryClient.invalidateQueries({ queryKey: ["thread", accountId, threadId] });
};

/** The pill while Tern holds it: Undo takes it back into the composer. */
function hold(id: string, draft: ComposeDraft) {
  useToast.getState().show("Sending…", () => void undo(id));
  held.set(id, { draft, toast: useToast.getState().id });
}

/**
 * Send what the composer holds. Resolves once the server has it (held for Undo, so the composer can close) and throws
 * when it's refused outright (no connection, a bad address), so the composer stays open with what you wrote.
 */
export async function send(draft: ComposeDraft) {
  const input = sendInput(draft);
  // the send takes it out of Drafts once it goes; till then no save may put it back
  sending(draft.id);
  let r: Awaited<ReturnType<typeof api.send>>;
  try {
    r = await api.send({ ...input, delayMs: HOLD_MS }, toSaved(draft));
  } catch (e) {
    returned(draft.id);
    throw e;
  }
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  if (!r.sendAt) {
    useToast.getState().show("Sent");
    refresh(input.accountId, r.threadId);
    return;
  }
  remember({ id: r.id, server: useSession.getState().pairing?.server ?? "", subject: draft.subject });
  hold(r.id, draft);
}

async function undo(id: string) {
  const h = held.get(id);
  useToast.getState().hide();
  if (!h) return;
  void Haptics.selectionAsync();
  try {
    await api.cancelSend(id);
    held.delete(id);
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
function refused(id: string, draft: ComposeDraft, error: string | null | undefined) {
  // it's still in Drafts: the server only takes it out once it's sent
  returned(draft.id);
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  const dealt = () => void api.dismissSend(id).catch(() => {});
  Alert.alert(draft.subject.trim() ? `“${draft.subject.trim()}” wasn't sent` : "Your message wasn't sent", error ?? "Gmail refused it.", [
    { text: "Close", style: "cancel", onPress: dealt },
    {
      text: "Open Draft",
      isPreferred: true,
      onPress: () => {
        dealt();
        openAgain(draft);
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
    refresh(e.accountId, e.threadId);
    return;
  }
  refused(e.id, h.draft, e.error);
}

sendListeners.add(settled);
// the stream was down (Tern restarted, the Wi-Fi dropped) with the app open: a send may have settled unheard
reopenListeners.add(() => void reconcileSends());

const draftOf = (d: unknown): ComposeDraft | null => (d && typeof d === "object" && typeof (d as SavedDraft).id === "string" ? fromSaved(d as SavedDraft) : null);

let asking = false;
/**
 * Catch up with Tern's outbox as the app opens or comes back: a send held when the app closed says it went (or why
 * it didn't, with its draft); one still held gets its Undo back. Nothing is said twice: each is forgotten once told.
 */
export async function reconcileSends() {
  const server = useSession.getState().pairing?.server;
  const mine = pending();
  if (!server || !mine.length || asking) return;
  asking = true;
  try {
    const r = outcome(mine, server, await api.outbox());
    writeLocal(FILE, r.keep.length ? r.keep : null);
    const away: string[] = [];
    for (const [p, s] of r.sent) {
      if (held.has(s.id)) settled({ id: s.id, accountId: s.accountId, threadId: s.threadId ?? undefined, status: "sent" });
      else {
        away.push(p.subject);
        refresh(s.accountId, s.threadId ?? undefined);
      }
    }
    if (away.length) useToast.getState().show(sentWhileAway(away));
    for (const [, s] of r.failed) {
      const d = held.get(s.id)?.draft ?? draftOf(s.draft);
      held.delete(s.id);
      if (d) refused(s.id, d, s.error);
    }
    // still held after the app was closed: its Undo comes back while Tern has it
    for (const [, s] of r.held) {
      const d = draftOf(s.draft);
      if (d && !held.has(s.id) && s.sendAt > Date.now()) {
        sending(d.id);
        hold(s.id, d);
      }
    }
  } catch {
    // Tern can't be reached: asked again when it can
  } finally {
    asking = false;
  }
}
