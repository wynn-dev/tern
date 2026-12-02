import { randomId } from "./crypto";
import { deleteUploads, getAccount, getMessage, getThread, getUpload, setMessageLabels, threadMessages, upsertMessages, type Account, type Attachment, type Message } from "./db";
import { events } from "./events";
import { gmail } from "./gmail";
import { recordAction } from "./stats";
import { bodyHtml, buildMime, composedText, forwardFor, fromGmail, invalidAddresses, parseAddressList, quoteFor, textToHtml, type Outgoing, type OutgoingFile } from "./mime";

export const ACTIONS = ["archive", "inbox", "star", "unstar", "read", "unread", "trash", "untrash", "spam", "notspam"] as const;
export type Action = (typeof ACTIONS)[number];

const labelChange: Record<Action, [add: string[], remove: string[]]> = {
  archive: [[], ["INBOX"]],
  inbox: [["INBOX"], []],
  star: [["STARRED"], []],
  unstar: [[], ["STARRED"]],
  read: [[], ["UNREAD"]],
  unread: [["UNREAD"], []],
  trash: [["TRASH"], ["INBOX"]],
  untrash: [["INBOX"], ["TRASH"]],
  spam: [["SPAM"], ["INBOX"]],
  notspam: [["INBOX"], ["SPAM"]],
};

/**
 * Apply locally first so the UI never waits on Google, then on Gmail;
 * if Gmail refuses, put the labels back. Once it's done, it counts toward the day's triage stats;
 * `undo` says it takes back the action before it, so that one stops counting.
 */
export async function applyAction(accountId: string, threadId: string, action: Action, demo: boolean, undo = false) {
  const before = threadMessages(accountId, threadId);
  const wasInInbox = before.some((m) => m.labels.includes("INBOX")) && !before.some((m) => m.labels.includes("TRASH") || m.labels.includes("SPAM"));
  const wasUnread = before.some((m) => m.labels.includes("UNREAD"));
  // "Move to inbox" on a trashed or spam thread takes it out of there, or it stays stuck in Trash
  if (action === "inbox" && before.some((m) => m.labels.includes("TRASH"))) action = "untrash";
  else if (action === "inbox" && before.some((m) => m.labels.includes("SPAM"))) action = "notspam";
  const [add, remove] = labelChange[action];
  // Gmail stars messages, not threads: star the latest one, unstar every one (a thread is starred while any message is)
  const touched = action === "star" ? before.slice(-1) : before;
  for (const m of touched) {
    const next = new Set(m.labels);
    add.forEach((l) => next.add(l));
    remove.forEach((l) => next.delete(l));
    setMessageLabels(accountId, m.id, [...next]);
  }
  events.emit({ type: "threads", keys: [[accountId, threadId]] });
  if (demo) return recordAction(accountId, threadId, action, { wasInInbox, wasUnread, undo });
  try {
    if (action === "trash") await gmail.trashThread(accountId, threadId);
    else if (action === "untrash") await gmail.untrashThread(accountId, threadId);
    else if (action === "star") {
      const last = before.at(-1);
      if (last) await gmail.modifyMessage(accountId, last.id, add, remove);
    } else await gmail.modifyThread(accountId, threadId, add, remove);
  } catch (e) {
    for (const m of before) setMessageLabels(accountId, m.id, m.labels);
    events.emit({ type: "threads", keys: [[accountId, threadId]] });
    throw e;
  }
  recordAction(accountId, threadId, action, { wasInInbox, wasUnread, undo });
}

/** A send the server refuses as asked, answered with a 400 and its message. */
export class SendError extends Error {}

/** A file to send: one uploaded for this message, or one on a message in the account (a forward keeps its files). */
export type AttachmentRef = { upload: string } | { message: string; id: string };

export type SendInput = {
  accountId: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  /** The body as plain text; `html` wins when both are there, and the text part is made from it. */
  text?: string;
  html?: string;
  threadId?: string;
  /** A reply: the message quoted under the body. */
  quote?: string;
  /** A forward: the message that goes under the body. */
  forward?: string;
  attachments?: AttachmentRef[];
  /** Hold it this long before it goes, so it can still be taken back; 0 or none sends it now. */
  delayMs?: number;
};

/** Gmail's limit on what can be attached to one message. */
export const MAX_ATTACHMENTS = 25 * 1024 * 1024;
/** The longest a send can be held for Undo. */
export const MAX_DELAY_MS = 30_000;

type Ready = { acc: Account; out: Omit<Outgoing, "attachments">; threadId?: string; files: (AttachmentRef & { meta: Attachment })[] };

const notAddresses = (bad: string[]) => `${bad.map((b) => `“${b}”`).join(", ")} ${bad.length > 1 ? "aren't email addresses" : "isn't an email address"}`;

const mb = (n: number) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;

/** Everything about a send that can be refused, checked before it's queued, so a held send can't fail on a typo. */
function prepare(input: SendInput): Ready {
  const acc = getAccount(input.accountId);
  if (!acc) throw new Error("No such account");
  for (const field of ["to", "cc", "bcc"] as const) {
    if (input[field] !== undefined && typeof input[field] !== "string") throw new SendError(`${field} must be a list of addresses`);
    const bad = invalidAddresses(input[field]);
    if (bad.length) throw new SendError(notAddresses(bad));
  }
  let inReplyTo: string | undefined, references: string | undefined, messages: Message[] = [];
  if (input.threadId) {
    const t = getThread(input.accountId, input.threadId);
    if (!t) throw new SendError(`This conversation isn't in ${acc.email}, so the reply can't be sent from it`);
    messages = t.messages;
    const last = t.messages.findLast((m) => !m.labels.includes("DRAFT"));
    inReplyTo = last?.message_id || undefined;
    references = last?.references || undefined;
  }
  // the message a reply quotes or a forward carries is one in this account
  const find = (id: string) => messages.find((m) => m.id === id) ?? getMessage(acc.id, id) ?? undefined;
  const quoted = input.quote ? find(input.quote) : undefined;
  const forwarded = input.forward ? find(input.forward) : undefined;
  if (input.quote && !quoted) throw new SendError("The message this replies to isn't in Tern any more");
  if (input.forward && !forwarded) throw new SendError("The message to forward isn't in Tern any more");
  // answering a message that isn't the thread's last: it's that one the reply goes under
  if (quoted?.message_id) [inReplyTo, references] = [quoted.message_id, quoted.references || undefined];

  const files = (Array.isArray(input.attachments) ? input.attachments : []).map((ref) => {
    if (ref && "upload" in ref && typeof ref.upload === "string") {
      const u = getUpload(ref.upload);
      if (!u) throw new SendError("An attachment didn't finish uploading. Attach it again.");
      return { ...ref, meta: { id: u.id, filename: u.filename, mimeType: u.mimeType, size: u.size } };
    }
    if (ref && "message" in ref && typeof ref.message === "string" && typeof ref.id === "string") {
      const meta = find(ref.message)?.attachments.find((a) => a.id === ref.id);
      if (!meta) throw new SendError("An attachment from the original message isn't in Tern any more");
      return { message: ref.message, id: ref.id, meta };
    }
    throw new SendError("Unknown attachment");
  });
  const total = files.reduce((n, f) => n + f.meta.size, 0);
  if (total > MAX_ATTACHMENTS) throw new SendError(`Attachments come to ${mb(total)}; Gmail takes up to 25 MB`);

  const added = quoted ? quoteFor(quoted) : forwarded ? forwardFor(forwarded) : { text: "", html: "" };
  const html = typeof input.html === "string" && input.html.trim() ? input.html : undefined;
  const text = html ? composedText(html) : (input.text ?? "");
  const out: Ready["out"] = {
    from: { name: acc.name, email: acc.email },
    to: parseAddressList(input.to),
    cc: parseAddressList(input.cc),
    bcc: parseAddressList(input.bcc),
    subject: typeof input.subject === "string" ? input.subject : "",
    text: text + added.text,
    html: (html ? bodyHtml(html) : textToHtml(text)) + added.html,
    inReplyTo,
    references,
  };
  if (!out.to.length && !out.cc?.length && !out.bcc?.length) throw new SendError("Add at least one recipient");
  return { acc, out, threadId: input.threadId, files };
}

/** Load the files and hand the message to Gmail; in the demo, file it in Sent here. */
async function deliver({ acc, out, threadId, files }: Ready, demo: boolean) {
  if (demo) {
    const id = `demo-sent-${Date.now()}-${randomId(4)}`;
    const keys = upsertMessages([{
      id, account_id: acc.id, thread_id: threadId ?? id, internal_date: Date.now(), from_name: acc.name, from_email: acc.email,
      to: out.to, cc: out.cc ?? [], subject: out.subject, snippet: out.text.slice(0, 140).replace(/\s+/g, " "), text: out.text, html: out.html ?? "",
      labels: ["SENT"], message_id: `<${id}@tern.local>`, references: "", attachments: files.map((f) => ({ ...f.meta, id: `demo-${f.meta.id}` })),
    }]);
    if (keys) events.emit({ type: "threads", keys });
    deleteUploads(files.flatMap((f) => ("upload" in f ? [f.upload] : [])));
    return { id, threadId: threadId ?? id };
  }
  const loaded: OutgoingFile[] = await Promise.all(
    files.map(async (f) => {
      const { filename, mimeType } = f.meta;
      if ("upload" in f) return { filename, mimeType, data: getUpload(f.upload)!.data };
      const { data } = await gmail.attachment(acc.id, f.message, f.id);
      return { filename, mimeType, data: Buffer.from(data, "base64url") };
    }),
  );
  const sent = await gmail.sendMime(acc.id, buildMime({ ...out, attachments: loaded }), threadId);
  deleteUploads(files.flatMap((f) => ("upload" in f ? [f.upload] : [])));
  // it's sent: failing to fetch it back only means it shows up at the next sync
  try {
    const keys = upsertMessages([fromGmail(acc.id, await gmail.get(acc.id, sent.id))]);
    if (keys) events.emit({ type: "threads", keys });
  } catch {}
  return sent;
}

/** Sends held for Undo, by id; a send leaves here as it goes to Gmail, and can't be taken back after that. */
const outbox = new Map<string, { timer: ReturnType<typeof setTimeout>; accountId: string }>();

/**
 * Send a message, now or after `delayMs`. Everything that can be refused is checked first, so a held send that goes
 * out later only fails on Gmail's side; how it went is told on the event stream as `send` with the id returned here.
 */
export async function send(input: SendInput, demo: boolean): Promise<{ id: string; threadId?: string; sendAt?: number }> {
  const ready = prepare(input);
  const delay = Math.min(Math.max(0, Number(input.delayMs) || 0), MAX_DELAY_MS);
  if (!delay) {
    const sent = await deliver(ready, demo);
    events.emit({ type: "send", id: sent.id, status: "sent", accountId: ready.acc.id, threadId: sent.threadId });
    return sent;
  }
  const id = randomId(12);
  const timer = setTimeout(() => {
    outbox.delete(id);
    deliver(ready, demo).then(
      (sent) => events.emit({ type: "send", id, status: "sent", accountId: ready.acc.id, threadId: sent.threadId }),
      (e: Error) => events.emit({ type: "send", id, status: "failed", accountId: ready.acc.id, error: e.message }),
    );
  }, delay);
  outbox.set(id, { timer, accountId: ready.acc.id });
  return { id, sendAt: Date.now() + delay };
}

/** Take back a held send. False when it has already gone to Gmail (or never was). */
export function cancelSend(id: string) {
  const held = outbox.get(id);
  if (!held) return false;
  clearTimeout(held.timer);
  outbox.delete(id);
  return true;
}
