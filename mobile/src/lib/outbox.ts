import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { Alert } from "react-native";
import { api, queryClient, sendListeners, useToast } from "./client";
import type { ComposeDraft } from "./compose";
import type { SendEvent, SendInput } from "./types";

/**
 * How long the server holds a send before it goes. The Undo pill shows for 5 s; the hold outlasts it, so an Undo
 * tapped as the pill leaves still reaches the server in time.
 */
export const HOLD_MS = 7_000;

/** Drafts to open again, by the key /compose?restore= carries. */
const reopen = new Map<string, ComposeDraft>();
let next = 0;

/** The composer as it was, after an Undo or a send Gmail refused. */
export function openAgain(draft: ComposeDraft) {
  const key = String(++next);
  reopen.set(key, draft);
  router.push({ pathname: "/compose", params: { restore: key, mode: draft.mode } });
}

/** The draft a reopened composer starts from (once: it's the composer's from then on). */
export function takeDraft(key: string | undefined): ComposeDraft | undefined {
  if (!key) return undefined;
  const d = reopen.get(key);
  reopen.delete(key);
  return d;
}

type Held = { draft: ComposeDraft; toast: number };
/** Sends the server is holding or handing to Gmail, by its id, until it says how they went. */
const held = new Map<string, Held>();

const toastShowing = (id: number) => {
  const t = useToast.getState();
  return !t.text || t.id === id;
};

const refresh = (accountId: string, threadId?: string) => {
  void queryClient.invalidateQueries({ queryKey: ["threads"] });
  if (threadId) void queryClient.invalidateQueries({ queryKey: ["thread", accountId, threadId] });
};

/**
 * Send what the composer holds. Resolves once the server has it (held for Undo, so the composer can close) and throws
 * when it's refused outright (no connection, a bad address), so the composer stays open with what you wrote.
 */
export async function send(input: SendInput, draft: ComposeDraft) {
  const r = await api.send({ ...input, delayMs: HOLD_MS });
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  if (!r.sendAt) {
    useToast.getState().show("Sent");
    refresh(input.accountId, r.threadId);
    return;
  }
  const t = useToast.getState();
  t.show("Sending…", () => void undo(r.id));
  held.set(r.id, { draft, toast: useToast.getState().id });
}

async function undo(id: string) {
  const h = held.get(id);
  useToast.getState().hide();
  if (!h) return;
  void Haptics.selectionAsync();
  try {
    await api.cancelSend(id);
    held.delete(id);
    openAgain(h.draft);
  } catch (e) {
    useToast.getState().show(e instanceof Error && /already sent/i.test(e.message) ? "It had already gone" : `Couldn't undo: ${e instanceof Error ? e.message : e}`);
  }
}

/** How a held send went, from the event stream: Sent, or Gmail's reason with the way back to the draft. */
function settled(e: SendEvent) {
  const h = held.get(e.id);
  if (!h) return;
  held.delete(e.id);
  if (e.status === "sent") {
    // only over the pill it replaces: never over another action's Undo
    if (toastShowing(h.toast)) useToast.getState().show("Sent");
    refresh(e.accountId, e.threadId);
    return;
  }
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  Alert.alert(h.draft.subject.trim() ? `“${h.draft.subject.trim()}” wasn't sent` : "Your message wasn't sent", e.error ?? "Gmail refused it.", [
    { text: "Close", style: "cancel" },
    { text: "Open Draft", isPreferred: true, onPress: () => openAgain(h.draft) },
  ]);
}

sendListeners.add(settled);
