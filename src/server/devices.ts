import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { type Config, publicUrl, serveAddress } from "./config";
import { randomId } from "./crypto";
import * as db from "./db";

/**
 * Phones (and anything else off this machine) reach Tern with a device token,
 * sent as `Authorization: Bearer <token>`. A device gets one by trading a
 * one-time pairing code that Settings shows in a QR:
 *
 *   tern://pair?url=<base URL>&url=<another>…&code=<code>
 *   POST /api/pair {code, name} → {token, deviceId}
 *
 * Only a token's SHA-256 is stored; tokens are 32 random bytes, so a fast hash is enough.
 */

export const CODE_TTL = 10 * 60_000;
/** Wrong codes, from any address, before the code on screen stops working. */
const CODE_TRIES = 5;
/** Pairing attempts per address per minute. */
const RATE = 5;

// no 0/O, 1/I/L: easy to read off a screen and type
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** `via`: the name a signed-in browser showed the code at, which the phone may pair at too (see `pairingHost`). */
type AllowMoney = (id: string) => boolean;
let pending: { code: string; expires: number; misses: number; via: string | null; allowMoney?: AllowMoney } | null = null;
const attempts = new Map<string, number[]>();

const hash = (token: string) => createHash("sha256").update(token).digest();
const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** A fresh pairing code; it replaces the one before it. */
export function newCode(now = Date.now(), via: string | null = null, allowMoney?: AllowMoney) {
  const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  pending = { code, expires: now + CODE_TTL, misses: 0, via, allowMoney };
  return pending;
}

export class PairError extends Error {
  constructor(public status: 401 | 403 | 429, message: string) {
    super(message);
  }
}

/** Trade the pairing code for a device token. Throws PairError on a wrong, used or expired code, or too many tries. */
export function pair(code: unknown, name: unknown, from: string, now = Date.now(), protectedRoute = false) {
  for (const [k, ts] of attempts) if (now - ts[ts.length - 1] >= 60_000) attempts.delete(k);
  const recent = (attempts.get(from) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  attempts.set(from, recent);
  if (recent.length > RATE) throw new PairError(429, "Too many tries. Wait a minute and scan again.");

  const p = pending;
  const typed = typeof code === "string" ? code.trim().toUpperCase().replace(/[\s-]/g, "") : "";
  if (!p || now > p.expires) throw new PairError(401, "This pairing code expired. Show a new one in Tern's Settings.");
  if (!same(typed, p.code)) {
    if (++p.misses >= CODE_TRIES) pending = null;
    throw new PairError(401, "Wrong pairing code.");
  }
  if (p.allowMoney && !protectedRoute) throw new PairError(403, "Pair over Tailscale or HTTPS to include Money.");
  pending = null;
  const token = randomId(32);
  const id = randomId(8);
  const label = (typeof name === "string" && name.trim().slice(0, 80)) || "Phone";
  db.getDb().transaction(() => {
    db.createDevice({ id, name: label, tokenHash: hash(token).toString("hex"), now });
    if (p.allowMoney && !p.allowMoney(id)) throw new PairError(403, "Couldn’t include Money. Start pairing again in Settings › Phone.");
  })();
  return { token, deviceId: id };
}

/** The device a bearer token belongs to, or null. Compares every stored hash in constant time. */
export function deviceFor(token: string, now = Date.now()) {
  const h = hash(token);
  let found: db.Device | null = null;
  for (const d of db.listDevices()) if (timingSafeEqual(h, Buffer.from(d.token_hash, "hex"))) found = d;
  // last seen to the minute is plenty, and spares a write on every request
  if (found && now - found.last_seen > 60_000) db.touchDevice(found.id, now);
  return found;
}

/**
 * The device an iPhone app update key belongs to, or null. The key is the device token's SHA-256 (hex), which is
 * what Tern stores: the app hands it to expo-updates, which keeps it where the phone's backups reach, so it opens
 * only the app's update files (the app's own code), never mail. Compared in constant time, like a token.
 */
export function deviceForUpdateKey(key: string) {
  if (!/^[0-9a-f]{64}$/.test(key)) return null;
  const k = Buffer.from(key, "hex");
  let found: db.Device | null = null;
  for (const d of db.listDevices()) if (timingSafeEqual(k, Buffer.from(d.token_hash, "hex"))) found = d;
  return found;
}

const onRevoke = new Map<string, Set<() => void>>();
/** Call `fn` when this device is revoked (to end its live-events stream); returns the undo. */
export function whenRevoked(id: string, fn: () => void) {
  const set = onRevoke.get(id) ?? new Set();
  onRevoke.set(id, set.add(fn));
  return () => void set.delete(fn);
}

/** Unpair a device: its token stops working at once, open streams included. False when there was none. */
export function revoke(id: string) {
  if (!db.deleteDevice(id)) return false;
  for (const fn of onRevoke.get(id) ?? []) fn();
  onRevoke.delete(id);
  return true;
}

/** For tests. */
export function resetPairing() {
  pending = null;
  attempts.clear();
}

type BunServer = { requestIP?: (r: Request) => { address: string } | null };
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
const bare = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/, "").replace(/%.*$/, "").toLowerCase();

let own: { ips: Set<string>; at: number } = { ips: new Set(), at: 0 };
/** Every address of this machine's own interfaces (loopback, LAN, Tailscale…). */
export function ownAddresses(): Set<string> {
  if (Date.now() - own.at > 30_000) {
    own = { ips: new Set(Object.values(networkInterfaces()).flatMap((l) => l ?? []).map((i) => bare(i.address))), at: Date.now() };
  }
  return own.ips;
}

/**
 * Is this request from this machine itself? It is when it comes from loopback or from one of this
 * machine's own addresses (Tern bound to its Tailscale address, opened in this machine's browser).
 * Behind a local proxy (`tailscale serve`, nginx…) everything arrives from 127.0.0.1, so a forwarded
 * request counts as remote. `env` is Bun's server; an in-process call with none (tests, app.request) counts as local.
 */
export function isLocal(req: Request, env: unknown): boolean {
  if (req.headers.has("x-forwarded-for") || req.headers.has("forwarded") || req.headers.has("x-real-ip")) return false;
  const server = env as BunServer | undefined;
  if (typeof server?.requestIP !== "function") return true;
  const ip = server.requestIP(req)?.address;
  return !!ip && (LOOPBACK.test(ip) || ownAddresses().has(bare(ip)));
}

/** Who's asking, for rate limiting: the peer's address, or behind a local proxy the address it forwards for. */
export function clientAddress(req: Request, env: unknown): string {
  const server = env as BunServer | undefined;
  const ip = typeof server?.requestIP === "function" ? server.requestIP(req)?.address : undefined;
  if (ip && !LOOPBACK.test(ip)) return ip;
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || ip || "local";
}

export const hostOf = (u: string) => {
  try {
    return bare(new URL(u).hostname.replace(/^\[|\]$/g, ""));
  } catch {
    return null;
  }
};

/** This machine's own names: `mymac` and `mymac.local`, as a browser on it might be pointed. */
const ownNames = () => {
  const n = hostname().toLowerCase();
  return [n, `${n.split(".")[0]}.local`];
};

/**
 * Was this request addressed to Tern by one of its own names? A page elsewhere whose name was re-pointed
 * at this machine (DNS rebinding) mustn't read mail or get a lasting token through the user's browser:
 * its Host is its own name, not localhost, this machine's name or addresses, the configured host or
 * public URL, or an address the QR advertises.
 */
export async function knownHost(req: Request, cfg: Config): Promise<boolean> {
  const h = hostOf(`http://${req.headers.get("host") ?? new URL(req.url).host}`);
  if (!h) return false;
  if (isLoopbackHost(h) || ownAddresses().has(h) || ownNames().includes(h)) return true;
  const names = [cfg.host, serveAddress()?.hostname, ...(cfg.publicUrl ? [hostOf(cfg.publicUrl)] : []), ...(await reachableUrls(cfg)).map(hostOf)];
  return names.some((n) => n && bare(n) === h);
}

/**
 * Was this request addressed to the name the code on screen was shown at by a signed-in password browser?
 * Behind `tailscale serve`, or opened by a LAN or short MagicDNS name, that's a name Tern can't know by
 * itself, yet the one sure to reach it. It's good while that code is: a rebinding page can't have shown it,
 * as it can't send the password session's SameSite=Strict cookie.
 */
export function pairingHost(req: Request, now = Date.now()): boolean {
  const via = pending && now <= pending.expires ? pending.via : null;
  return !!via && via === hostOf(`http://${req.headers.get("host") ?? new URL(req.url).host}`);
}

/**
 * The browser's own origin when it reached Tern by a name a phone could use too: its Origin names the very
 * Host it sent, and that's not loopback. Null otherwise.
 */
export function browserOrigin(req: Request): string | null {
  const o = URL.parse(req.headers.get("origin") ?? "");
  if (!o || (o.protocol !== "http:" && o.protocol !== "https:")) return null;
  if (o.host !== req.headers.get("host")?.toLowerCase()) return null;
  const h = hostOf(o.href);
  return h && !isLoopbackHost(h) ? o.origin : null;
}

// an address, not a name: `127.rebind.attacker.example` is a DNS name like any other
const isLoopbackHost = (h: string) => h === "localhost" || (isIP(h) !== 0 && LOOPBACK.test(h));
// Tailscale hands out 100.64.0.0/10
const isTailscale = (ip: string) => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);

type TailNode = { DNSName?: string; TailscaleIPs?: string[] };
type Tailnet = { Self?: TailNode; Peer?: Record<string, TailNode> };
const dnsName = (node?: TailNode) => typeof node?.DNSName === "string" ? node.DNSName.replace(/\.$/, "").toLowerCase() : undefined;
let tailnet: { data: Tailnet; at: number } | undefined;
let discovering: Promise<Tailnet> | undefined;

async function tailscaleStatus(): Promise<Tailnet> {
  if (tailnet && Date.now() - tailnet.at < 60_000) return tailnet.data;
  return discovering ??= discoverTailnet().finally(() => { discovering = undefined; });
}

async function discoverTailnet(): Promise<Tailnet> {
  tailnet = undefined;
  try {
    const child = Bun.spawn(["tailscale", "status", "--json"], { stdout: "pipe", stderr: "ignore", timeout: 1500 });
    const [out, exit] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    if (exit !== 0) return {};
    const data: Tailnet = JSON.parse(out) ?? {};
    if (dnsName(data.Self)) tailnet = { data, at: Date.now() };
    return data;
  } catch {
    return {};
  }
}

export function tailnetRoute(net: Tailnet, local: Set<string>, target: string, peer: string) {
  const { Self, Peer } = net;
  if (!Self?.TailscaleIPs?.some(address => local.has(address))) return false;
  if (target !== dnsName(Self) && !(Self.TailscaleIPs.includes(target) && local.has(target))) return false;
  return Self.TailscaleIPs.includes(peer) || Object.values(Peer ?? {}).some(node => node.TailscaleIPs?.includes(peer));
}

export const forwarded = (req: Request) => [...req.headers.keys()].some(key => key === "forwarded" || key === "x-real-ip" || key.startsWith("x-forwarded-"));

export function moneyPairingRoute(req: Request, env: unknown, cfg: Config) {
  return !!pending?.allowMoney && moneyTransport(req, env, cfg, tailscaleStatus, true);
}

export async function moneyTransport(req: Request, env: unknown, cfg: Config, getTailnet = tailscaleStatus, pairing = false) {
  const route = await moneyRoute(req, env, cfg, getTailnet, pairing);
  if (typeof route === "boolean") return route;
  let self = dnsName((await getTailnet()).Self);
  if (!self) self = dnsName((await getTailnet()).Self);
  return route.hostname === self;
}

export const moneyOrigin = (req: Request) => forwarded(req) ? `https://${req.headers.get("host")?.toLowerCase()}` : new URL(req.url).origin;

export async function personalLoginOrigin(req: Request, env: unknown, cfg: Config) {
  if (cfg.personal !== true || req.headers.has("authorization")) return null;
  return await moneyRoute(req, env, cfg) ? moneyOrigin(req) : null;
}

async function moneyRoute(req: Request, env: unknown, cfg: Config, getTailnet = tailscaleStatus, pairing = false) {
  const peer = (env as BunServer | undefined)?.requestIP?.(req)?.address;
  const host = req.headers.get("host")?.toLowerCase();
  if (!peer || !host || req.headers.get("x-tern") !== "1") return false;
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  if (forwarded(req)) {
    if (!LOOPBACK.test(peer) || req.headers.get("x-forwarded-proto") !== "https" ||
      (!pairing && !cfg.passwordHash && !req.headers.has("authorization"))) return false;
    if (origin && origin !== `https://${host}`) return false;
    const url = URL.parse(cfg.publicUrl ?? "");
    if (url) return url.protocol === "https:" && host === url.host;
    const serve = URL.parse(`https://${host}`);
    if (!serve || serve.host !== host || serve.port === "0" || !serve.hostname.endsWith(".ts.net")) return false;
    return serve;
  }
  const url = new URL(req.url);
  if (url.host !== host || (origin && origin !== url.origin)) return false;
  const target = hostOf(req.url);
  if (!target) return false;
  if (isLoopbackHost(target)) return LOOPBACK.test(peer);
  const ip = bare(peer);
  if (!isTailscale(ip) && !ip.startsWith("fd7a:115c:a1e0:")) return false;
  return tailnetRoute(await getTailnet(), ownAddresses(), target, ip);
}

export function moneyPairingUrl(value: string) {
  const url = new URL(value);
  return url.protocol === "https:" || (isIP(url.hostname) && isTailscale(url.hostname)) || url.hostname.endsWith(".ts.net");
}

/**
 * The addresses a phone could reach Tern at, best first: the public URL, the Tailscale name and
 * address, then the rest of this machine's network. Empty when Tern listens on localhost only.
 */
export async function reachableUrls(cfg: Config): Promise<string[]> {
  const urls: string[] = [];
  const pub = cfg.publicUrl ? hostOf(cfg.publicUrl) : null;
  if (pub && !isLoopbackHost(pub)) urls.push(publicUrl(cfg));
  const { hostname, port } = serveAddress() ?? { hostname: cfg.host, port: cfg.port };
  if (isLoopbackHost(hostname)) return urls;
  const any = hostname === "0.0.0.0" || hostname === "::";
  const ips = any
    ? Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((i) => i.family === "IPv4" && !i.internal).map((i) => i.address)
    : [hostname];
  ips.sort((a, b) => Number(isTailscale(b)) - Number(isTailscale(a)));
  const name = ips.some(isTailscale) ? dnsName((await tailscaleStatus()).Self) : null;
  const hosts = [...(name ? [name] : []), ...ips];
  for (const h of hosts) {
    const u = `http://${h.includes(":") ? `[${h}]` : h}:${port}`;
    if (!urls.includes(u)) urls.push(u);
  }
  return urls;
}

/** What the phone scans. */
export const pairingLink = (urls: string[], code: string) =>
  `tern://pair?${[...urls.map((u) => ["url", u]), ["code", code]].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
