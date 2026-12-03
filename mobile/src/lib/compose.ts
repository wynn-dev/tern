// What the composer works out without a screen: who a reply answers, the recipients as typed, suggestions, what's sent.
import { forwardSubject, replyRecipients, replySubject } from "./format";
import type { Address, Message, SendInput } from "./types";

export type Mode = "new" | "reply" | "replyAll" | "forward";
export type Contact = Address & { score: number };

export const isDraft = (m: Pick<Message, "labels">) => m.labels.includes("DRAFT");

/**
 * The message a reply or forward is about: the thread's last one that was actually sent. A draft (one autosaved on
 * the web, or made in Gmail) sits at the end of a thread too, and quoting it would send your own unsent words.
 */
export const answered = (messages: Message[]): Message | undefined => messages.findLast((m) => !isDraft(m));

/**
 * How a reply or forward opens: addressed (a forward isn't), titled, and the message it's about. `at` picks an earlier
 * message of the thread to answer (the reader's own Reply on it); without it, or once it's gone, the newest sent one.
 */
export function opening(mode: Exclude<Mode, "new">, subject: string, messages: Message[], myEmails: string[], at?: string) {
  const picked = at ? messages.find((m) => m.id === at && !isDraft(m)) : undefined;
  const sent = picked ? [picked] : messages.filter((m) => !isDraft(m));
  const r = mode === "forward" ? { to: "", cc: "" } : replyRecipients(sent, myEmails, mode === "replyAll");
  return { ...r, subject: mode === "forward" ? forwardSubject(subject) : replySubject(subject), original: sent.at(-1) };
}

// ---------- recipients ----------

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:".]+(\.[^\s@<>()[\]\\,;:".]+)+$/;

/** A typed list split on the commas and semicolons outside quotes and angle brackets, as the server splits it. */
export function splitList(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (const ch of v) {
    if (ch === '"') quote = !quote;
    else if (!quote && ch === "<") depth++;
    else if (!quote && ch === ">") depth--;
    if ((ch === "," || ch === ";") && !quote && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function parseAddress(s: string): Address {
  s = s.trim();
  const m = s.match(/^(.*?)\s*<([^>]+)>$/);
  if (m) return { name: m[1].replace(/^"|"$/g, "").replace(/\\"/g, '"').trim(), email: m[2].trim().toLowerCase() };
  return { name: "", email: s.replace(/^<|>$/g, "").toLowerCase() };
}

export const isAddress = (entry: string) => EMAIL.test(parseAddress(entry).email);

/** An address as it goes in a list: a name with a comma or quote in it is quoted, so the list still splits right. */
export function formatRecipient(a: Address) {
  if (!a.name || a.name.toLowerCase() === a.email) return a.email;
  const name = /[",;<>@()[\]\\:]/.test(a.name) ? `"${a.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : a.name;
  return `${name} <${a.email}>`;
}

/** A To, Cc or Bcc field: the addresses done (shown as names, as Mail does) and what's being typed after them. */
export type Recipients = { entries: string[]; typing: string };
export const noRecipients: Recipients = { entries: [], typing: "" };

export const recipientsOf = (list: string): Recipients => ({ entries: splitList(list), typing: "" });

/** The field as the server takes it: every address, what's still being typed included. */
export const listOf = (r: Recipients) => [...r.entries, r.typing.trim()].filter(Boolean).join(", ");

/**
 * What's typed after the addresses changed: a comma or semicolon ends an address, and so does a space after a whole
 * one (a name has spaces, an address doesn't), so a pasted list becomes its addresses at once.
 */
export function typed(r: Recipients, text: string): Recipients {
  let depth = 0;
  let quote = false;
  let cut = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quote = !quote;
    else if (!quote && ch === "<") depth++;
    else if (!quote && ch === ">") depth--;
    else if ((ch === "," || ch === ";") && !quote && depth === 0) cut = i;
  }
  const done = cut < 0 ? [] : splitList(text.slice(0, cut));
  let rest = text.slice(cut + 1).trimStart();
  if (/\s$/.test(rest) && !rest.trim().includes(" ") && isAddress(rest.trim())) {
    done.push(rest.trim());
    rest = "";
  }
  return { entries: [...r.entries, ...done], typing: rest };
}

/** The address being typed, finished: leaving the field or pressing return makes it one like the rest. */
export const settle = (r: Recipients): Recipients => (r.typing.trim() ? { entries: [...r.entries, ...splitList(r.typing)], typing: "" } : r);

/** A suggestion picked: it replaces what was being typed, each address once. */
export function pick(r: Recipients, c: Address): Recipients {
  const have = r.entries.some((e) => parseAddress(e).email === c.email.toLowerCase());
  return { entries: have ? r.entries : [...r.entries, formatRecipient(c)], typing: "" };
}

export const without = (r: Recipients, i: number): Recipients => ({ ...r, entries: r.entries.filter((_, j) => j !== i) });

/** What a recipient shows as: its name, else the name your mail knows it by, else the address. */
export function shownAs(entry: string, names: Map<string, string>) {
  const a = parseAddress(entry);
  return a.name || names.get(a.email) || a.email || entry;
}

/** Every entry of the fields that isn't an email address, as typed. */
export const invalid = (...fields: Recipients[]) => fields.flatMap((f) => [...f.entries, f.typing.trim()].filter((e) => e && !isAddress(e)));

/**
 * The contacts that match what's typed, best first: a name or address that starts with it beats one that only
 * contains it, every word typed has to match, and among equals the one you write to more wins.
 */
export function suggest(contacts: Contact[], typing: string, exclude: Set<string>, n = 5): Contact[] {
  const words = typing.toLowerCase().trim().split(/[\s,;<>"]+/).filter(Boolean);
  if (!words.length) return [];
  const scored: [number, Contact][] = [];
  for (const c of contacts) {
    if (exclude.has(c.email)) continue;
    const name = c.name.toLowerCase();
    const nameWords = name.split(/[\s.,'-]+/).filter(Boolean);
    const [local, domain = ""] = c.email.split("@");
    let total = 0;
    for (const w of words) {
      const s = c.email.startsWith(w) || nameWords.some((x) => x.startsWith(w)) ? 3
        : local.split(/[._+-]/).some((x) => x.startsWith(w)) || domain.startsWith(w) ? 2
        : c.email.includes(w) || name.includes(w) ? 1
        : 0;
      if (!s) {
        total = 0;
        break;
      }
      total += s;
    }
    if (total) scored.push([total * 100 + Math.log1p(c.score), c]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, n).map(([, c]) => c);
}

// ---------- sending ----------

/** A file a draft carries: one of the forwarded message's, or one uploaded (a Gmail draft's own), as the web keeps it. */
export type DraftFile = { key: string; filename: string; size: number; mimeType: string } & (
  | { kind: "upload"; upload?: string }
  | { kind: "original"; message: string; id: string }
);

/** What the composer holds: enough to send it, keep it in Drafts and open it again as it was. */
export type ComposeDraft = {
  /** Its id in Drafts: the same from the first save to the send, which takes it out of Drafts. */
  id: string;
  mode: Mode;
  from: string | null;
  /** The thread a reply or forward came from. */
  account?: string;
  thread?: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  /** The message a reply quotes, or a forward carries: set once it's known, so a reopened draft keeps it. */
  quote?: string;
  forward?: string;
  files?: DraftFile[];
  /** A draft written in Gmail: its body as Gmail has it, which goes as it is until the body's edited. */
  original?: { html?: string; text: string };
};

/** A new draft id: random, as the web's are, so the two never collide. */
export const newDraftId = () =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });

/**
 * A new reply or forward with the message it answers or carries pinned down (and a forward's files), once that has
 * loaded. A draft opened again (`opened`) is left as it was saved, as the web leaves it: what it quotes or carries
 * was pinned when it was written, and one without is quoted in its own body (a reply drafted in Gmail, or one edited
 * since), so quoting it again would double the quote and change the draft, which saves it, before anything's typed.
 */
export function resolve(d: ComposeDraft, original: Message | undefined, opened = false): ComposeDraft {
  if (!original || d.mode === "new" || opened) return d;
  if (d.mode !== "forward") return { ...d, quote: d.quote ?? original.id };
  return {
    ...d,
    forward: d.forward ?? original.id,
    files: d.files ?? original.attachments.map((a) => ({ key: a.id, kind: "original" as const, message: original.id, id: a.id, filename: a.filename, size: a.size, mimeType: a.mimeType })),
  };
}

/**
 * The send: a reply goes into its conversation under the message it answers, quoted by the server as Gmail quotes
 * (its HTML kept); a forward carries the message and its files. Both go from the account the thread is in.
 */
export function sendInput(d: ComposeDraft): SendInput {
  const untouched = d.original && d.body === d.original.text;
  const files = (d.files ?? []).flatMap((f): NonNullable<SendInput["attachments"]> => (f.kind === "original" ? [{ message: f.message, id: f.id }] : f.upload ? [{ upload: f.upload }] : []));
  return {
    accountId: d.from ?? "", to: d.to, cc: d.cc || undefined, bcc: d.bcc || undefined, subject: d.subject.trim(), text: d.body,
    ...(untouched && d.original?.html ? { html: d.original.html } : {}),
    ...(d.mode === "reply" || d.mode === "replyAll" ? { threadId: d.thread, quote: d.quote } : {}),
    ...(d.mode === "forward" ? { forward: d.forward } : {}),
    ...(files.length ? { attachments: files } : {}),
  };
}

/**
 * A draft as Drafts keeps it, in the web composer's shape so either opens what the other saved: a reply all is a
 * reply there, and the phone's own fields (where it came from, reply all) ride along.
 */
export type SavedDraft = {
  id: string; accountId?: string; mode: "new" | "reply" | "forward"; to: string; cc: string; bcc?: string; subject: string; text: string;
  threadId?: string; quote?: string; forward?: string; files?: DraftFile[]; original?: { html?: string; text: string };
  account?: string; thread?: string; replyAll?: boolean;
};

export function toSaved(d: ComposeDraft): SavedDraft {
  return {
    id: d.id, accountId: d.from ?? undefined, mode: d.mode === "replyAll" ? "reply" : d.mode, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, text: d.body,
    threadId: d.mode === "reply" || d.mode === "replyAll" ? d.thread : undefined, quote: d.quote, forward: d.forward, files: d.files,
    // Gmail's own body goes only while it's untouched: once edited, the body typed here is the draft, as on the web
    original: d.original && d.body === d.original.text ? d.original : undefined,
    account: d.account, thread: d.thread, replyAll: d.mode === "replyAll" || undefined,
  };
}

export function fromSaved(s: SavedDraft): ComposeDraft {
  return {
    id: s.id, mode: s.mode === "reply" && s.replyAll ? "replyAll" : s.mode ?? "new", from: s.accountId ?? null,
    account: s.account ?? s.accountId, thread: s.thread ?? s.threadId,
    to: s.to ?? "", cc: s.cc ?? "", bcc: s.bcc ?? "", subject: s.subject ?? "", body: s.text ?? "",
    quote: s.quote, forward: s.forward, files: s.files, original: s.original,
  };
}

/** What a save would keep, to tell whether there's anything new to save. */
export const savedForm = (d: ComposeDraft) => JSON.stringify(toSaved(d));

/** A mailto: link as a new message: its addresses, and the subject, body, Cc and Bcc it may carry (RFC 6068). */
export function fromMailto(url: string): Pick<ComposeDraft, "to" | "cc" | "bcc" | "subject" | "body"> {
  const m = url.trim().match(/^mailto:([^?]*)(?:\?(.*))?$/i);
  const out = { to: "", cc: "", bcc: "", subject: "", body: "" };
  if (!m) return out;
  const dec = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const to = [dec(m[1])];
  for (const pair of (m[2] ?? "").split("&")) {
    const [k, v = ""] = pair.split("=");
    const key = dec(k).toLowerCase();
    if (key === "to") to.push(dec(v));
    else if (key === "cc" || key === "bcc") out[key] = [out[key], dec(v)].filter(Boolean).join(", ");
    else if (key === "subject" || key === "body") out[key] = dec(v);
  }
  out.to = splitList(to.join(",")).join(", ");
  return { ...out, cc: splitList(out.cc).join(", "), bcc: splitList(out.bcc).join(", ") };
}
