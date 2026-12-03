import type { Address, Attachment, Message } from "./db";

export type GmailPart = {
  partId?: string;
  mimeType: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
};

export type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  historyId?: string;
  internalDate?: string;
  payload?: GmailPart;
};

const MAX_TEXT = 200_000;
const MAX_HTML = 1_000_000;

export const b64url = {
  decode: (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
  encode: (s: string) => Buffer.from(s, "utf8").toString("base64url"),
};

/** Parse `"Ada Lovelace" <ada@example.com>, bob@example.com` into addresses; `;` separates them too. */
export function parseAddressList(v: string | undefined): Address[] {
  return splitAddressList(v).map(parseAddress).filter((a) => a.email);
}

/** The entries of a typed address list that aren't an email address, as typed. */
export function invalidAddresses(v: string | undefined): string[] {
  return splitAddressList(v).filter((s) => !EMAIL.test(parseAddress(s).email)).map((s) => s.trim());
}

export const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:".]+(\.[^\s@<>()[\]\\,;:".]+)+$/;

/** The entries of a typed address list, as typed: commas and semicolons inside quotes or <…> don't split. */
export function splitAddressList(v: string | undefined): string[] {
  if (!v) return [];
  const out: string[] = [];
  // split on commas and semicolons that are not inside quotes or angle brackets
  let depth = 0, quote = false, esc = false, cur = "";
  for (const ch of v) {
    // inside quotes a backslash escapes the next character: `"Bob \"B, Jr" <bob@x>` is one address
    if (esc) esc = false;
    else if (quote && ch === "\\") esc = true;
    else if (ch === '"') quote = !quote;
    else if (!quote && ch === "<") depth++;
    else if (!quote && ch === ">") depth--;
    if ((ch === "," || ch === ";") && !quote && depth === 0) {
      if (cur.trim()) out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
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

export const header = (p: GmailPart | undefined, name: string) =>
  p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

function walk(part: GmailPart, acc: { text: string[]; html: string[]; attachments: Attachment[] }) {
  const disposition = header(part, "Content-Disposition").toLowerCase();
  if (part.filename && (part.body?.attachmentId || disposition.startsWith("attachment"))) {
    acc.attachments.push({
      id: part.body?.attachmentId ?? part.partId ?? "",
      filename: part.filename,
      mimeType: part.mimeType,
      size: part.body?.size ?? 0,
    });
    return;
  }
  if (part.mimeType === "text/plain" && part.body?.data) acc.text.push(b64url.decode(part.body.data));
  else if (part.mimeType === "text/html" && part.body?.data) acc.html.push(b64url.decode(part.body.data));
  for (const p of part.parts ?? []) walk(p, acc);
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const decodeEntities = (s: string) =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

export function fromGmail(accountId: string, g: GmailMessage): Message {
  const acc = { text: [] as string[], html: [] as string[], attachments: [] as Attachment[] };
  if (g.payload) walk(g.payload, acc);
  const html = acc.html.join("\n").slice(0, MAX_HTML);
  const text = (acc.text.length ? acc.text.join("\n") : htmlToText(html)).slice(0, MAX_TEXT);
  const from = parseAddressList(header(g.payload, "From"))[0] ?? { name: "", email: "" };
  return {
    id: g.id,
    account_id: accountId,
    thread_id: g.threadId,
    internal_date: Number(g.internalDate ?? Date.now()),
    from_name: from.name,
    from_email: from.email,
    to: parseAddressList(header(g.payload, "To")),
    cc: parseAddressList(header(g.payload, "Cc")),
    subject: header(g.payload, "Subject"),
    snippet: decodeEntities(g.snippet ?? ""),
    text,
    html,
    labels: g.labelIds ?? [],
    message_id: header(g.payload, "Message-ID") || header(g.payload, "Message-Id"),
    references: header(g.payload, "References"),
    attachments: acc.attachments,
  };
}

export const formatAddress = (a: Address) => (a.name ? `${encodeWord(a.name)} <${a.email}>` : a.email);

/** RFC 2047 encode a header value when it isn't plain ASCII. */
function encodeWord(s: string) {
  return /^[\x20-\x7e]*$/.test(s) ? (/[",<>@]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s) : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`;
}

/** A file that goes out with a message. */
export type OutgoingFile = { filename: string; mimeType: string; data: Uint8Array };

export type Outgoing = {
  from: Address;
  to: Address[];
  cc?: Address[];
  bcc?: Address[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: OutgoingFile[];
};

/**
 * The message as RFC 822: text and HTML as multipart/alternative, inside multipart/mixed when files go with it.
 * Bcc stays in the headers: Gmail sends to it and takes it out of what the other recipients get.
 */
export function buildMime(m: Outgoing): string {
  const alt = `tern_alt_${crypto.randomUUID()}`;
  const files = m.attachments ?? [];
  const mixed = files.length ? `tern_mix_${crypto.randomUUID()}` : undefined;
  const headers = [
    `From: ${formatAddress(m.from)}`,
    m.to.length && `To: ${m.to.map(formatAddress).join(", ")}`,
    m.cc?.length && `Cc: ${m.cc.map(formatAddress).join(", ")}`,
    m.bcc?.length && `Bcc: ${m.bcc.map(formatAddress).join(", ")}`,
    `Subject: ${encodeWord(m.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    m.inReplyTo && `In-Reply-To: ${m.inReplyTo}`,
    (m.references || m.inReplyTo) && `References: ${[m.references, m.inReplyTo].filter(Boolean).join(" ")}`,
    "MIME-Version: 1.0",
    `Content-Type: ${mixed ? `multipart/mixed; boundary="${mixed}"` : `multipart/alternative; boundary="${alt}"`}`,
  ].filter((h): h is string => typeof h === "string");
  const body = [
    `--${alt}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(Buffer.from(m.text).toString("base64")),
    `--${alt}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(Buffer.from(m.html ?? textToHtml(m.text)).toString("base64")),
    `--${alt}--`,
  ];
  const lines = mixed
    ? [
        ...headers,
        "",
        `--${mixed}`,
        `Content-Type: multipart/alternative; boundary="${alt}"`,
        "",
        ...body,
        ...files.flatMap((f) => [
          `--${mixed}`,
          `Content-Type: ${safeType(f.mimeType)}; name="${asciiName(f.filename)}"`,
          `Content-Disposition: attachment; filename="${asciiName(f.filename)}"${/^[\x20-\x7e]*$/.test(f.filename) ? "" : `; filename*=UTF-8''${encodeURIComponent(f.filename)}`}`,
          "Content-Transfer-Encoding: base64",
          "",
          wrap(Buffer.from(f.data).toString("base64")),
        ]),
        `--${mixed}--`,
        "",
      ]
    : [...headers, "", ...body, ""];
  return lines.join("\r\n");
}

export const buildRaw = (m: Outgoing) => Buffer.from(buildMime(m)).toString("base64url");

const safeType = (t: string) => (/^[\w.+-]+\/[\w.+-]+$/.test(t) ? t : "application/octet-stream");
/** A filename as a quoted string: ASCII only (filename* carries the real one), no quotes or line breaks. */
const asciiName = (s: string) => s.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");

const wrap = (s: string) => s.replace(/.{76}/g, "$&\r\n");

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function textToHtml(text: string) {
  return `<div style="font-family: -apple-system, system-ui, sans-serif; font-size: 14px; line-height: 1.5">${escapeHtml(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin: 0 0 1em">${p.replace(/\n/g, "<br>")}</p>`)
    .join("")}</div>`;
}

/**
 * The plain-text part for a body written as HTML: the editor's lines (divs, br), lists with their bullets and
 * numbers, and links with where they go.
 */
export function composedText(html: string): string {
  let out = "";
  const lists: { ordered: boolean; n: number }[] = [];
  let link: { href: string; at: number } | null = null;
  const newline = () => {
    if (out && !out.endsWith("\n")) out += "\n";
  };
  const re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
  let skip = 0;
  for (let m; (m = re.exec(html)); ) {
    const [, close, rawTag, attrs, text] = m;
    if (text !== undefined) {
      if (!skip) out += decodeEntities(text.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")).replace(/[\r\n]+/g, " ");
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (tag === "style" || tag === "script") skip += close ? -1 : 1;
    else if (tag === "br") out += "\n";
    else if (tag === "div" || tag === "blockquote" || tag === "h1" || tag === "h2" || tag === "h3") newline();
    else if (tag === "p") {
      newline();
      if (close) out += "\n";
    } else if (tag === "ul" || tag === "ol") {
      newline();
      if (close) lists.pop();
      else lists.push({ ordered: tag === "ol", n: 0 });
    } else if (tag === "li" && !close) {
      newline();
      const l = lists.at(-1);
      out += "  ".repeat(Math.max(0, lists.length - 1)) + (l?.ordered ? `${++l.n}. ` : "- ");
    } else if (tag === "li") newline();
    else if (tag === "a" && !close) {
      const href = /href\s*=\s*"([^"]*)"/i.exec(attrs)?.[1];
      link = href ? { href: decodeEntities(href), at: out.length } : null;
    } else if (tag === "a" && link) {
      const label = out.slice(link.at).trim();
      if (label && label !== link.href && `mailto:${label}` !== link.href) out += ` (${link.href})`;
      link = null;
    }
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Where a message stands in a quote: "Wed, Dec 2, 2026 at 10:22 PM". */
const quoteDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })} at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
};

/** A received message's HTML, cut down to what can sit inside another message's body. */
function innerHtml(m: Pick<Message, "html" | "text">) {
  if (!m.html) return textToHtml(m.text);
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(m.html)?.[1] ?? m.html;
  return body.replace(/<(script|head|title|meta|link)[\s\S]*?(<\/\1>|>)/gi, "").replace(/<\/?(html|body)[^>]*>/gi, "");
}

const who = (m: Pick<Message, "from_name" | "from_email">) => (m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email);

/** The message a reply answers, quoted under it the way Gmail does, so Gmail and other clients fold it away. */
export function quoteFor(m: Message): { text: string; html: string } {
  const attr = `On ${quoteDate(m.internal_date)}, ${who(m)} wrote:`;
  return {
    text: `\n\n${attr}\n${m.text.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")}`,
    html: `<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">${escapeHtml(attr)}<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${innerHtml(m)}</blockquote></div>`,
  };
}

/** A forwarded message under the note you add, with who sent it to whom and when. */
export function forwardFor(m: Message): { text: string; html: string } {
  const rows: [string, string][] = [
    ["From", who(m)],
    ["Date", quoteDate(m.internal_date)],
    ["Subject", m.subject],
    ["To", m.to.map(formatPlain).join(", ")],
    ...(m.cc.length ? [["Cc", m.cc.map(formatPlain).join(", ")] as [string, string]] : []),
  ];
  return {
    text: `\n\n---------- Forwarded message ---------\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${m.text}`,
    html: `<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>${rows
      .map(([k, v]) => `${k}: ${escapeHtml(v)}<br>`)
      .join("")}</div><br><br>${innerHtml(m)}</div>`,
  };
}

/**
 * How a draft starts, as Drafts lists it: what you wrote, without the message it answers or carries. A reply's quote
 * (the "On … wrote:" line, which Gmail may wrap onto two, and the ">" lines under it) and a forward's message are cut,
 * so a reply with nothing written yet previews as empty rather than as the mail it quotes. `snippet` (Gmail's) stands
 * in for a draft with no text part, cut the same way.
 */
export function draftPreview(text: string, snippet = ""): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let cut = lines.findIndex((l) => /^-{5,} Forwarded message -{5,}$/.test(l.trim()));
  if (cut < 0) cut = lines.length;
  const end = cut;
  while (cut > 0 && (lines[cut - 1].startsWith(">") || !lines[cut - 1].trim())) cut--;
  // an "On … wrote:" line is the quote's only above a quote: your own last line can say it too
  const quoted = lines.slice(cut, end).some((l) => l.startsWith(">"));
  const wrote = /^On .+wrote:$/;
  if (quoted && cut > 0 && wrote.test(lines[cut - 1].trim())) cut--;
  else if (quoted && cut > 1 && /wrote:$/.test(lines[cut - 1].trim()) && wrote.test(`${lines[cut - 2].trim()} ${lines[cut - 1].trim()}`)) cut -= 2;
  // in a snippet, the quote's line is Gmail's: a date, then whom it quotes by address ("On Tue, 2 Dec … Bo <bo@x.io> wrote:")
  const own = text.trim() ? lines.slice(0, cut).join(" ") : snippet.replace(/\s*(On \S(?:(?!\sOn\s)[^<])*?\d(?:(?!\sOn\s)[^<])*?(<|&lt;)[^\s<>&]+@[^\s<>&]+(>|&gt;) wrote:|-{5,} Forwarded message -{5,}).*$/s, "");
  return own.replace(/\s+/g, " ").trim().slice(0, 140);
}

const formatPlain = (a: Address) => (a.name ? `${a.name} <${a.email}>` : a.email);

/** The body you wrote, as the HTML part: the editor's markup in a wrapper that sets a readable default font. */
export const bodyHtml = (html: string) => `<div dir="ltr" style="font-family: -apple-system, system-ui, sans-serif; font-size: 14px; line-height: 1.5">${html}</div>`;
