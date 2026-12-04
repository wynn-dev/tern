/**
 * What Tern's Settings › Phone shows to pair a phone, as a QR code or as text to paste:
 *
 *   tern://pair?url=<server base URL>&url=<another address of it>…&code=<one-time code>
 *
 * The addresses are tried in order and the first that answers is kept (a Tailscale name, then its IP, then a LAN IP).
 * The code is 8 characters, good for 10 minutes and one use: POST /api/pair trades it for the device's own token.
 */
export type PairingOffer = { urls: string[]; code: string };

/** A server address as typed or scanned, cleaned to `http(s)://host[:port][/path]` with no trailing slash, or null. */
export function serverUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    // another scheme (mailto:, javascript:) isn't a server; host:port is
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return null;
    s = `http://${s}`;
  }
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname || u.username || u.password) return null;
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
}

/** A pairing code as typed: case and spaces don't matter. */
export const cleanCode = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();

/** Reads a scanned or pasted pairing link; null when it isn't one. */
export function parseOffer(text: string): PairingOffer | null {
  const s = text.trim();
  const m = /^tern:\/\/pair\/?\?(.*)$/i.exec(s);
  if (!m) return null;
  const params = new URLSearchParams(m[1]);
  const urls = [...new Set(params.getAll("url").map(serverUrl).filter((u): u is string => !!u))];
  const code = cleanCode(params.get("code") ?? "");
  if (!urls.length || !/^[A-Z0-9]{4,32}$/.test(code)) return null;
  return { urls, code };
}

/** Is this address the phone itself? The server lets those through without a token, as it does on the computer. */
export function isLoopback(url: string): boolean {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "::1" || /^127\./.test(h);
  } catch {
    return false;
  }
}

/**
 * A pairing link as the system hands it to the router: the whole `tern://pair?…` link, or its path (`/pair?…`,
 * `pair?…`). Null for anything else (a mailto:, a thread).
 */
export function offerFromPath(path: string): PairingOffer | null {
  const s = path.trim();
  return parseOffer(/^tern:/i.test(s) ? s : `tern://${s.replace(/^\/+/, "")}`);
}

/** Is `server` one of the offer's addresses: the computer this phone is already paired with? */
export const offersServer = (offer: PairingOffer, server: string) => offer.urls.includes(serverUrl(server) ?? server);

/**
 * What a pairing link does when it arrives. Unpaired, it opens the Pair screen (which asks before pairing). Paired,
 * the Pair screen is out of reach, so the link is held for the app to ask whether to switch computers, and the
 * screen you're on stays put. At launch the pairing isn't read from the Keychain yet: the link is held and still
 * routed, and the app drops what it held once it knows it isn't paired.
 */
export function routePairLink(path: string, at: { initial: boolean; paired: boolean }): { path: string | null; hold: PairingOffer | null } {
  const offer = offerFromPath(path);
  if (!offer) return { path, hold: null };
  if (at.initial) return { path, hold: offer };
  return at.paired ? { path: null, hold: offer } : { path, hold: null };
}

/**
 * A code typed for a server address: when the address is one of the last Tern's (kept as the pairing ended), every
 * address that Tern offered is tried, the typed one first, as a scanned code would: the Tailscale name may answer
 * where the Wi-Fi address doesn't. Null when the address isn't one.
 */
export function offerFor(address: string, code: string, last: string[]): PairingOffer | null {
  const server = serverUrl(address);
  const c = cleanCode(code);
  if (!server || !c) return null;
  return { urls: last.includes(server) ? [server, ...last.filter((u) => u !== server)] : [server], code: c };
}

/** What the Pair screen's address field starts with: the last Tern's first address, as typed (no http://). */
export const lastAddress = (last: string[]) => (last[0] ? last[0].replace(/^http:\/\//, "") : "");
