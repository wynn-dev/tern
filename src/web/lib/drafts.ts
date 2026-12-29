import { useSyncExternalStore } from "react";
import { api, ApiError, type DraftRef } from "./api";
import { cleanPaste, draftInput } from "./compose";
import { isDirty, liveDraft, onLeaving, useStore, type ComposeDraft } from "./store";
import { toast } from "./toast";

/**
 * Drafts as the composer keeps them: a draft with something written in it is saved a moment after each change, kept in
 * Tern at once and copied to Gmail's Drafts by the server (src/server/drafts.ts). Esc puts it away there, the bin
 * deletes it (with Undo), and a page reloaded with a draft open opens it again.
 */

/** How long after the last change a draft is saved. */
export const SAVE_MS = 1_500;
const OPEN_KEY = "tern-open-draft";

/**
 * Saving: on its way to Tern. Saved: Tern has it, and `gmail` says why Gmail doesn't yet, if it doesn't. Failed: Tern
 * didn't take it. Gone: it was sent or deleted elsewhere (another tab), so it isn't in Drafts; putting it away keeps a copy.
 */
export type SaveState = { state: "saving" | "saved" | "failed" | "gone"; error?: string; gmail?: string };

const status = new Map<string, SaveState>();
const listeners = new Set<() => void>();
const setStatus = (id: string, p: Partial<SaveState> & Pick<SaveState, "state">) => {
  status.set(id, { gmail: status.get(id)?.gmail, ...p });
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
/** How the draft's saving is going; undefined until it's first saved. */
export function useSaveState(id: string): SaveState | undefined {
  const s = useSyncExternalStore(subscribe, () => status.get(id));
  // An earlier save can finish while the next edit is still waiting for its timer.
  return s?.state === "saved" && timers.has(id) ? { ...s, state: "saving" } : s;
}

/** Drafts Tern has: closing one keeps it there, and the bin deletes it there. */
const kept = new Set<string>();
/** What Tern has of each, as it would send it: a draft is saved again only once it holds something else. */
const savedAs = new Map<string, string>();
const print = (d: ComposeDraft) => JSON.stringify(draftInput(d, d.accountId ?? ""));
/** A pending save can overwrite the last saved value, even if Undo just brought it back. */
const unsaved = (d: ComposeDraft, edited: boolean) =>
  queue.has(d.id) || (savedAs.has(d.id) ? print(d) !== savedAs.get(d.id) : edited);
/**
 * Saved here since the composer opened it, and whether its Gmail copy may still be waiting: the server holds one with
 * files back from Gmail for up to a minute unless it's saved with `now`.
 */
const wrote = new Map<string, boolean>();
/** Discarded here: a save still due for one isn't made. */
const gone = new Set<string>();
/** Sent (or held for Undo): no save till it comes back. */
const away = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Each draft's saves, one after another, so the newest lands last. */
const queue = new Map<string, Promise<unknown>>();

/** The draft as it's kept, with a send or in Drafts: no upload progress, no old problem. */
export const keepable = (d: ComposeDraft): ComposeDraft => ({
  ...d,
  problem: undefined,
  files: d.files?.map((f) => (f.kind === "upload" ? { ...f, progress: undefined } : f)),
});

const after = (id: string, fn: () => Promise<unknown>) => {
  const next = (queue.get(id) ?? Promise.resolve()).then(fn, fn);
  queue.set(id, next);
  void next.finally(() => queue.get(id) === next && queue.delete(id));
  return next;
};

const stopTimer = (id: string) => {
  clearTimeout(timers.get(id));
  timers.delete(id);
};

/** The newest copy of draft `d`: what the composer holds, if it's still open there. */
const newest = (d: ComposeDraft) => (liveDraft()?.id === d.id ? liveDraft()! : d);

/**
 * Save it now. True once Tern has it. `keepalive` for a page that's going away; `now` for one put away, which goes
 * to Gmail without waiting its turn (one with files goes there at most once a minute while it's written).
 */
export function saveNow(d: ComposeDraft, keepalive = false, now = keepalive): Promise<boolean> {
  stopTimer(d.id);
  // a page going away can't wait its turn
  if (keepalive) return save(d, true, true);
  return after(d.id, () => save(d, false, now)) as Promise<boolean>;
}

async function save(d: ComposeDraft, keepalive: boolean, now: boolean) {
  {
    const at = newest(d);
    // no account yet (they're still loading): the next change saves it
    if (gone.has(d.id) || away.has(d.id) || !at.accountId) return false;
    setStatus(d.id, { state: "saving" });
    try {
      const was = print(at);
      await api.saveDraft(d.id, draftInput(at, at.accountId), keepable(at), keepalive, now);
      // discarded while it was on its way: the delete queued behind it takes it away again
      if (gone.has(d.id)) return false;
      kept.add(d.id);
      savedAs.set(d.id, was);
      wrote.set(d.id, !now && !!at.files?.length);
      setStatus(d.id, { state: "saved" });
      if (useStore.getState().compose?.id === d.id) remember(d.id);
      return true;
    } catch (e) {
      // sent, or discarded somewhere else: there's nothing to keep
      if (e instanceof ApiError && e.status === 409) {
        gone.add(d.id);
        kept.delete(d.id);
        savedAs.delete(d.id);
        wrote.delete(d.id);
        // still open here: the composer says so, and Esc keeps what it holds as a new draft
        if (liveDraft()?.id === d.id) setStatus(d.id, { state: "gone" });
        else status.delete(d.id);
        return false;
      }
      setStatus(d.id, { state: "failed", error: (e as Error).message });
      return false;
    }
  }
}

/**
 * The composer's draft changed: save it a moment after the last change, if it holds something Tern doesn't have.
 * `edited`: it has edits of its own since it opened (or was written for you), for one that was never saved.
 */
export function scheduleSave(d: ComposeDraft, edited: boolean) {
  if (away.has(d.id)) return;
  stopTimer(d.id);
  if (unsaved(d, edited)) timers.set(d.id, setTimeout(() => void saveNow(d), SAVE_MS));
}

/**
 * The composer has set the draft up (its body in the editor): one already in Drafts is saved again only once it's
 * edited, so opening a draft and closing it leaves it as it was, in Gmail too.
 */
export function draftOpened(d: ComposeDraft) {
  // Don't cover the new message with the old one's confirmation. Never dismiss
  // a failure or a discard's Undo, which can be the only way back to that draft.
  for (const notice of toast.getToasts()) {
    if ("title" in notice && notice.title === SAVED && String(notice.id).startsWith("draft-")) toast.dismiss(notice.id);
  }
  // not in Drafts yet: the signature the editor put in as it opened isn't an edit either, so a save it set up waits
  // for one (a draft written for you still saves)
  if (!kept.has(d.id)) return scheduleSave(d, isDirty(useStore.getState().compose));
  if (queue.has(d.id) || status.get(d.id)?.state === "failed") return;
  // what the editor did as it opened isn't an edit
  stopTimer(d.id);
  savedAs.set(d.id, print(d));
  wrote.delete(d.id);
}

/** The draft open in the composer has edits Tern doesn't have yet: closing the tab now would lose them. */
export function unsavedEdits() {
  const d = liveDraft();
  return !!d && !away.has(d.id) && (timers.has(d.id) || queue.has(d.id) || status.get(d.id)?.state === "failed");
}

export function retryOpenDraft() {
  const draft = liveDraft();
  if (draft && status.get(draft.id)?.state === "failed" && !queue.has(draft.id)) void saveNow(draft);
}

/** It's being sent: no save is due any more (a send held for Undo keeps its draft till it goes). */
export function sending(d: ComposeDraft) {
  away.add(d.id);
  stopTimer(d.id);
  forget(d.id);
}

/** A draft back in the composer to stay (an Undo, a failed send): it's in Drafts again too. */
export function keep(d: ComposeDraft) {
  away.delete(d.id);
  void saveNow(d);
}

// the draft open in the composer, for a reload to open again
const remember = (id: string) => {
  try {
    localStorage.setItem(OPEN_KEY, id);
  } catch {}
};
const forget = (id: string) => {
  try {
    if (localStorage.getItem(OPEN_KEY) === id) localStorage.removeItem(OPEN_KEY);
  } catch {}
};

const openAgain = (d: ComposeDraft) => {
  useStore.getState().openCompose(newest(d));
};

/**
 * Esc or X: what's written stays in Drafts, a toast says so, and Open brings it back. One already saved says so too,
 * and goes on to Gmail at once if its copy there was still waiting. One opened and left untouched is left as it is.
 */
export function putAway(d: ComposeDraft, edited: boolean) {
  forget(d.id);
  stopTimer(d.id);
  if (!unsaved(d, edited)) {
    if (gone.has(d.id) || !wrote.has(d.id)) return;
    if (!wrote.get(d.id)) return savedToast(d);
  }
  // sent or deleted elsewhere while it was open: what it holds is kept as a new draft
  const copy = keepable(gone.has(d.id) ? { ...d, id: crypto.randomUUID() } : d);
  void saveNow(copy, false, true).then((ok) => {
    if (ok) savedToast(copy);
    else if (!gone.has(copy.id)) toast.error(`Couldn't save the draft: ${status.get(copy.id)?.error ?? "Tern didn't answer"}`, { duration: Infinity, closeButton: true, action: { label: "Open", onClick: () => openAgain(copy) } });
  });
}

const SAVED = "Saved to Drafts";
function savedToast(d: ComposeDraft) {
  // The save can finish after a different draft has already opened.
  const current = useStore.getState().compose;
  if (current && current.id !== d.id) return;
  toast(SAVED, { id: `draft-${d.id}`, duration: 3000, action: { label: "Open", onClick: () => openAgain(d) } });
}

/** The bin: it's deleted, in Gmail too, and Undo brings it back as it was. */
export function discard(d: ComposeDraft, edited: boolean) {
  forget(d.id);
  stopTimer(d.id);
  // Tern has it, or is about to
  const was = kept.has(d.id) || queue.has(d.id);
  if (!edited && !was) return;
  gone.add(d.id);
  kept.delete(d.id);
  savedAs.delete(d.id);
  wrote.delete(d.id);
  status.delete(d.id);
  // after any save on its way, so that one doesn't bring it back
  if (was) void after(d.id, () => api.deleteDraft(d.id).catch(() => {}));
  discarded(d, "Draft discarded");
}

/** Say it's gone, with an Undo that brings it back as a new draft, since that one is gone from Gmail. */
function discarded(d: ComposeDraft, title: string, description?: string) {
  const copy = keepable(d);
  toast(title, {
    id: `draft-${d.id}`,
    description,
    duration: 5000,
    action: {
      label: "Undo",
      onClick: () => {
        const back = { ...copy, id: crypto.randomUUID() };
        useStore.getState().openCompose(back);
        void saveNow(back);
      },
    },
  });
}

/** Reply all over a reply: the draft carries on under its new id, and the old one leaves Drafts. */
export function moved(from: ComposeDraft, to: ComposeDraft) {
  stopTimer(from.id);
  forget(from.id);
  if (!kept.has(from.id) && !queue.has(from.id)) return;
  gone.add(from.id);
  kept.delete(from.id);
  savedAs.delete(from.id);
  wrote.delete(from.id);
  void after(from.id, () => api.deleteDraft(from.id).catch(() => {}));
  void saveNow(to);
}

onLeaving({ putAway, discard, moved });

/** A `draft` event: how its copy to Gmail went. */
export function draftEvent(e: { id: string; saved: boolean; error?: string }) {
  const s = status.get(e.id);
  if (s) setStatus(e.id, { ...s, gmail: e.saved ? undefined : (e.error ?? "Gmail didn't take it") });
}

let restored = false;
/** At startup: a draft that was open when the page went away (a reload, Tern restarting) opens again. */
export async function restoreOpenDraft() {
  if (restored) return;
  restored = true;
  let id: string | null = null;
  try {
    id = localStorage.getItem(OPEN_KEY);
  } catch {}
  if (!id || useStore.getState().compose) return;
  try {
    const { draft, error } = await api.getDraft(id);
    if (!draft || typeof draft !== "object" || useStore.getState().compose) return;
    kept.add(id);
    gone.delete(id);
    status.set(id, { state: "saved", gmail: error ?? undefined });
    useStore.getState().openCompose({ ...(draft as ComposeDraft), id });
  } catch (e) {
    // sent or discarded since: nothing to open
    if (e instanceof ApiError && e.status === 404) forget(id);
  }
}

/**
 * Open a draft from Drafts: one of Tern's as it was, or one written in Gmail, shown cut down to what the composer
 * writes. Gmail's own body is what's kept until the body's edited.
 */
export async function openFromDrafts(accountId: string, which: DraftRef) {
  try {
    const d = (await api.openDraft(accountId, which)) as ComposeDraft;
    // Gmail's body, untouched so far, comes with Gmail's markup; the editor's own is already cut down
    if (d.html && d.html === d.original?.html) d.html = cleanPaste(d.html);
    kept.add(d.id);
    gone.delete(d.id);
    if (!status.has(d.id)) status.set(d.id, { state: "saved" });
    useStore.getState().openCompose(d);
  } catch (e) {
    toast.error(`Couldn't open the draft: ${(e as Error).message}`);
  }
}

/** Delete a draft in Drafts, here and in Gmail. One open in the composer closes there too, with an Undo. */
export async function discardFromDrafts(accountId: string, which: DraftRef): Promise<boolean> {
  try {
    const { id } = await api.discardDraft(accountId, which);
    const open = liveDraft();
    if (id && open?.id === id) {
      // the server has deleted it already: nothing more to save or delete
      forget(id);
      stopTimer(id);
      gone.add(id);
      kept.delete(id);
      savedAs.delete(id);
      wrote.delete(id);
      status.delete(id);
      useStore.getState().closeCompose();
      discarded(open, "Draft deleted", "From Gmail too.");
      return true;
    }
    toast("Draft deleted", { description: "From Gmail too.", duration: 2500 });
    return true;
  } catch (e) {
    toast.error(`Couldn't delete the draft: ${(e as Error).message}`);
    return false;
  }
}

// a page going away (reload, close) saves what's not saved yet: the request outlives it
if (typeof addEventListener !== "undefined")
  addEventListener("pagehide", () => {
    const d = liveDraft();
    if (d && timers.has(d.id)) void saveNow(d, true);
  });
