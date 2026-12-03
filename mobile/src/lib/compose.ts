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

/** How a reply or forward opens: addressed (a forward isn't), titled, and the message it's about. */
export function opening(mode: Exclude<Mode, "new">, subject: string, messages: Message[], myEmails: string[]) {
  const sent = messages.filter((m) => !isDraft(m));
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

/** What the composer holds, enough to open it again as it was (after Undo, or a send Gmail refused). */
export type ComposeDraft = {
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
};

/**
 * The send: a reply goes into its conversation under the message it answers, quoted by the server as Gmail quotes
 * (its HTML kept); a forward carries the message and its files. Both go from the account the thread is in.
 */
export function sendInput(d: ComposeDraft, original: Message | undefined): SendInput {
  const base = { accountId: d.from ?? "", to: d.to, cc: d.cc || undefined, bcc: d.bcc || undefined, subject: d.subject.trim(), text: d.body };
  if (!original || d.mode === "new") return base;
  if (d.mode === "forward") return { ...base, forward: original.id, attachments: original.attachments.map((a) => ({ message: original.id, id: a.id })) };
  return { ...base, threadId: d.thread, quote: original.id };
}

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
