#!/usr/bin/env bun
/**
 * App Store Connect, through its API key: what the iOS workflow needs that xcodebuild doesn't do.
 *
 *   bun scripts/asc.ts bundle-id                  register the bundle id if it isn't yet
 *   bun scripts/asc.ts app                        print the app record's id, or fail saying how to create it
 *   bun scripts/asc.ts next-build <at-least>      print the next build number: above every build uploaded, and at least <at-least>
 *   bun scripts/asc.ts wait-build <build-number>  wait until TestFlight has processed that build
 *   bun scripts/asc.ts write-key <path>           write the key as a PEM file xcodebuild accepts (mode 600)
 *
 * Reads ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 (the .p8 file's text) and TERN_BUNDLE_ID (default dev.wynn.tern).
 * Never prints the key.
 */

import { chmodSync, writeFileSync } from "node:fs";

const API = "https://api.appstoreconnect.apple.com";

class AscError extends Error {}

/**
 * The key's base64 body, however the secret was pasted: with or without its BEGIN/END lines, on one line,
 * with CRLF or literal "\n" sequences in place of newlines.
 */
function p8Body(p8: string): string {
  return p8
    .replace(/\\r|\\n/g, "\n")
    .replace(/-----(BEGIN|END) [A-Z ]*PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
}

/**
 * The key as a strict PEM document: header, base64 in 64-character lines, footer, final newline. Xcode's
 * CryptoKit rejects anything looser (a secret pasted as one line, say) as invalidPEMDocument.
 */
export function p8Pem(p8: string): string {
  const body = p8Body(p8);
  if (!body || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw new AscError("ASC_KEY_P8 isn't a .p8 key: paste the whole AuthKey_….p8 file");
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
}

/** A JWT for the App Store Connect API (ES256, 20 minutes, the most Apple allows). */
export async function ascToken(keyId: string, issuerId: string, p8: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const der = Buffer.from(p8Body(p8), "base64");
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const input = `${b64({ alg: "ES256", kid: keyId, typ: "JWT" })}.${b64({ iss: issuerId, iat: now, exp: now + 20 * 60, aud: "appstoreconnect-v1" })}`;
  // WebCrypto signs ECDSA as raw r‖s, which is what JWS wants (not DER)
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input));
  return `${input}.${Buffer.from(sig).toString("base64url")}`;
}

/** The next CFBundleVersion: above the highest build App Store Connect has, and at least `atLeast` (the run number). */
export function nextBuildNumber(uploaded: string[], atLeast: number): number {
  const highest = Math.max(0, ...uploaded.map((v) => Number.parseInt(v, 10)).filter(Number.isFinite));
  return Math.max(highest + 1, atLeast);
}

type Doc<T> = { data: T; errors?: { status: string; code: string; title: string; detail?: string }[] };


function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new AscError(`${name} isn't set`);
  return v;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<Doc<T>> {
  const token = await ascToken(need("ASC_KEY_ID"), need("ASC_ISSUER_ID"), need("ASC_KEY_P8"));
  const res = await fetch(API + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const doc = (await res.json().catch(() => ({}))) as Doc<T>;
  if (!res.ok) {
    const e = doc.errors?.[0];
    const msg = e ? `${e.title}${e.detail ? `: ${e.detail}` : ""}` : res.statusText;
    if (res.status === 403 && /agreement/i.test(msg)) throw new AscError(`${msg}\nThe account holder has to accept the latest agreements in App Store Connect (Business).`);
    throw new AscError(`${method} ${path}: ${res.status} ${msg}`);
  }
  return doc;
}

const bundleId = () => process.env.TERN_BUNDLE_ID || "dev.wynn.tern";

async function findApp(): Promise<string | null> {
  const r = await call<{ id: string }[]>("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId())}&limit=1`);
  return r.data[0]?.id ?? null;
}

async function needApp(): Promise<string> {
  const id = await findApp();
  if (id) return id;
  throw new AscError(
    `There's no app for ${bundleId()} in App Store Connect yet. Create it once: App Store Connect › Apps › + › New App, ` +
      `platform iOS, name Tern, bundle ID ${bundleId()}, SKU tern.`,
  );
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
  async "write-key"([path]) {
    if (!path) throw new AscError("usage: bun scripts/asc.ts write-key <path>");
    // Bun.write ignores `mode` for a string, so the file would be 644/664: open it 600 from the start, and chmod in
    // case it was already there (open's mode only applies to a file it creates)
    writeFileSync(path, p8Pem(need("ASC_KEY_P8")), { mode: 0o600 });
    chmodSync(path, 0o600);
    console.log(`wrote the key to ${path}`);
  },
  async "bundle-id"() {
    const id = bundleId();
    const r = await call<{ id: string }[]>("GET", `/v1/bundleIds?filter[identifier]=${encodeURIComponent(id)}&filter[platform]=IOS&limit=5`);
    if (r.data.length) return console.log(`${id} is registered (${r.data[0].id})`);
    const made = await call<{ id: string }>("POST", "/v1/bundleIds", { data: { type: "bundleIds", attributes: { identifier: id, name: "Tern", platform: "IOS" } } });
    console.log(`registered ${id} (${made.data.id})`);
  },

  async app() {
    console.log(await needApp());
  },

  async "next-build"([atLeast]) {
    const app = await needApp();
    const r = await call<{ attributes: { version: string } }[]>("GET", `/v1/builds?filter[app]=${app}&sort=-uploadedDate&limit=200&fields[builds]=version`);
    console.log(nextBuildNumber(r.data.map((b) => b.attributes.version), Number(atLeast ?? 1)));
  },

  async "wait-build"([version]) {
    if (!version) throw new AscError("Which build number?");
    const app = await needApp();
    const deadline = Date.now() + 45 * 60_000;
    let last = "";
    while (Date.now() < deadline) {
      const r = await call<{ id: string; attributes: { processingState: string } }[]>(
        "GET",
        `/v1/builds?filter[app]=${app}&filter[version]=${encodeURIComponent(version)}&limit=1&fields[builds]=processingState`,
      );
      const state = r.data[0]?.attributes.processingState ?? "NOT_YET_LISTED";
      if (state !== last) console.log(`build ${version}: ${state}`);
      last = state;
      if (state === "VALID") return console.log(`build ${version} is ready in TestFlight`);
      if (state === "FAILED" || state === "INVALID") throw new AscError(`build ${version} failed processing (${state}); App Store Connect emails the reason`);
      await Bun.sleep(30_000);
    }
    throw new AscError(`build ${version} still ${last} after 45 minutes`);
  },
};

if (import.meta.main) {
  const [cmd, ...args] = process.argv.slice(2);
  const run = cmd ? commands[cmd] : undefined;
  if (!run) {
    console.error(`usage: bun scripts/asc.ts ${Object.keys(commands).join("|")} [args]`);
    process.exit(2);
  }
  try {
    await run(args);
  } catch (e) {
    console.error(e instanceof AscError ? e.message : e);
    process.exit(1);
  }
}
