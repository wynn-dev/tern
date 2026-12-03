// What the composer works out without a DOM: recipients, suggestions, the editor's HTML. Tested in test/compose.test.ts.
import { EMAIL, parseAddress, splitAddressList } from "../../server/mime";
import type { Address, Contact, SendInput } from "./api";
import type { ComposeDraft } from "./store";

/** One entry of a To, Cc or Bcc list, as a chip: who, and whether it's an address at all. */
export type Recipient = Address & { raw: string; valid: boolean };

export function recipients(list: string): Recipient[] {
  return splitAddressList(list).map((raw) => {
    const a = parseAddress(raw);
    return { ...a, raw: raw.trim(), valid: EMAIL.test(a.email) };
  });
}

/** An address as it goes in a list: a name with a comma or quote in it is quoted, so the list still splits right. */
export function formatRecipient(a: Address) {
  if (!a.name || a.name.toLowerCase() === a.email) return a.email;
  const name = /[",;<>@()[\]\\:]/.test(a.name) ? `"${a.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : a.name;
  return `${name} <${a.email}>`;
}

/** The list with `more` added after what's there, each address once. */
export function addRecipients(list: string, more: (Address | string)[]) {
  const have = recipients(list);
  const seen = new Set(have.filter((r) => r.valid).map((r) => r.email));
  const out = have.map((r) => (r.valid ? formatRecipient(r) : r.raw));
  for (const m of more) {
    const rs = typeof m === "string" ? recipients(m) : [{ ...m, raw: formatRecipient(m), valid: EMAIL.test(m.email) }];
    for (const r of rs) {
      if (r.valid && seen.has(r.email)) continue;
      if (r.valid) seen.add(r.email);
      out.push(r.valid ? formatRecipient(r) : r.raw);
    }
  }
  return out.join(", ");
}

export const removeRecipient = (list: string, i: number) =>
  recipients(list)
    .filter((_, j) => j !== i)
    .map((r) => (r.valid ? formatRecipient(r) : r.raw))
    .join(", ");

/**
 * The contacts that match what's typed, best first: a name or address that starts with it beats one that only
 * contains it, every word typed has to match, and among equals the one you write to more wins.
 */
export function suggest(contacts: Contact[], typed: string, exclude: Set<string>, n = 6): Contact[] {
  const words = typed.toLowerCase().trim().split(/[\s,;<>"]+/).filter(Boolean);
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

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text as the editor's lines: a div each, a blank one holding a <br>. */
export const textToEditor = (text: string) =>
  text
    .replace(/\s+$/, "")
    .split("\n")
    .map((l) => (l ? `<div>${esc(l)}</div>` : "<div><br></div>"))
    .join("");

/** An account's signature, under a blank line, marked so another account's can take its place. */
export const signatureHtml = (sig: string) =>
  sig.trim() ? `<div><br></div><div data-signature="">${sig.trim().split("\n").map(esc).join("<br>")}</div>` : "";

/** The body a composer opens with: what's written for you (an AI draft), then a blank line to write on, then the signature. */
export function initialBody(text: string, signature: string) {
  const body = text.trim() ? textToEditor(text) : "<div><br></div>";
  return body + signatureHtml(signature);
}

const ALLOWED = new Set(["B", "STRONG", "I", "EM", "U", "A", "UL", "OL", "LI", "BR", "DIV", "P", "BLOCKQUOTE"]);

/**
 * Pasted HTML cut down to what the composer writes: bold, italic, links, lists, lines. Everything else (styles,
 * classes, fonts, images, tables) goes, keeping its text, so a paste from a web page reads like the rest of the message.
 */
export function cleanPaste(html: string, doc: Document = document): string {
  const src = doc.createElement("template");
  src.innerHTML = html;
  const out = doc.createElement("div");
  const walk = (from: Node, to: Node) => {
    for (const n of [...from.childNodes]) {
      if (n.nodeType === 3) to.appendChild(doc.createTextNode(n.textContent ?? ""));
      else if (n.nodeType === 1) {
        const el = n as Element;
        if (/^(SCRIPT|STYLE|HEAD|TITLE|META|LINK|TEMPLATE)$/.test(el.tagName)) continue;
        if (ALLOWED.has(el.tagName)) {
          const tag = el.tagName === "P" ? "DIV" : el.tagName;
          const copy = doc.createElement(tag);
          const href = el.getAttribute("href");
          if (tag === "A" && href && /^(https?:|mailto:)/i.test(href)) copy.setAttribute("href", href);
          walk(el, copy);
          to.appendChild(copy);
          // paragraphs are apart by a blank line, as they read where they came from; the editor's lines have no margin
          if (el.tagName === "P" && el.nextElementSibling?.tagName === "P") {
            const gap = doc.createElement("div");
            gap.appendChild(doc.createElement("br"));
            to.appendChild(gap);
          }
        } else if (/^(TR|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|TABLE)$/.test(el.tagName)) {
          const block = doc.createElement("div");
          walk(el, block);
          to.appendChild(block);
        } else walk(el, to);
      }
    }
  };
  walk(src.content, out);
  return out.innerHTML;
}

/** The address a typed link goes to: a bare domain gets https://, an address gets mailto:. */
export function linkHref(typed: string) {
  const t = typed.trim();
  if (!t) return "";
  if (/^(https?:|mailto:)/i.test(t)) return t;
  if (EMAIL.test(t)) return `mailto:${t}`;
  return `https://${t}`;
}

export const bytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** Gmail's limit on what one message can carry. */
export const MAX_ATTACHMENTS = 25 * 1024 * 1024;

/**
 * What a draft sends, or saves to Drafts, from `accountId`: files still uploading (or that failed) aren't in it yet.
 * A draft from Gmail whose body hasn't been touched keeps Gmail's body, images and tables included.
 */
export const draftInput = (d: ComposeDraft, accountId: string): SendInput => {
  const files = (d.files ?? []).flatMap((f): NonNullable<SendInput["attachments"]> =>
    f.kind === "original" ? [{ message: f.message, id: f.id }] : f.upload ? [{ upload: f.upload }] : [],
  );
  const body = d.original ?? d;
  return {
    accountId, to: d.to, cc: d.cc || undefined, bcc: d.bcc || undefined, subject: d.subject, threadId: d.threadId,
    text: body.text, html: body.html, quote: d.quote, forward: d.forward, attachments: files.length ? files : undefined,
  };
};
