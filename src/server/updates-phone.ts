import { createHash, createPublicKey, createSign, createVerify, randomBytes, X509Certificate } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
// the certificate the iPhone app ships with: an update whose signature it doesn't verify is never served
import certificate from "../../mobile/updates/certificate.pem" with { type: "text" };

/**
 * Over-the-air updates for the iPhone app, served to paired phones with the Expo Updates protocol
 * (https://docs.expo.dev/technical-specs/expo-updates-1/).
 *
 * The release workflow exports the app's JavaScript and assets for the commit it builds (scripts/phone-update.ts),
 * writes the update's manifest, and signs it with the key whose certificate is mobile/updates/certificate.pem. That
 * key lives only in the repository's secrets. The tern binary embeds the result, so a phone always gets the app code
 * of the Tern release it talks to. Asset URLs in the manifest are relative, so the one signed manifest works at
 * whatever address a phone reaches its Tern by.
 *
 * The phone (expo-updates) asks on launch, sending its runtime version: a fingerprint of the app's native code. Only
 * an update built for that same runtime is offered. It checks the signature and every file's hash, and launches the
 * update on the next start. If the update crashes before its first screen, the phone goes back to the code it had.
 */

/** The version of Tern's API that phones talk to. Bump it when an older app can no longer follow a change. */
export const API_VERSION = 1;

/** The key id and algorithm the app's config (mobile/app.config.ts, codeSigningMetadata) expects. */
export const KEY_ID = "main";
export const ALG = "rsa-v1_5-sha256";

export type ManifestAsset = { hash: string; key: string; contentType: string; fileExtension?: string; url: string };
export type Manifest = {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  launchAsset: ManifestAsset;
  assets: ManifestAsset[];
  metadata: Record<string, string>;
  extra: { expoClient?: Record<string, unknown> };
};

/** An update ready to serve: the manifest exactly as signed, its signature, and where each file is. */
export type PhoneUpdate = { body: string; signature: string; manifest: Manifest; files: Map<string, { path: string; contentType: string }> };

/** SHA-256, base64url without padding: what the protocol's `hash` fields hold. */
export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("base64url");
const md5 = (data: Uint8Array) => createHash("md5").update(data).digest("hex");

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", json: "application/json",
};

/**
 * The manifest for an exported bundle and its assets. Its id comes from what it contains, so the same code built
 * twice is the same update and phones don't fetch it again. `createdAt` is when the app's code last changed (its last
 * commit): phones take the newest of what they have, and a TestFlight build's own code is dated the same way.
 */
export function buildManifest(o: {
  runtimeVersion: string;
  createdAt: string;
  bundle: Uint8Array;
  assets: { bytes: Uint8Array; ext: string }[];
  expoClient: Record<string, unknown>;
}): { manifest: Manifest; files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const entry = (bytes: Uint8Array, ext: string | null): ManifestAsset => {
    const key = md5(bytes);
    files.set(key, bytes);
    return {
      hash: sha256(bytes),
      key,
      contentType: ext === null ? "application/javascript" : (CONTENT_TYPES[ext] ?? "application/octet-stream"),
      ...(ext !== null && { fileExtension: `.${ext}` }),
      // relative to the update URL (…/api/app/update), whatever address the phone uses
      url: `assets/${key}`,
    };
  };
  const launchAsset = entry(o.bundle, null);
  const seen = new Set([launchAsset.key]);
  const assets: ManifestAsset[] = [];
  for (const a of o.assets) {
    const e = entry(a.bytes, a.ext);
    if (!seen.has(e.key)) assets.push(e), seen.add(e.key);
  }
  assets.sort((a, b) => a.key.localeCompare(b.key));
  const digest = createHash("sha256")
    .update([o.runtimeVersion, o.createdAt, launchAsset.hash, ...assets.map((a) => a.hash)].join("\n"))
    .digest("hex");
  // a UUID (version 8, custom) from the digest
  const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-${((parseInt(digest[16], 16) & 3) | 8).toString(16)}${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  return {
    manifest: { id, createdAt: o.createdAt, runtimeVersion: o.runtimeVersion, launchAsset, assets, metadata: {}, extra: { expoClient: o.expoClient } },
    files,
  };
}

/** The `expo-signature` header for this exact body, signed with the update key (RSA, SHA-256). */
export function sign(body: string, privateKeyPem: string): string {
  const sig = createSign("RSA-SHA256").update(body, "utf8").sign(privateKeyPem, "base64");
  return `sig="${sig}", keyid="${KEY_ID}", alg="${ALG}"`;
}

/**
 * Would the app accept this body with this signature? The same check the phone makes: the signature over the exact
 * bytes, by the key in the app's certificate, with the key id the app expects.
 */
export function verify(body: string, signatureHeader: string, certPem: string = certificate): boolean {
  const fields = Object.fromEntries([...signatureHeader.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  if (!fields.sig || fields.keyid !== KEY_ID) return false;
  try {
    const key = createPublicKey(new X509Certificate(certPem).publicKey.export({ type: "spki", format: "pem" }));
    return createVerify("RSA-SHA256").update(body, "utf8").verify(key, fields.sig, "base64");
  } catch {
    return false;
  }
}

/**
 * Reads an update as scripts/phone-update.ts writes it (manifest.json, signature, assets/<key>), from a map of its
 * files' relative paths to where they are: on disk, or embedded in the binary. Null, and why, when there's none, or
 * when it isn't one the app would accept (a signature that doesn't verify, a file that doesn't match its hash): then
 * phones are told there's no update and keep the code they have.
 */
export async function loadUpdate(files: Record<string, string>, certPem: string = certificate): Promise<{ update: PhoneUpdate | null; problem: string | null }> {
  const none = (problem: string | null) => ({ update: null, problem });
  if (!files["manifest.json"]) return none(null);
  if (!files["signature"]) return none("it isn't signed");
  const body = await Bun.file(files["manifest.json"]).text();
  const signature = (await Bun.file(files["signature"]).text()).trim();
  if (!verify(body, signature, certPem)) return none("its signature doesn't match the app's certificate");
  let manifest: Manifest;
  try {
    manifest = JSON.parse(body) as Manifest;
  } catch {
    return none("its manifest isn't JSON");
  }
  if (!manifest.runtimeVersion || !manifest.launchAsset) return none("its manifest is incomplete");
  const byKey = new Map<string, { path: string; contentType: string }>();
  for (const a of [manifest.launchAsset, ...(manifest.assets ?? [])]) {
    const path = files[`assets/${a.key}`];
    if (!path) return none(`a file is missing (${a.key})`);
    if (sha256(new Uint8Array(await Bun.file(path).arrayBuffer())) !== a.hash) return none(`a file doesn't match its hash (${a.key})`);
    byKey.set(a.key, { path, contentType: a.contentType });
  }
  return { update: { body, signature, manifest, files: byKey }, problem: null };
}

/** The files of an update folder on disk (dist/phone-update when running from source), as loadUpdate takes them. */
export function filesIn(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(dir)) return out;
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p)] = p;
    }
  };
  walk(dir);
  return out;
}

export const DEV_DIR = resolve(import.meta.dir, "../../dist/phone-update");

const PROTOCOL = { "expo-protocol-version": "1", "expo-sfv-version": "0", "cache-control": "private, max-age=0" };

/**
 * The answer to a phone's update request (GET /api/app/update). No update (204) unless there's one for the runtime
 * the phone runs: an update built for other native code could crash it, so it never gets one.
 */
export function manifestResponse(update: PhoneUpdate | null, req: Request): Response {
  const runtime = req.headers.get("expo-runtime-version");
  const platform = req.headers.get("expo-platform");
  if (!update || platform !== "ios" || !runtime || runtime !== update.manifest.runtimeVersion) {
    return new Response(null, { status: 204, headers: PROTOCOL });
  }
  const boundary = `tern-${randomBytes(12).toString("hex")}`;
  const part = (name: string, body: string, extra: Record<string, string> = {}) =>
    [
      `--${boundary}`,
      `content-type: application/json; charset=utf-8`,
      `content-disposition: form-data; name="${name}"`,
      ...Object.entries(extra).map(([k, v]) => `${k}: ${v}`),
      "",
      body,
    ].join("\r\n");
  const multipart = [part("manifest", update.body, { "expo-signature": update.signature }), part("extensions", JSON.stringify({ assetRequestHeaders: {} })), `--${boundary}--`, ""].join("\r\n");
  return new Response(multipart, { headers: { ...PROTOCOL, "content-type": `multipart/mixed; boundary=${boundary}` } });
}

/** One of the update's files (GET /api/app/assets/:key). They're named by their hash, so they never change. */
export function assetResponse(update: PhoneUpdate | null, key: string): Response {
  const f = update?.files.get(key);
  if (!f) return new Response("No such file", { status: 404 });
  return new Response(Bun.file(f.path), { headers: { "content-type": f.contentType, "cache-control": "private, max-age=31536000, immutable" } });
}

/**
 * What GET /api/app tells a phone: the API version, so an app on older or newer code than this Tern can say so, and
 * the update this Tern offers (its runtime and id), so the app knows whether a restart or a new build would bring it.
 */
export const appInfo = (update: PhoneUpdate | null) => ({
  api: API_VERSION,
  update: update ? { id: update.manifest.id, runtimeVersion: update.manifest.runtimeVersion, createdAt: update.manifest.createdAt } : null,
});
