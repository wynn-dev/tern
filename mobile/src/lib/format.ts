import type { Account, Address, Message, Thread } from "./types";

const DAY = 86_400_000;
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

type Formatters = {
  time: Intl.DateTimeFormat;
  weekday: Intl.DateTimeFormat;
  monthDay: Intl.DateTimeFormat;
  shortDate: Intl.DateTimeFormat;
  msgDate: Intl.DateTimeFormat;
  msgDateYear: Intl.DateTimeFormat;
  fullDate: Intl.DateTimeFormat;
  quoteDate: Intl.DateTimeFormat;
  quoted: Intl.DateTimeFormat;
};

let fmtCache: Formatters | null = null;
let fmtTz = "";
const currentTz = () =>
  `${typeof process !== "undefined" ? (process.env?.TZ ?? "") : ""}|${new Date(2026, 0, 1).getTimezoneOffset()}|${new Date(2026, 6, 1).getTimezoneOffset()}`;

function fmt(): Formatters {
  const tz = currentTz();
  if (!fmtCache || fmtTz !== tz) {
    fmtTz = tz;
    fmtCache = {
      time: new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }),
      weekday: new Intl.DateTimeFormat(undefined, { weekday: "long" }),
      monthDay: new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }),
      shortDate: new Intl.DateTimeFormat(undefined, { day: "numeric", month: "numeric", year: "2-digit" }),
      msgDate: new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }),
      msgDateYear: new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
      fullDate: new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
      quoteDate: new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
      quoted: new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }),
    };
  }
  return fmtCache;
}

/** Drops cached Intl formatters so timezone or locale changes take effect when returning to the app. */
export function resetFormatters() {
  fmtCache = null;
  fmtTz = "";
}

/** A list row's date, as Mail shows it: a time today, "Yesterday", a weekday this week, then a date. */
export function listDate(ms: number, now = new Date()): string {
  const f = fmt();
  const d = new Date(ms);
  const today = startOfDay(now);
  if (ms >= today) return f.time.format(d);
  if (ms >= today - DAY) return "Yesterday";
  if (ms >= today - 6 * DAY) return f.weekday.format(d);
  if (d.getFullYear() === now.getFullYear()) return f.monthDay.format(d);
  return f.shortDate.format(d);
}

/** A message's date in the reader: "Today at 9:41", "Mon 3 Nov at 9:41". */
export function messageDate(ms: number, now = new Date()): string {
  const f = fmt();
  const d = new Date(ms);
  const time = f.time.format(d);
  const today = startOfDay(now);
  if (ms >= today) return `Today at ${time}`;
  if (ms >= today - DAY) return `Yesterday at ${time}`;
  const date = (d.getFullYear() !== now.getFullYear() ? f.msgDateYear : f.msgDate).format(d);
  return `${date} at ${time}`;
}

/** Who someone is, as Mail names them: their name, or with none their whole address ("alerts" alone says nothing of whose). */
export const displayName = (a: Pick<Address, "name" | "email">) => a.name?.trim() || a.email;

/** Who a message went to, in its header: names, "me" for your own addresses, Cc'd people after the rest. */
export function recipientsLine(m: Pick<Message, "to" | "cc">, mine: string[] = []): string {
  const own = new Set(mine.map((e) => e.toLowerCase()));
  const name = (a: Address) => (own.has(a.email.toLowerCase()) ? "me" : displayName(a));
  const to = m.to.map(name).join(", ");
  const cc = m.cc.map(name).join(", ");
  if (!to && !cc) return "To: undisclosed recipients";
  return [to && `To: ${to}`, cc && `Cc: ${cc}`].filter(Boolean).join("  ");
}

/** A message's date in full, for its details: "Wednesday 3 December 2026 at 09:41". */
export function fullDate(ms: number): string {
  const f = fmt();
  const d = new Date(ms);
  return `${f.fullDate.format(d)} at ${f.time.format(d)}`;
}
/** A short name among several: the first of their name, or with none the address's own part. */
export const firstName = (a: Pick<Address, "name" | "email">) => a.name?.trim().split(/\s+/)[0] || a.email.split("@")[0];

/** Who a row names: the one sender, or the first names of everyone, "me" for your own address. */
export function participantsLine(t: Pick<Thread, "participants">, me?: string): string {
  const ps = t.participants ?? [];
  if (!ps.length) return "No Sender";
  if (ps.length === 1) return ps[0].email === me ? "Me" : displayName(ps[0]);
  const names = ps.map((p) => (p.email === me ? "me" : firstName(p)));
  return [...new Set(names)].slice(0, 3).join(", ") + (ps.length > 3 ? ` +${ps.length - 3}` : "");
}

export function initials(a: Pick<Address, "name" | "email">): string {
  const words = displayName(a).replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return a.email.slice(0, 1).toUpperCase();
  return ((words[0][0] ?? "") + (words.length > 1 ? (words[words.length - 1][0] ?? "") : "")).toUpperCase();
}

/** A stable colour for a sender's avatar, from a small palette that reads well in light and dark. */
const AVATAR = ["#8e8e93", "#5e5ce6", "#0a84ff", "#30b0c7", "#34c759", "#ff9f0a", "#ff6482", "#bf5af2", "#ac8e68"];
export function avatarColor(email: string): string {
  let h = 0;
  for (const ch of email.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return AVATAR[Math.abs(h) % AVATAR.length];
}

/**
 * Which way a text reads, by its first letter that has a direction (Unicode's rule for a paragraph): Arabic or Hebrew
 * mail right to left, the rest left to right. Digits and punctuation before it don't decide.
 */
export function textDirection(s: string | null | undefined): "rtl" | "ltr" {
  const m = /\p{L}/u.exec(s ?? "");
  return m && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(m[0]) ? "rtl" : "ltr";
}

/**
 * A long plain text in blocks of at most about `max` characters, each ending at a line break where it can (else at a
 * space): iOS draws one Text in one layer, and a 4,000-line log in one is taller than it will draw, so it shows blank.
 * The line break between two blocks is the blocks' own edge; a short text is one block.
 */
export function textBlocks(s: string, max = 3000): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    const nl = rest.lastIndexOf("\n", max);
    const sp = nl > 0 ? -1 : rest.lastIndexOf(" ", max);
    const at = nl > 0 ? nl : sp > 0 ? sp : max;
    out.push(rest.slice(0, at));
    rest = rest.slice(nl > 0 || sp > 0 ? at + 1 : at);
  }
  out.push(rest);
  return out;
}

/** A subject to show, or Mail's "No Subject" for none. */
export const subjectOf = (s: string | null | undefined) => s?.trim() || "No Subject";

/** "Re: " once, however many the subject already has. */
export const replySubject = (s: string) => (/^re:/i.test(s.trim()) ? s.trim() : `Re: ${s.trim()}`);

/** An address as it goes in a list: a name with a comma or quote in it is quoted, so the list still splits right. */
export function formatRecipient(a: Address) {
  if (!a.name || a.name.toLowerCase() === a.email) return a.email;
  const name = /[",;<>@()[\]\\:]/.test(a.name) ? `"${a.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : a.name;
  return `${name} <${a.email}>`;
}

/**
 * Whether answering this one message offers Reply All, as Mail and Gmail do: when it has more than one person on it
 * besides you. Answering your own message to two people, Reply already reaches both; Reply All is still there, as in
 * Mail and Gmail, so a group conversation always shows it.
 */
export function offersReplyAll(m: Pick<Message, "from_email" | "to" | "cc">, myEmails: string[]): boolean {
  const mine = new Set(myEmails.map((e) => e.toLowerCase()));
  const others = new Set([m.from_email, ...m.to.map((a) => a.email), ...m.cc.map((a) => a.email)].map((e) => e.toLowerCase()).filter((e) => e && !mine.has(e)));
  return others.size > 1;
}

/** The title of the sheet that answers one message: whose it is and when, and the start of what it says. */
export function answerTitle(m: Pick<Message, "from_name" | "from_email" | "internal_date" | "snippet">, myEmails: string[], now = new Date()): { title: string; message?: string } {
  const own = myEmails.some((e) => e.toLowerCase() === m.from_email.toLowerCase());
  const who = own ? "You" : displayName({ name: m.from_name, email: m.from_email });
  const words = m.snippet.replace(/\s+/g, " ").trim();
  const message = words.length > 90 ? `${words.slice(0, 89).replace(/[\s,.;:]+\S*$/, "")}…` : words;
  return { title: `${who} · ${messageDate(m.internal_date, now)}`, ...(message && { message }) };
}

/** Ordinary Reply and Reply All target the newest incoming turn, not a more recent note from any of my accounts. */
export function replyTarget(messages: Message[], myEmails: string[]) {
  const mine = new Set(myEmails.map((email) => email.toLowerCase()));
  const sent = (m: Message) => !m.labels.includes("DRAFT");
  return messages.findLast((m) => sent(m) && !m.labels.includes("SENT") && !mine.has(m.from_email.toLowerCase())) ?? messages.findLast(sent);
}

/**
 * Who a reply goes to: the last message's sender, or, replying to your own, its recipients. `all` adds everyone else
 * but you. Each keeps its name, as Mail's replies do, so the mail (and Drafts' row) says "Mom", not an address.
 */
export function replyRecipients(messages: Message[], myEmails: string[], all: boolean): { to: string; cc: string } {
  const mine = new Set(myEmails.map((e) => e.toLowerCase()));
  const last = replyTarget(messages, myEmails);
  if (!last) return { to: "", cc: "" };
  const fromMe = last.labels.includes("SENT") || mine.has(last.from_email.toLowerCase());
  // Address only visible recipients, once across To and Cc, excluding every sending identity. Never
  // reconstruct addresses from the participants of the whole thread or from blind recipients.
  const seen = new Set(mine);
  if (fromMe) seen.add(last.from_email.toLowerCase());
  const take = (a: Address) => {
    const email = a.email.trim().toLowerCase();
    if (!email || seen.has(email)) return false;
    seen.add(email);
    return true;
  };
  const to = (fromMe ? last.to : [{ name: last.from_name, email: last.from_email }]).filter(take);
  const cc = all ? [...last.to, ...last.cc].filter(take) : [];
  return { to: to.map(formatRecipient).join(", "), cc: cc.map(formatRecipient).join(", ") };
}

/**
 * The text a plain-text message shows: quoted history (lines starting ">", and the "On … wrote:" line above them,
 * which Gmail wraps onto two lines when it's long) trimmed off the end.
 */
export function withoutQuote(text: string): { body: string; quoted: boolean } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let cut = lines.length;
  while (cut > 0 && (lines[cut - 1].startsWith(">") || !lines[cut - 1].trim())) cut--;
  if (cut === lines.length) return { body: text.trim(), quoted: false };
  const wrote = /^On .+wrote:$/;
  if (cut > 0 && wrote.test(lines[cut - 1].trim())) cut--;
  else if (cut > 1 && /wrote:$/.test(lines[cut - 1].trim()) && wrote.test(`${lines[cut - 2].trim()} ${lines[cut - 1].trim()}`)) cut -= 2;
  const body = lines.slice(0, cut).join("\n").trim();
  // nothing written above the quote: it's all there is to show
  if (!body) return { body: text.trim(), quoted: false };
  return { body, quoted: true };
}

/**
 * A plain-text message's links: web addresses, mail addresses, and phone numbers written the international way
 * (+34 612 345 678), which a signature gives and nothing else looks like; a bare run of digits may be an order number.
 * One capture group, so split() keeps the links at odd indexes.
 */
const LINK_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]|[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}|\+\d(?:[ .-]?\(?\d+\)?){2,}\d*)/gi;

/** The text in pieces, each link with where it goes (Tern's composer for an address, the phone for a number). */
export function linkify(text: string): { text: string; href?: string }[] {
  return text
    .split(LINK_RE)
    .map((t, i) => {
      if (!(i % 2)) return { text: t };
      if (t.includes("://")) return { text: t, href: t };
      if (t.startsWith("+")) {
        const digits = t.replace(/\D/g, "");
        return digits.length >= 8 ? { text: t, href: `tel:+${digits}` } : { text: t };
      }
      return { text: t, href: `mailto:${t}` };
    })
    .filter((p) => p.text);
}

/** What kind of file an attachment is, by its type or, as mail often sends application/octet-stream, its name. */
export function attachmentKind(a: { filename: string; mimeType: string }) {
  const t = a.mimeType.toLowerCase();
  const ext = /\.([a-z0-9]+)$/i.exec(a.filename)?.[1]?.toLowerCase() ?? "";
  const is = (types: RegExp, exts: string[]) => types.test(t) || exts.includes(ext);
  if (is(/^image\//, ["jpg", "jpeg", "png", "gif", "heic", "webp", "svg"])) return "image";
  if (is(/pdf$/, ["pdf"])) return "pdf";
  if (is(/spreadsheet|excel|csv/, ["xls", "xlsx", "csv", "numbers"])) return "spreadsheet";
  if (is(/presentation|powerpoint/, ["ppt", "pptx", "key"])) return "presentation";
  if (is(/zip|compressed|x-tar|gzip/, ["zip", "gz", "tgz", "rar", "7z"])) return "archive";
  if (is(/calendar/, ["ics"])) return "calendar";
  if (is(/^audio\//, ["mp3", "m4a", "wav"])) return "audio";
  if (is(/^video\//, ["mp4", "mov", "m4v"])) return "video";
  if (is(/^text\/|word|document|rtf/, ["doc", "docx", "pages", "txt", "rtf", "md"])) return "document";
  return "file";
}

/** An SVG, which the photo viewer (a native image) can't draw: it shows in a web view instead, as a page is. */
export const isSvg = (a: { filename: string; mimeType: string }) => /svg/i.test(a.mimeType) || /\.svg$/i.test(a.filename);

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * A long run of attachments (a venue's photos, a contract, a video) shows its first few, then one row for the rest:
 * eleven full rows would push the next message two screens down. A single hidden one is just shown.
 */
export function foldAttachments<T extends { size: number }>(items: T[], open: boolean, keep = 3): { shown: T[]; more: { count: number; size: number } | null } {
  if (open || items.length <= keep + 1) return { shown: items, more: null };
  const rest = items.slice(keep);
  return { shown: items.slice(0, keep), more: { count: rest.length, size: rest.reduce((n, a) => n + a.size, 0) } };
}

/**
 * How far a download has got, as Files says it: "12.4 MB of 148.2 MB", and the share done (0…1). The total is the
 * server's when it sends one, else the size the mail gave; a total under what's arrived is no total at all.
 */
export function downloaded(written: number, total: number, size: number): { text: string; share: number | null } {
  const of = total > 0 ? total : size;
  if (!(of > 0) || written > of) return { text: fileSize(written), share: null };
  return { text: `${fileSize(written)} of ${fileSize(of)}`, share: written / of };
}

/**
 * A quoted message's date as a reply or forward carries it ("Wed, 2 Dec 2026 at 04:10"): whole, as it's read on
 * another day by someone else, never "Today at".
 */
export function quoteDate(ms: number): string {
  const f = fmt();
  const d = new Date(ms);
  return `${f.quoteDate.format(d)} at ${f.time.format(d)}`;
}

/** What the composer shows over the original under a reply or forward: the lines the message puts above it. */
export function originalHeading(m: Pick<Message, "from_name" | "from_email" | "internal_date" | "subject">, mode: "new" | "reply" | "replyAll" | "forward") {
  if (mode !== "forward") return { heading: `On ${quoteDate(m.internal_date)}, ${displayName({ name: m.from_name, email: m.from_email })} wrote:`, meta: null };
  const who = m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email;
  return { heading: "Forwarded message", meta: `From: ${who}\nDate: ${quoteDate(m.internal_date)}\nSubject: ${m.subject}` };
}

/** The original below a reply or forward, as plain text, the way Mail quotes it. */
export function quoted(m: Message, mode: "reply" | "replyAll" | "forward"): string {
  const from = m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email;
  const when = fmt().quoted.format(new Date(m.internal_date));
  const text = (m.text || m.snippet).trim();
  if (mode === "forward") {
    const to = m.to.map((a) => (a.name ? `${a.name} <${a.email}>` : a.email)).join(", ");
    return `\n\n---------- Forwarded message ----------\nFrom: ${from}\nDate: ${when}\nSubject: ${m.subject}\nTo: ${to}\n\n${text}`;
  }
  return `\n\nOn ${when}, ${from} wrote:\n${text.split("\n").map((l) => `> ${l}`).join("\n")}`;
}

export const forwardSubject = (s: string) => (/^fwd?:/i.test(s.trim()) ? s.trim() : `Fwd: ${s.trim()}`);

export type Draft = { to: string; cc: string; bcc: string; subject: string; body: string };

/**
 * Has anything been written in the draft? A reply or forward starts addressed, titled and quoting the original,
 * so only a change from how it started counts: an untouched reply closes without asking to delete it.
 */
export function draftEdited(now: Draft, start: Draft): boolean {
  return (Object.keys(now) as (keyof Draft)[]).some((k) => now[k].trim() !== start[k].trim());
}

/**
 * The line under an account in Settings: its name, and what Tern has of it as iOS lists an account's Mail, Calendars
 * (its calendar once allowed; mail works either way). Empty when there's nothing to say (no name, an older Tern), so
 * the row shows no blank line.
 */
export function accountSubtitle(a: Pick<Account, "name" | "calendar">) {
  const reach = !a.calendar ? "" : !a.calendar.granted ? "Mail · Calendar not allowed" : a.calendar.status === "error" ? "Mail · Calendar can't sync" : "Mail, Calendar";
  return [a.name?.trim(), reach].filter(Boolean).join(" · ");
}

/**
 * An address or host that may wrap at the large text sizes rather than end in "…": after its @ and its domain's dots,
 * so `sam.rivera@gmail.com` reads as `sam.rivera@` and `gmail.com`, the name before the @ kept whole. iOS breaks
 * nowhere inside one otherwise.
 */
export function wrapsAt(s: string) {
  const at = s.lastIndexOf("@");
  return s.slice(0, at + 1) + (at >= 0 ? "\u200B" : "") + s.slice(at + 1).replace(/\.(?=.)/g, ".\u200B");
}

/** The Unread filter's name to VoiceOver: a prominent button has no "Selected" of its own, so on is in its name. */
export const unreadLabel = (on: boolean) => (on ? "Unread Only, On" : "Unread Only");
