import { loadFiles, prepare, SendError, type SendInput } from "./actions";
import { randomId } from "./crypto";
import {
  closeDraft, deleteMessage, draftFailed, draftForMessage, draftSynced, getAccount, getDraft, getMessage, getThread, pruneDrafts,
  putDraft, saveUpload, unsyncedDrafts, upsertMessages, type Address, type DraftRow,
} from "./db";
import { events } from "./events";
import { gmail, GmailError } from "./gmail";
import { buildMime, fromGmail, header } from "./mime";

/**
 * Drafts: what the composer holds is kept in SQLite as it's saved, then copied to Gmail's drafts, so a draft
 * survives a restart and Gmail being away, and shows in Gmail (and its apps) too. One sync runs per draft at a time;
 * saves that come in meanwhile are folded into one more.
 */

const running = new Map<string, { again: boolean; done: Promise<void> }>();

/**
 * Gmail takes a draft whole, files and all, each time it changes: one carrying files goes to it at most this often
 * while it's being written (Tern has each save at once). Putting it away, a restart and Tern stopping send it at once.
 */
export const pacing = { filesMs: 60_000 };
/** When each draft last went to Gmail, and the copies waiting their turn. */
const pushed = new Map<string, number>();
const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; demo: boolean }>();

/**
 * Keep the composer's draft and copy it to Gmail: at once (`now`, as it's put away), or, for one carrying files, once
 * its turn comes. False for one that's been sent or discarded.
 */
export function saveDraft(id: string, input: SendInput, draft: unknown, demo: boolean, now = false) {
  if (!getAccount(input.accountId)) throw new SendError("No such account");
  if (!putDraft({ id, accountId: input.accountId, draft: JSON.stringify({ ...(draft as object), id }), input: JSON.stringify(input) })) return false;
  // the demo's Gmail is here, so there's nothing to upload
  const files = !demo && Array.isArray(input.attachments) && input.attachments.length > 0;
  const wait = files && !now ? (pushed.get(id) ?? 0) + pacing.filesMs - Date.now() : 0;
  if (wait > 0) {
    if (!waiting.has(id)) waiting.set(id, { demo, timer: setTimeout(() => void syncNow(id), wait) });
    return true;
  }
  void syncNow(id, demo);
  return true;
}

/** Copy a draft to Gmail now, its turn or not. */
function syncNow(id: string, demo = waiting.get(id)?.demo ?? false) {
  clearTimeout(waiting.get(id)?.timer);
  waiting.delete(id);
  return syncDraft(id, demo);
}

/** Bring Gmail's copy of the draft up to date; resolves once it is (or once trying has failed). */
export function syncDraft(id: string, demo: boolean): Promise<void> {
  const busy = running.get(id);
  if (busy) {
    busy.again = true;
    return busy.done;
  }
  const run = { again: false, done: Promise.resolve() };
  running.set(id, run);
  run.done = (async () => {
    try {
      do {
        run.again = false;
        await push(id, demo);
      } while (run.again);
    } finally {
      running.delete(id);
    }
  })();
  return run.done;
}

async function push(id: string, demo: boolean) {
  const row = getDraft(id);
  if (!row || row.closed || (row.syncedAt !== null && row.syncedAt >= row.updatedAt && row.gmailAccount === row.accountId)) return;
  const at = row.updatedAt;
  pushed.set(id, Date.now());
  try {
    // From changed: the copy in the other account goes, and one is made in this one
    if (row.gmailAccount && row.gmailAccount !== row.accountId) {
      await dropCopy(row, demo);
      row.gmailAccount = row.gmailId = row.messageId = null;
    }
    const ready = prepare(JSON.parse(row.input) as SendInput, true);
    const acc = ready.acc;
    let saved: { id: string; message: { id: string; threadId: string } };
    if (demo) {
      // Gmail gives a draft a new message each time it's saved; the demo does the same, in the thread it was in
      const was = row.messageId ? getMessage(acc.id, row.messageId) : null;
      const mid = `demo-draft-${randomId(8)}`;
      const threadId = ready.threadId ?? was?.thread_id ?? mid;
      const keys = upsertMessages([{
        id: mid, account_id: acc.id, thread_id: threadId, internal_date: Date.now(), from_name: acc.name, from_email: acc.email,
        to: ready.out.to, cc: ready.out.cc ?? [], subject: ready.out.subject, snippet: ready.out.text.slice(0, 140).replace(/\s+/g, " "),
        text: ready.out.text, html: ready.out.html ?? "", labels: ["DRAFT"], message_id: "", references: "",
        attachments: ready.files.map((f) => ({ ...f.meta, id: `demo-${f.meta.id}` })),
      }]);
      if (keys) events.emit({ type: "threads", keys });
      saved = { id: row.gmailId ?? `demo-${id}`, message: { id: mid, threadId } };
    } else {
      const mime = buildMime({ ...ready.out, attachments: await loadFiles(acc.id, ready.files) });
      // a new message's draft stays in the conversation it's in, so Drafts and the reader keep it where they had it
      const was = row.gmailId && row.messageId ? getMessage(acc.id, row.messageId) : null;
      try {
        saved = await gmail.saveDraft(acc.id, mime, ready.threadId ?? was?.thread_id, row.gmailId ?? undefined);
      } catch (e) {
        // deleted in Gmail meanwhile (or sent from there): it's a new draft now
        if (!(row.gmailId && e instanceof GmailError && e.status === 404)) throw e;
        saved = await gmail.saveDraft(acc.id, mime, ready.threadId);
      }
      // it's saved: failing to fetch it back only means it shows at the next sync
      try {
        const keys = upsertMessages([fromGmail(acc.id, await gmail.get(acc.id, saved.message.id))]);
        if (keys) events.emit({ type: "threads", keys });
      } catch {}
    }
    if (row.messageId && row.messageId !== saved.message.id) forgetMessage(row.gmailAccount ?? acc.id, row.messageId);
    draftSynced(id, at, { account: acc.id, id: saved.id, messageId: saved.message.id });
    events.emit({ type: "draft", id, saved: true });
  } catch (e) {
    const error = (e as Error).message;
    draftFailed(id, error);
    events.emit({ type: "draft", id, saved: false, error });
  }
}

const forgetMessage = (accountId: string, messageId: string) => {
  const threadId = deleteMessage(accountId, messageId);
  if (threadId) events.emit({ type: "threads", keys: [[accountId, threadId]] });
};

/** Take the draft's copy out of Gmail, and its message out of Tern. */
async function dropCopy(row: DraftRow, demo: boolean) {
  if (!row.gmailAccount) return;
  if (row.gmailId && !demo) {
    try {
      await gmail.deleteDraft(row.gmailAccount, row.gmailId);
    } catch (e) {
      if (!(e instanceof GmailError && e.status === 404)) throw e;
    }
  }
  if (row.messageId) forgetMessage(row.gmailAccount, row.messageId);
}

/**
 * The draft was sent, or discarded: its copy leaves Gmail once any save still on its way has landed. It stays a day
 * as closed, so a save still to come (another tab that has it open) is refused rather than bringing it back.
 */
export async function closeDraftFor(id: string, demo: boolean) {
  if (!closeDraft(id)) return false;
  clearTimeout(waiting.get(id)?.timer);
  waiting.delete(id);
  pushed.delete(id);
  await running.get(id)?.done;
  const row = getDraft(id);
  if (row) {
    try {
      await dropCopy(row, demo);
    } catch (e) {
      // Gmail keeps a copy it should have dropped: a sent one is in Sent anyway, a discarded one stays in Drafts
      console.warn(`[drafts] couldn't remove ${id} from Gmail: ${(e as Error).message}`);
    }
  }
  return true;
}

/** The composer's draft, for a page that reloaded with it open. */
export function getSavedDraft(id: string) {
  const row = getDraft(id);
  if (!row || row.closed) return null;
  return { draft: JSON.parse(row.draft) as Record<string, unknown>, error: row.error };
}

const recipient = (a: Address) => (a.name ? `${/[,;<>"@]/.test(a.name) ? `"${a.name.replace(/"/g, "")}"` : a.name} <${a.email}>` : a.email);

/** Gmail's id for the draft whose message is `messageId`, if Gmail still has it. */
async function gmailDraftId(accountId: string, messageId: string) {
  let page: string | undefined;
  do {
    const r = await gmail.listDrafts(accountId, page);
    const found = r.drafts?.find((d) => d.message.id === messageId)?.id;
    if (found) return found;
    page = r.nextPageToken;
  } while (page);
  return undefined;
}

/** The newest draft in a thread: what opening it from Drafts resumes. */
export function draftIn(accountId: string, threadId: string) {
  const m = getThread(accountId, threadId)?.messages.findLast((x) => x.labels.includes("DRAFT"));
  if (!m) throw new SendError("There's no draft in this conversation any more");
  return m.id;
}

/**
 * Open a draft from Gmail (or one of ours, found by its message): the composer gets it as a draft of its own, kept
 * here, whose saves replace that Gmail draft. Its files come along as uploads.
 */
export async function openDraft(accountId: string, messageId: string, demo: boolean) {
  const ours = draftForMessage(accountId, messageId);
  if (ours) return { ...(JSON.parse(ours.draft) as object), id: ours.id };
  const m = getMessage(accountId, messageId);
  if (!m?.labels.includes("DRAFT")) throw new SendError("This draft isn't in Tern any more");
  let gmailId = `demo-${messageId}`;
  let bcc = "";
  const files: { key: string; kind: "upload"; upload: string; filename: string; size: number; mimeType: string }[] = [];
  if (!demo) {
    const found = await gmailDraftId(accountId, messageId);
    if (!found) throw new SendError("This draft isn't in Gmail any more");
    gmailId = found;
    bcc = header((await gmail.getDraft(accountId, found)).message.payload, "Bcc");
    for (const a of m.attachments) {
      const { data } = await gmail.attachment(accountId, messageId, a.id);
      const id = randomId(16);
      saveUpload({ id, filename: a.filename, mimeType: a.mimeType, size: a.size, data: Buffer.from(data, "base64url") });
      files.push({ key: id, kind: "upload", upload: id, filename: a.filename, size: a.size, mimeType: a.mimeType });
    }
  }
  // a draft in a conversation is a reply to it; one alone in its thread is new mail
  const answered = getThread(accountId, m.thread_id)?.messages.some((x) => !x.labels.includes("DRAFT"));
  const html = m.html || undefined;
  const draft = {
    id: crypto.randomUUID(), accountId, mode: answered ? "reply" : "new", threadId: answered ? m.thread_id : undefined,
    to: m.to.map(recipient).join(", "), cc: m.cc.map(recipient).join(", "), bcc, subject: m.subject, text: m.text, html,
    // its body as Gmail has it, kept as it is until the body's edited (the composer shows a cut-down copy)
    original: { html, text: m.text },
    files: files.length ? files : undefined,
  };
  const input: SendInput = {
    accountId, to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, text: draft.text, html: draft.html, threadId: draft.threadId,
    attachments: files.map((f) => ({ upload: f.upload })),
  };
  putDraft({ id: draft.id, accountId, draft: JSON.stringify(draft), input: JSON.stringify(input), gmail: { account: accountId, id: gmailId, messageId } });
  return draft;
}

/** Delete a draft from Drafts, by its message: here, and in Gmail. */
export async function discardMessage(accountId: string, messageId: string, demo: boolean): Promise<{ ok: boolean; id?: string }> {
  const ours = draftForMessage(accountId, messageId);
  // `id`: Tern's draft, which may be open in a composer that should let it go too
  if (ours) return { ok: await closeDraftFor(ours.id, demo), id: ours.id };
  const m = getMessage(accountId, messageId);
  if (!m?.labels.includes("DRAFT")) throw new SendError("This draft isn't in Tern any more");
  if (!demo) {
    const id = await gmailDraftId(accountId, messageId);
    if (id) await dropCopy({ gmailAccount: accountId, gmailId: id, messageId } as DraftRow, demo);
  }
  forgetMessage(accountId, messageId);
  return { ok: true };
}

/** At startup: drafts Gmail doesn't have as they are go to it now; closed ones over a day old are dropped. */
export function resumeDrafts(demo: boolean) {
  pruneDrafts();
  for (const row of unsyncedDrafts()) void syncDraft(row.id, demo);
}

/** Before Tern stops: let the drafts on their way to Gmail get there, up to `ms`. Ones that don't go at the next start. */
export async function drainDrafts(ms = 10_000) {
  for (const id of [...waiting.keys()]) void syncNow(id);
  await Promise.race([Promise.all([...running.values()].map((r) => r.done)), Bun.sleep(ms)]);
}
