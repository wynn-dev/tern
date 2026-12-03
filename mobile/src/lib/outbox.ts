import * as Haptics from "expo-haptics";
import { Alert } from "react-native";
import { api, queryClient, sendListeners, useToast } from "./client";
import { sendInput, toSaved, type ComposeDraft } from "./compose";
import { openAgain, returned, saveDraft, sending } from "./drafts";
import type { SendEvent } from "./types";

/**
 * How long the server holds a send before it goes. The Undo pill shows for 5 s; the hold outlasts it, so an Undo
 * tapped as the pill leaves still reaches the server in time.
 */
export const HOLD_MS = 7_000;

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
    // back in Drafts as it was sent, not as it was last saved
    returned(h.draft.id);
    void saveDraft(h.draft).catch(() => {});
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
  // it's still in Drafts: the server only takes it out once it's sent
  returned(h.draft.id);
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  Alert.alert(h.draft.subject.trim() ? `“${h.draft.subject.trim()}” wasn't sent` : "Your message wasn't sent", e.error ?? "Gmail refused it.", [
    { text: "Close", style: "cancel" },
    { text: "Open Draft", isPreferred: true, onPress: () => openAgain(h.draft) },
  ]);
}

sendListeners.add(settled);
