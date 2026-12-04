import { router } from "expo-router";
import { ApiError } from "./api";
import { api, noAnswer, useToast } from "./client";
import { whenAnswering } from "./connection";
import { readLocal, writeLocal } from "./local";
import { useSession } from "./session";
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
 * Drafts written while Tern couldn't be reached: kept on the phone as last written (and across a relaunch) till Tern
 * answers and takes them, so nothing written offline is lost with the app.
 */
type Waiting = { server: string; draft: ComposeDraft };
const WAITING = "waiting-drafts.json";
const waitingNow = () => readLocal<Waiting[]>(WAITING) ?? [];
function keepWaiting(list: Waiting[]) {
  writeLocal(WAITING, list.length ? list : null);
}
const stopWaiting = (id: string) => {
  const all = waitingNow();
  if (all.some((w) => w.draft.id === id)) keepWaiting(all.filter((w) => w.draft.id !== id));
};
/** Is this draft only on the phone so far, waiting for Tern to take it? */
export const isWaiting = (id: string) => waitingNow().some((w) => w.draft.id === id);

/**
 * Save it (`now`: on to Gmail at once, as it's put away). True once Tern has it, or, while Tern doesn't answer, once
 * it's kept on the phone to save when Tern does (`isWaiting`); false when it was sent or deleted elsewhere (so it
 * isn't a draft any more), or is being sent from here. Throws when Tern refused it.
 */
export function saveDraft(d: ComposeDraft, now = false): Promise<boolean> {
  if (away.has(d.id) || !d.from) return Promise.resolve(false);
  return after(d.id, () => store(d, now));
}

/** One save, in the draft's turn (`after`). */
async function store(d: ComposeDraft, now: boolean): Promise<boolean> {
  if (away.has(d.id)) return false;
  try {
    await api.saveDraft(d.id, sendInput(d), toSaved(d), now);
    kept.add(d.id);
    stopWaiting(d.id);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      kept.delete(d.id);
      stopWaiting(d.id);
      return false;
    }
    if (!noAnswer(e)) throw e;
    const server = useSession.getState().pairing?.server;
    if (!server) throw e;
    keepWaiting([...waitingNow().filter((w) => w.draft.id !== d.id), { server, draft: d }]);
    saveWaitingOnceBack();
    return true;
  }
}

let saving = false;
/** Once Tern answers, the drafts kept on the phone for it are saved to it (on to Gmail too), the newest as written. */
function saveWaitingOnceBack() {
  if (saving) return;
  saving = true;
  // a moment at least, so a link that drops every other request isn't asked in a loop; one that fails again waits anew
  void Promise.all([whenAnswering(), new Promise((r) => setTimeout(r, 1_000))]).then(() => {
    saving = false;
    return saveWaiting();
  });
}
// a draft kept on the phone when the app last closed goes to Tern once it answers
useSession.subscribe((s, prev) => {
  if (s.loaded && !prev.loaded && waitingNow().length) saveWaitingOnceBack();
});
/** Saves the drafts kept on the phone for this Tern; one still not answered stays for the next time it is. */
export async function saveWaiting() {
  const server = useSession.getState().pairing?.server;
  for (const { draft } of waitingNow().filter((w) => w.server === server)) {
    // in its own turn, the kept copy as it is by then: one the composer saved meanwhile isn't kept any more, and its
    // older text mustn't land over the newer; one that fails again is kept again, and waits for the next answer
    await after(draft.id, async () => {
      const w = waitingNow().find((x) => x.draft.id === draft.id && x.server === server);
      return w?.draft.from ? store(w.draft, true) : false;
    }).catch(() => {});
  }
}

/** It's being sent: a save still due isn't made, and the send carries what the phone kept of it. */
export const sending = (id: string) => {
  away.add(id);
  stopWaiting(id);
};
/** Back in the composer to stay (an Undo, a send refused): it saves again. */
export const returned = (id: string) => void away.delete(id);
export const isAway = (id: string) => away.has(id);

/** Delete Draft: out of Drafts, in Gmail too, with an Undo that brings it back (as a new draft: Gmail's is gone). */
export function discardDraft(d: ComposeDraft) {
  stopWaiting(d.id);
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
