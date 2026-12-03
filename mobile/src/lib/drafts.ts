import { router } from "expo-router";
import { ApiError } from "./api";
import { api, useToast } from "./client";
import { fromSaved, newDraftId, sendInput, toSaved, type ComposeDraft, type SavedDraft } from "./compose";

/**
 * Drafts, as the web keeps them (src/web/lib/drafts.ts): what the composer holds is saved a moment after each change,
 * kept in Tern at once and copied to Gmail's Drafts by the server, so a draft begun on the phone carries on on the
 * computer, and one begun there (or in Gmail) opens here. Sending takes it out of Drafts.
 */

/** How long after the last change a draft is saved. */
export const SAVE_MS = 1_500;

/** Drafts to open again, by the key /compose?restore= carries. */
const reopen = new Map<string, ComposeDraft>();
let next = 0;

/** The composer as it was: after an Undo, a send Gmail refused, a draft opened from Drafts (`replace`: in this sheet). */
export function openAgain(draft: ComposeDraft, replace = false) {
  const key = String(++next);
  reopen.set(key, draft);
  router[replace ? "replace" : "push"]({ pathname: "/compose", params: { restore: key, mode: draft.mode } });
}

/** The draft a reopened composer starts from (once: it's the composer's from then on). */
export function takeDraft(key: string | undefined): ComposeDraft | undefined {
  if (!key) return undefined;
  const d = reopen.get(key);
  reopen.delete(key);
  return d;
}

/** Drafts Tern has: saved from here, or opened from Drafts. */
const kept = new Set<string>();
/** Sent (or held for Undo): no save till it comes back, as one landing after the send would put it back in Drafts. */
const away = new Set<string>();
/** Each draft's saves and its delete, one after another, so the newest lands last. */
const queue = new Map<string, Promise<unknown>>();

function after<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const p = (queue.get(id) ?? Promise.resolve()).then(fn, fn);
  queue.set(id, p);
  void p.finally(() => queue.get(id) === p && queue.delete(id)).catch(() => {});
  return p;
}

/** Tern has it, or is about to. */
export const isKept = (id: string) => kept.has(id) || queue.has(id);

/**
 * Save it (`now`: on to Gmail at once, as it's put away). True once Tern has it; false when it was sent or deleted
 * elsewhere (so it isn't a draft any more), or is being sent from here. Throws when Tern didn't take it.
 */
export function saveDraft(d: ComposeDraft, now = false): Promise<boolean> {
  if (away.has(d.id) || !d.from) return Promise.resolve(false);
  return after(d.id, async () => {
    if (away.has(d.id)) return false;
    try {
      await api.saveDraft(d.id, sendInput(d), toSaved(d), now);
      kept.add(d.id);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        kept.delete(d.id);
        return false;
      }
      throw e;
    }
  });
}

/** It's being sent: a save still due isn't made. */
export const sending = (id: string) => void away.add(id);
/** Back in the composer to stay (an Undo, a send refused): it saves again. */
export const returned = (id: string) => void away.delete(id);
export const isAway = (id: string) => away.has(id);

/** Delete Draft: out of Drafts, in Gmail too, with an Undo that brings it back (as a new draft: Gmail's is gone). */
export function discardDraft(d: ComposeDraft) {
  if (isKept(d.id)) void after(d.id, () => api.deleteDraft(d.id).catch(() => {}));
  kept.delete(d.id);
  useToast.getState().show("Draft deleted", () => {
    useToast.getState().hide();
    const back = { ...d, id: newDraftId() };
    openAgain(back);
    void saveDraft(back).catch(() => {});
  });
}

/**
 * Open a draft from Drafts, by its message or the newest in a thread: Tern's as it was, Gmail's cut down to text.
 * `replace`: the sheet already showing (/compose?draft=) becomes it. False when it couldn't be opened, which it says.
 */
export async function openDraft(accountId: string, which: { messageId: string } | { threadId: string }, replace = false) {
  try {
    const d = fromSaved((await api.openDraft(accountId, which)) as SavedDraft);
    kept.add(d.id);
    away.delete(d.id);
    openAgain(d, replace);
    return true;
  } catch (e) {
    useToast.getState().show(`Couldn't open the draft: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
