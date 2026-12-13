// What the composer works out without a screen: who a reply answers, the recipients as typed, suggestions, what's sent.
import { formatRecipient, forwardSubject, replyRecipients, replySubject, replyTarget } from "./format";
import type { Address, Message, SendInput } from "./types";

export { formatRecipient };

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
 * message of the thread to answer. Otherwise a forward carries the latest sent turn and a reply targets the latest
 * incoming turn. Choose once: To, Cc, the quote and thus the server's reply headers must all refer to that one.
 */
export function opening(mode: Exclude<Mode, "new">, subject: string, messages: Message[], myEmails: string[], at?: string) {
  const picked = at ? messages.find((m) => m.id === at && !isDraft(m)) : undefined;
  const original = picked ?? (mode === "forward" ? answered(messages) : replyTarget(messages, myEmails));
  const r = mode === "forward" || !original ? { to: "", cc: "" } : replyRecipients([original], myEmails, mode === "replyAll");
  return { ...r, subject: mode === "forward" ? forwardSubject(subject) : replySubject(subject), original };
}

// ---------- recipients ----------

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:".]+(\.[^\s@<>()[\]\\,;:".]+)+$/;

/** A typed list split on the commas and semicolons outside quotes and angle brackets, as the server splits it. */
export function splitList(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let esc = false;
  let cur = "";
  for (const ch of v) {
    // inside quotes a backslash escapes the next character: `"Bob \"B, Jr" <bob@x>` is one address
    if (esc) esc = false;
    else if (quote && ch === "\\") esc = true;
    else if (ch === '"') quote = !quote;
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

/** A display name as written in an address: a quoted one loses its quotes and backslash escapes. */
const unquote = (name: string) => {
  const q = /^"(.*)"$/s.exec(name);
  return (q ? q[1].replace(/\\(.)/gs, "$1") : name.replace(/^"|"$/g, "").replace(/\\"/g, '"')).trim();
};

export function parseAddress(s: string): Address {
  s = s.trim();
  const m = s.match(/^(.*?)\s*<([^>]+)>$/);
  if (m) return { name: unquote(m[1].trim()), email: m[2].trim().toLowerCase() };
  return { name: "", email: s.replace(/^<|>$/g, "").toLowerCase() };
}

export const isAddress = (entry: string) => EMAIL.test(parseAddress(entry).email);

/** A To, Cc or Bcc field: the addresses done (shown as names, as Mail does) and what's being typed after them. */
export type Recipients = { entries: string[]; typing: string };
export const noRecipients: Recipients = { entries: [], typing: "" };

/** An entry's identity in a field: its address, or (not one) what was typed. */
const keyOf = (entry: string) => parseAddress(entry).email || entry.trim().toLowerCase();

/** The entries with more added after them, each address once: the same person typed or pasted again isn't added twice. */
export function adding(entries: string[], more: string[]): string[] {
  const have = new Set(entries.map(keyOf));
  const out = [...entries];
  for (const e of more) {
    const k = keyOf(e);
    if (have.has(k)) continue;
    have.add(k);
    out.push(e);
  }
  return out;
}

export const recipientsOf = (list: string): Recipients => ({ entries: adding([], splitList(list)), typing: "" });

/** The field as the server takes it: every address, what's still being typed included. */
export const listOf = (r: Recipients) => adding(r.entries, splitList(r.typing)).join(", ");

/**
 * What's typed after the addresses changed: a comma or semicolon ends an address, and so does a space after a whole
 * one (a name has spaces, an address doesn't), so a pasted list becomes its addresses at once.
 */
export function typed(r: Recipients, text: string): Recipients {
  let depth = 0;
  let quote = false;
  let esc = false;
  let cut = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    // inside quotes a backslash escapes the next character: `"Bob \"B, Jr" <bob@x>` is one address
    if (esc) esc = false;
    else if (quote && ch === "\\") esc = true;
    else if (ch === '"') quote = !quote;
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
  return { entries: adding(r.entries, done), typing: rest };
}

/** The address being typed, finished: leaving the field or pressing return makes it one like the rest. */
export const settle = (r: Recipients): Recipients => (r.typing.trim() ? { entries: adding(r.entries, splitList(r.typing)), typing: "" } : r);

/**
 * A recipient field the cursor has left, holding names and nothing half-typed: its text field steps out of the lines
 * of names, so a name that fills the last line leaves no empty line under it. Being typed in, it needs room to type,
 * and starts a line of its own when the last line has too little; an empty field is all text field.
 */
export const resting = (active: boolean, r: Recipients) => !active && !r.typing && r.entries.length > 0;

/**
 * Where the sheet scrolls to so a part of it shows whole above the keyboard (the files just added, the subject being
 * typed): `null` when it already shows. One taller than what shows keeps its top in view, or its end where the
 * writing is (`keep: "end"`).
 */
export function scrollToShow(part: { y: number; height: number }, view: { offset: number; height: number }, margin = 8, keep: "top" | "end" = "top"): number | null {
  if (!part.height || !view.height) return null;
  const end = part.y + part.height + margin;
  if (end > view.offset + view.height) return Math.max(0, keep === "end" ? end - view.height : Math.min(part.y - margin, end - view.height));
  if (part.y < view.offset) return Math.max(0, part.y - margin);
  return null;
}

/** A suggestion picked: it replaces what was being typed, each address once. */
export const pick = (r: Recipients, c: Address): Recipients => ({ entries: adding(r.entries, [formatRecipient(c)]), typing: "" });

export const without = (r: Recipients, i: number): Recipients => ({ ...r, entries: r.entries.filter((_, j) => j !== i) });

/**
 * Where the cursor starts: the first field still empty, the body of a reply. A reply reopened before its message had
 * loaded (pending) has an empty To and Subject only until it loads and they fill: it starts in the body too.
 */
export function firstField(mode: Mode, restored?: Pick<ComposeDraft, "mode" | "to" | "subject" | "pending"> | null): "to" | "subject" | "body" {
  const reply = (restored?.mode ?? mode) === "reply" || (restored?.mode ?? mode) === "replyAll";
  if (!restored) return reply ? "body" : "to";
  if (reply && restored.pending) return "body";
  return !restored.to ? "to" : !restored.subject ? "subject" : "body";
}

/** An account's signature as the end of a message: under a blank line to write on, as Mail and the web put it. */
export const signatureBlock = (sig: string | undefined) => (sig?.trim() ? `\n\n${sig.trim()}` : "");

/**
 * Does the body still end with `sig` as it was put there? Blank lines or spaces typed after it (a Return under the
 * signature) don't count: it's still the signature, not the writer's.
 */
export const signedWith = (body: string, sig: string | undefined) => body.replace(/\s+$/, "").endsWith(signatureBlock(sig));

/**
 * The body as it should be with the signature of the account it goes from now (`now`) rather than the one it had
 * (`was`): the old one's place taken if it's still at the end as it was put there (what's typed under it stays under
 * the new one), the new one added under what's written if there was none. One edited or removed is the writer's:
 * left as it is.
 */
export function swapSignature(body: string, was: string | undefined, now: string | undefined): string {
  const old = signatureBlock(was);
  const next = signatureBlock(now);
  if (old === next) return body;
  const text = body.replace(/\s+$/, "");
  if (old) return text.endsWith(old) ? text.slice(0, -old.length) + (next && next + body.slice(text.length)) : body;
  return text ? text + next : next;
}

/**
 * Switching From: the body with the new account's signature, and what it's signed with now. A signature edited or
 * removed is the writer's from then on (null): no later switch adds one under it, or takes it away.
 */
export function signFrom(body: string, was: string | null, now: string): { body: string; signedAs: string | null } {
  if (was === null) return { body, signedAs: null };
  if (signatureBlock(was) && !signedWith(body, was)) return { body, signedAs: null };
  return { body: swapSignature(body, was, now), signedAs: now };
}

/** A subject is one line: a line break pasted into it (or typed, where it wraps at large text) becomes a space. */
export const oneLine = (s: string) => s.replace(/[ \t]*[\r\n\u2028\u2029]+[ \t]*/g, " ");

/** To, Cc and Bcc together. */
export type Fields = Record<"to" | "cc" | "bcc", Recipients>;

/**
 * One field changed to `next`. A person is on one line only, as in Mail: anyone it gained who was on another line
 * moves here, so typing or pasting someone into Cc who's already in To takes them out of To.
 */
export function moved(fields: Fields, which: keyof Fields, next: Recipients): Fields {
  const had = new Set(fields[which].entries.map(keyOf));
  const gained = new Set(next.entries.map(keyOf).filter((k) => !had.has(k)));
  const out = { ...fields, [which]: next };
  if (!gained.size) return out;
  for (const other of ["to", "cc", "bcc"] as const) {
    if (other === which) continue;
    const entries = fields[other].entries.filter((e) => !gained.has(keyOf(e)));
    if (entries.length !== fields[other].entries.length) out[other] = { ...fields[other], entries };
  }
  return out;
}

/**
 * A recipient taken from one line to another (dragged, or moved from its menu or VoiceOver's actions): it goes to the
 * end of that line, and leaves its own.
 */
export function moveEntry(fields: Fields, from: keyof Fields, i: number, to: keyof Fields): Fields {
  const entry = fields[from].entries[i];
  if (entry === undefined || from === to) return fields;
  const left = moved(fields, from, { ...fields[from], entries: fields[from].entries.filter((_, j) => j !== i) });
  return moved(left, to, { ...left[to], entries: adding(left[to].entries, [entry]) });
}

/** The other lines a recipient on `which` can move to, in the order the sheet shows them. */
export const otherLines = (which: keyof Fields) => (["to", "cc", "bcc"] as const).filter((w) => w !== which);

/**
 * Which line a recipient dragged to window height `y` lands on: the one under it, else the nearest within `reach`
 * (a finger over the hairline between two lines, or just past the last), else none.
 */
export function dropLine<K extends string>(lines: { which: K; y: number; height: number }[], y: number, reach = 12): K | null {
  let best: { which: K; d: number } | null = null;
  for (const l of lines) {
    const d = y < l.y ? l.y - y : y > l.y + l.height ? y - (l.y + l.height) : 0;
    if (d <= reach && (!best || d < best.d)) best = { which: l.which, d };
  }
  return best?.which ?? null;
}

/**
 * How tall each line of a recipient field's names is, the line being typed on too: a name's 22 pt line (scaled with the
 * text size, as far as the fields grow) and 5 pt above and below it, so the lines are even and the first one's text
 * sits on the label's line in the field's 44 pt row.
 */
export const chipLine = (fontScale: number, most = 2) => 22 * Math.min(fontScale, most) + 10;

/**
 * How a recipient's name or address breaks when it's too long for the line: an address may break after its @, so a
 * long one reads as its name and its domain on two lines rather than ending in "…".
 */
export const breakable = (shown: string) => shown.replace("@", "@​");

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
  /**
   * A reply or forward whose message hadn't loaded yet (put away straight after Reply, or offline): it's found and
   * pinned when the draft opens again, as for a new one. `at`: the message of the thread it was begun on.
   */
  pending?: { at?: string };
  /**
   * Files it had on the Tern it was written on, which didn't come with it to this one (lib/kept.ts): the composer says
   * so, to attach them again. Not saved: it's said once, as the draft arrives.
   */
  left?: string[];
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
export function resolve(d: ComposeDraft, original: Message | undefined, opened = false, at?: string): ComposeDraft {
  if (d.mode === "new" || (opened && !d.pending)) return d;
  // not loaded yet: kept as waiting for it, so a draft put away now is pinned when it opens again
  if (!original) return opened ? d : { ...d, pending: { at } };
  const { pending: _, ...rest } = d;
  if (d.mode !== "forward") return { ...rest, quote: d.quote ?? original.id };
  if (d.forward) return rest;
  // the forwarded message's files go first, beside any attached before it had loaded
  const own = original.attachments
    .filter((a) => !d.files?.some((f) => f.key === a.id))
    .map((a): DraftFile => ({ key: a.id, kind: "original", message: original.id, id: a.id, filename: a.filename, size: a.size, mimeType: a.mimeType }));
  return { ...rest, forward: original.id, files: [...own, ...(d.files ?? [])] };
}

/** A forward's own files taken off it (by their keys) stay off, though `resolve` adds what it forwards each time. */
export const withoutDropped = (d: ComposeDraft, dropped: ReadonlySet<string>): ComposeDraft =>
  dropped.size && d.files?.some((f) => dropped.has(f.key)) ? { ...d, files: d.files.filter((f) => !dropped.has(f.key)) } : d;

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
  account?: string; thread?: string; replyAll?: boolean; pending?: { at?: string };
};

export function toSaved(d: ComposeDraft): SavedDraft {
  return {
    id: d.id, accountId: d.from ?? undefined, mode: d.mode === "replyAll" ? "reply" : d.mode, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, text: d.body,
    threadId: d.mode === "reply" || d.mode === "replyAll" ? d.thread : undefined, quote: d.quote, forward: d.forward, files: d.files,
    // Gmail's own body goes only while it's untouched: once edited, the body typed here is the draft, as on the web
    original: d.original && d.body === d.original.text ? d.original : undefined,
    account: d.account, thread: d.thread, replyAll: d.mode === "replyAll" || undefined, pending: d.pending,
  };
}

export function fromSaved(s: SavedDraft): ComposeDraft {
  return {
    id: s.id, mode: s.mode === "reply" && s.replyAll ? "replyAll" : s.mode ?? "new", from: s.accountId ?? null,
    account: s.account ?? s.accountId, thread: s.thread ?? s.threadId,
    to: s.to ?? "", cc: s.cc ?? "", bcc: s.bcc ?? "", subject: s.subject ?? "", body: s.text ?? "",
    quote: s.quote, forward: s.forward, files: s.files, original: s.original, pending: s.pending,
  };
}

/**
 * A draft kept on the phone as the pairing ended, opened on another Tern: there, the thread it answered and its files
 * aren't, so it carries on as a new message with what was written.
 */
export function asNew(d: ComposeDraft): ComposeDraft {
  const left = d.files?.map((f) => f.filename) ?? [];
  return { id: newDraftId(), mode: "new", from: null, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, body: d.body, ...(left.length ? { left } : {}) };
}

/** What the composer says of the files a draft had on the Tern it was written on. */
export function leftNote(names: string[]) {
  const them = names.length === 1 ? "it" : "them";
  const which = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.length} attachments`;
  return `${which} stayed on the Tern this was written on. Attach ${them} again to send ${them}.`;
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

// ---------- lists in the body ----------

/** Where the cursor is, or what's selected, in the body. */
export type Selection = { start: number; end: number };
export type ListKind = "bullet" | "number";

// indent is spaces or tabs only: a list marker is on the line's own start, never one found past a blank line
const BULLET = /^([ \t]*)• /;
const NUMBER = /^([ \t]*)(\d+)\. /;
/** Where the line holding `at` starts. lastIndexOf takes a negative start as 0, so a body opening with a newline
 * would put the first line's start after its end. */
const lineStart = (text: string, at: number) => (at > 0 ? text.lastIndexOf("\n", at - 1) + 1 : 0);
const prefixOf = (line: string) => BULLET.exec(line)?.[0] ?? NUMBER.exec(line)?.[0] ?? "";
const kindOf = (line: string): ListKind | null => (BULLET.test(line) ? "bullet" : NUMBER.test(line) ? "number" : null);

/** The list a line is in, if any: what's before the cursor's line decides. */
export function listAt(text: string, at: number): ListKind | null {
  const start = lineStart(text, at);
  const end = text.indexOf("\n", start);
  return kindOf(text.slice(start, end < 0 ? text.length : end));
}

/**
 * The bar's list button: the lines the selection touches become a bulleted or numbered list, or stop being one when
 * they all are already. The body is plain text, so a list is what it looks like: "• " or "1. " at each line's start.
 */
export function toggleList(text: string, sel: Selection, kind: ListKind): { text: string; selection: Selection } {
  const from = lineStart(text, sel.start);
  const nl = text.indexOf("\n", Math.max(sel.end, sel.start));
  const to = nl < 0 ? text.length : nl;
  const lines = text.slice(from, to).split("\n");
  const off = lines.every((l) => kindOf(l) === kind);
  let n = 0;
  const next = lines.map((l) => {
    const bare = l.slice(prefixOf(l).length);
    if (off) return bare;
    return kind === "bullet" ? `• ${bare}` : `${++n}. ${bare}`;
  });
  const out = next.join("\n");
  // the cursor stays by the words it was by, after the line's new bullet or number
  const shift = (at: number) => {
    const li = text.slice(from, at).split("\n").length - 1;
    const col = at - from - lines.slice(0, li).reduce((s, l) => s + l.length + 1, 0);
    const was = prefixOf(lines[li]).length;
    const now = prefixOf(next[li]).length;
    return from + next.slice(0, li).reduce((s, l) => s + l.length + 1, 0) + now + Math.max(0, col - was);
  };
  return { text: text.slice(0, from) + out + text.slice(to), selection: { start: shift(sel.start), end: shift(sel.end) } };
}

/**
 * A return typed in a list carries it on, as Notes and Mail do: the new line starts with the next bullet or number.
 * A return on an empty item ends the list instead. Null when the change wasn't one return typed in a list. `hint`
 * is where the cursor was: iOS may say where it went before or after the text changes, so either is tried.
 */
export function continueList(before: string, after: string, hint: number): { text: string; selection: Selection } | null {
  if (after.length !== before.length + 1) return null;
  let first = 0;
  while (first < before.length && before[first] === after[first]) first++;
  // a return beside another is the same text wherever it went: the place that's in a list wins
  for (const at of [hint, hint - 1, first]) {
    if (at < 0 || after[at] !== "\n" || after.slice(0, at) !== before.slice(0, at) || after.slice(at + 1) !== before.slice(at)) continue;
    const r = returnAt(before, after, at);
    if (r) return r;
  }
  return null;
}

function returnAt(before: string, after: string, at: number): { text: string; selection: Selection } | null {
  const start = lineStart(before, at);
  const line = before.slice(start, at);
  const prefix = prefixOf(line);
  if (!prefix) return null;
  if (line.length === prefix.length) {
    // an empty item: it goes, and the cursor sits on a plain line
    const text = before.slice(0, start) + before.slice(at);
    return { text, selection: { start, end: start } };
  }
  const num = NUMBER.exec(line);
  const nextPrefix = num ? `${num[1]}${Number(num[2]) + 1}. ` : prefix;
  const text = `${after.slice(0, at + 1)}${nextPrefix}${after.slice(at + 1)}`;
  const cursor = at + 1 + nextPrefix.length;
  return { text, selection: { start: cursor, end: cursor } };
}

// ---------- attachments ----------

/** What Gmail takes in one message, all its files together. */
export const MAX_ATTACHMENTS = 25 * 1024 * 1024;

/** Of the files picked, the ones that still fit beside those already attached, and the ones that don't. */
export function fitting<T extends { size: number }>(have: number, picked: T[]): { fit: T[]; over: T[] } {
  const fit: T[] = [];
  const over: T[] = [];
  let total = have;
  for (const f of picked) {
    if (total + f.size > MAX_ATTACHMENTS) over.push(f);
    else {
      fit.push(f);
      total += f.size;
    }
  }
  return { fit, over };
}

/**
 * The number of the next photo taken with the camera for a message ("Photo 3.jpg"): one past the highest "Photo N"
 * already attached, so a second one taken doesn't arrive as a second "Photo 1.jpg".
 */
export function nextPhoto(names: readonly string[]): number {
  return names.reduce((n, name) => Math.max(n, Number(/^Photo (\d+)\.[a-z0-9]+$/i.exec(name)?.[1] ?? 0)), 0) + 1;
}

/** A photo's name as it's attached: Photos' own (IMG_0042), with the extension of what it was turned into. */
export function photoName(name: string | null | undefined, mimeType: string | undefined, n: number): string {
  const ext = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/png" ? "png" : mimeType === "video/quicktime" ? "mov" : mimeType === "video/mp4" ? "mp4" : null;
  const base = (name ?? "").replace(/\.[a-z0-9]+$/i, "") || (mimeType?.startsWith("video/") ? `Video ${n}` : `Photo ${n}`);
  const own = /\.([a-z0-9]+)$/i.exec(name ?? "")?.[1];
  return `${base}.${ext ?? own ?? "jpg"}`;
}
