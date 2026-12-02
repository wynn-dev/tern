import type { QueryClient } from "@tanstack/react-query";
import { api, type AccountsResponse, type SendInput } from "./api";
import { useStore, type ComposeDraft } from "./store";
import { toast } from "./toast";

/** How long a send waits for Undo before it goes. */
export const UNDO_MS = 5_000;

type Held = { draft: ComposeDraft; toastId: string | number; from: string; id?: string; undo?: boolean; done?: boolean };
/** Sends you can still take back, newest last. */
const held: Held[] = [];
/** Failed sends this page has already told you about. */
const told = new Set<string>();
let client: QueryClient | undefined;

const drop = (h: Held) => {
  const i = held.indexOf(h);
  if (i >= 0) held.splice(i, 1);
};

/**
 * Bring the draft back in the composer, with why it didn't go, if it didn't, above it. False when it couldn't: the
 * draft open there has edits and was kept, so the caller holds on to this one.
 */
const restore = (h: Held, problem?: string) => {
  const { compose, closeCompose, openCompose } = useStore.getState();
  if (compose?.id === h.draft.id) closeCompose();
  openCompose({ ...h.draft, problem });
  return useStore.getState().compose?.id === h.draft.id;
};

/** Restore it, or, with the composer taken, keep it in a toast whose Open tries again. */
const bringBack = (h: Held, problem?: string) => {
  if (restore(h, problem)) return toast.dismiss(h.toastId);
  toast(problem ?? "Not sent", {
    id: h.toastId,
    description: h.draft.subject || undefined,
    duration: Infinity,
    closeButton: true,
    action: { label: "Open", onClick: (e) => !restore(h, problem) && e.preventDefault() },
  });
};

const showHeld = (h: Held) =>
  toast.loading("Sending…", {
    id: h.toastId,
    description: h.from ? `from ${h.from}` : undefined,
    duration: Infinity,
    action: { label: "Undo", onClick: (e) => (e.preventDefault(), void takeBack(h)) },
  });

async function takeBack(h: Held) {
  if (h.done) return;
  h.undo = true;
  // the server hasn't said which send it is yet: send() does this once it has
  if (!h.id) return;
  h.done = true;
  try {
    await api.unsend(h.id);
    // the draft coming back says it didn't go
    bringBack(h);
  } catch (e) {
    toast(e instanceof Error && /already sent/i.test(e.message) ? "It had already gone" : `Couldn't undo: ${(e as Error).message}`, { id: h.toastId, action: undefined });
  } finally {
    drop(h);
  }
}

/**
 * Send what the composer holds: it closes now, and the message waits UNDO_MS on the server with an Undo in the toast.
 * A send the server refuses outright (a bad address) comes back in the composer; how a held one went arrives as a
 * `send` event (sendEvent below), or from the outbox if the page missed it (reconcile).
 */
export async function sendDraft(draft: ComposeDraft, input: SendInput, from: string, qc: QueryClient) {
  client = qc;
  const h: Held = { draft, from, toastId: `send-${draft.id}` };
  held.push(h);
  showHeld(h);
  useStore.getState().closeCompose();
  try {
    const r = await api.send({ ...input, delayMs: UNDO_MS }, keepable(draft));
    h.id = r.id;
    if (!r.sendAt) settle(h, "sent", r.threadId ? { accountId: input.accountId, threadId: r.threadId } : undefined);
    else if (h.undo) await takeBack(h);
  } catch (e) {
    drop(h);
    bringBack(h, `Not sent: ${(e as Error).message}`);
  }
}

/** The draft as the server keeps it with the send: no upload progress, no old problem. */
const keepable = (d: ComposeDraft): ComposeDraft => ({
  ...d,
  problem: undefined,
  files: d.files?.map((f) => (f.kind === "upload" ? { ...f, progress: undefined } : f)),
});

function settle(h: Held, status: "sent" | "failed", at?: { accountId: string; threadId?: string }, error?: string) {
  if (h.done) return;
  h.done = true;
  drop(h);
  if (status === "sent") {
    toast.success("Sent", { id: h.toastId, description: h.from ? `from ${h.from}` : undefined, duration: 2500, action: undefined });
    void client?.invalidateQueries({ queryKey: ["threads"] });
    if (at?.threadId) void client?.invalidateQueries({ queryKey: ["thread", `${at.accountId}:${at.threadId}`] });
  } else failed(h, error);
}

/** Say a send didn't go, with the way back to its draft; opened, the server can forget it. */
function failed(h: Held, error?: string) {
  if (h.id) told.add(h.id);
  const why = `Not sent: ${error ?? "Gmail refused it"}`;
  // opened or closed, it's dealt with: the server stops keeping it
  const forget = () => h.id && void api.dismissSend(h.id).catch(() => {});
  toast.error(why, {
    id: h.toastId,
    description: h.draft.subject || undefined,
    duration: Infinity,
    closeButton: true,
    onDismiss: forget,
    action: {
      label: "Open",
      onClick: (e) => {
        // the composer kept the draft it had: this toast stays, so this one isn't lost
        if (!restore(h, why)) return e.preventDefault();
        forget();
      },
    },
  });
}

/** A `send` event from the server: a held send went out, or Gmail refused it. */
export function sendEvent(e: { id: string; status: "sent" | "failed"; accountId: string; threadId?: string; error?: string }) {
  const h = held.find((x) => x.id === e.id);
  if (h) settle(h, e.status, e, e.error);
}

const isDraft = (d: unknown): d is ComposeDraft => !!d && typeof d === "object" && typeof (d as ComposeDraft).id === "string";

/**
 * Catch up with the server's outbox, as the page opens and whenever the event stream comes back (Tern restarted):
 * sends that went or failed while nobody was listening say so, and ones still held get their Undo back after a reload.
 */
export async function reconcile(qc: QueryClient) {
  client = qc;
  let sends;
  try {
    sends = await api.outbox();
  } catch {
    return;
  }
  const email = (accountId: string) => qc.getQueryData<AccountsResponse>(["accounts"])?.accounts.find((a) => a.id === accountId)?.email ?? "";
  for (const s of sends) {
    const h = held.find((x) => x.id === s.id);
    if (h) {
      if (s.status === "sent" || s.status === "failed") settle(h, s.status, { accountId: s.accountId, threadId: s.threadId ?? undefined }, s.error ?? undefined);
      continue;
    }
    if (!isDraft(s.draft)) continue;
    const found: Held = { draft: { ...s.draft, accountId: s.accountId }, from: email(s.accountId), toastId: `send-${s.draft.id}`, id: s.id };
    if (s.status === "held") {
      held.push(found);
      showHeld(found);
    } else if (s.status === "failed" && !told.has(s.id)) failed(found, s.error ?? undefined);
  }
}

/** Undo the newest send still waiting, as `z` does; false when there's none. */
export function undoLastSend() {
  const h = held.findLast((x) => !x.done && !x.undo);
  if (!h) return false;
  void takeBack(h);
  return true;
}
