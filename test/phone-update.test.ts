// The iPhone app's over-the-air updates (src/server/updates-phone.ts): the manifest CI signs, the checks the phone
// makes on it (mirrored here, and refused before serving), and what paired and unpaired phones get.
import { beforeAll, expect, test } from "bun:test";
import { X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "tern-phone-update-"));
process.env.TERN_HOME = dir;
const db = await import("../src/server/db");
const { createApp } = await import("../src/server/app");
const devices = await import("../src/server/devices");
const u = await import("../src/server/updates-phone");
const { APP_API, updatesOverride } = await import("../mobile/src/lib/compat");

/** A throwaway signing key and its self-signed certificate, made as expo-updates' codesigning:generate makes them. */
function keyAndCert(name: string) {
  const d = join(dir, name);
  mkdirSync(d);
  const r = Bun.spawnSync(
    ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(d, "key.pem"), "-out", join(d, "cert.pem"), "-days", "2", "-subj", "/CN=Tern test", "-addext", "extendedKeyUsage=critical,codeSigning"],
    { stderr: "pipe" },
  );
  if (!r.success) throw new Error(r.stderr.toString());
  return { key: readFileSync(join(d, "key.pem"), "utf8"), cert: readFileSync(join(d, "cert.pem"), "utf8") };
}
const ours = keyAndCert("ours");
const theirs = keyAndCert("theirs");

const bundle = new TextEncoder().encode("console.log('the app, version 2')");
const icon = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const built = u.buildManifest({
  runtimeVersion: "rt-abc",
  createdAt: "2026-12-03T12:00:00.000Z",
  bundle,
  assets: [{ bytes: icon, ext: "png" }, { bytes: icon, ext: "png" }],
  expoClient: { name: "Tern", slug: "tern" },
});

/** Writes an update folder as scripts/phone-update.ts does, and returns its files as loadUpdate takes them. */
function writeUpdate(name: string, o: { body?: string; signature?: string | null; files?: Map<string, Uint8Array> } = {}) {
  const d = join(dir, name);
  mkdirSync(join(d, "assets"), { recursive: true });
  const body = o.body ?? JSON.stringify(built.manifest);
  writeFileSync(join(d, "manifest.json"), body);
  const signature = o.signature === undefined ? u.sign(body, ours.key) : o.signature;
  if (signature !== null) writeFileSync(join(d, "signature"), signature);
  for (const [k, bytes] of o.files ?? built.files) writeFileSync(join(d, "assets", k), bytes);
  return u.filesIn(d);
}

beforeAll(() => db.openDb(join(dir, "t.db")));

test("the manifest: relative asset URLs, the protocol's hashes, and an id that follows the contents", () => {
  const m = built.manifest;
  expect(m.runtimeVersion).toBe("rt-abc");
  expect(m.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(m.launchAsset).toMatchObject({ contentType: "application/javascript", url: `assets/${m.launchAsset.key}`, hash: u.sha256(bundle) });
  expect(m.launchAsset.hash).not.toContain("=");
  // the same file twice is one asset
  expect(m.assets).toEqual([{ key: m.assets[0].key, hash: u.sha256(icon), contentType: "image/png", fileExtension: ".png", url: `assets/${m.assets[0].key}` }]);
  // the same code built again is the same update; any change makes a new one
  const again = u.buildManifest({ runtimeVersion: "rt-abc", createdAt: m.createdAt, bundle, assets: [{ bytes: icon, ext: "png" }], expoClient: {} });
  expect(again.manifest.id).toBe(m.id);
  const changed = u.buildManifest({ runtimeVersion: "rt-abc", createdAt: m.createdAt, bundle: new TextEncoder().encode("console.log(3)"), assets: [], expoClient: {} });
  expect(changed.manifest.id).not.toBe(m.id);
});

test("a signed manifest verifies; tampered with, unsigned, or signed by another key, it doesn't", () => {
  const body = JSON.stringify(built.manifest);
  const sig = u.sign(body, ours.key);
  expect(sig).toMatch(/^sig="[A-Za-z0-9+/=]+", keyid="main", alg="rsa-v1_5-sha256"$/);
  expect(u.verify(body, sig, ours.cert)).toBe(true);

  // pointing the app at other code: a different launch asset hash
  const tampered = body.replace(built.manifest.launchAsset.hash, u.sha256("evil()"));
  expect(tampered).not.toBe(body);
  expect(u.verify(tampered, sig, ours.cert)).toBe(false);
  // a single byte
  expect(u.verify(body + " ", sig, ours.cert)).toBe(false);
  // unsigned, or a garbled signature
  expect(u.verify(body, "", ours.cert)).toBe(false);
  expect(u.verify(body, 'sig="AAAA", keyid="main"', ours.cert)).toBe(false);
  // another key's signature, even with the right key id
  expect(u.verify(body, u.sign(body, theirs.key), ours.cert)).toBe(false);
  // the right signature under a key id the app doesn't expect
  expect(u.verify(body, sig.replace('keyid="main"', 'keyid="other"'), ours.cert)).toBe(false);
  // and the certificate the app ships refuses anything signed with a key made here
  expect(u.verify(body, sig)).toBe(false);
});

test("Tern only offers an update the app would accept", async () => {
  expect((await u.loadUpdate(writeUpdate("good"), ours.cert)).update?.manifest.id).toBe(built.manifest.id);
  expect(await u.loadUpdate({}, ours.cert)).toEqual({ update: null, problem: null });
  expect((await u.loadUpdate(writeUpdate("unsigned", { signature: null }), ours.cert)).problem).toBe("it isn't signed");
  const body = JSON.stringify(built.manifest).replace('"rt-abc"', '"rt-other"');
  expect((await u.loadUpdate(writeUpdate("tampered", { body, signature: u.sign(JSON.stringify(built.manifest), ours.key) }), ours.cert)).problem).toBe(
    "its signature doesn't match the app's certificate",
  );
  expect((await u.loadUpdate(writeUpdate("theirs", { signature: u.sign(JSON.stringify(built.manifest), theirs.key) }), ours.cert)).update).toBeNull();
  // a bundle cut off halfway: the phone would refuse it too (its hash is in the signed manifest)
  const cut = new Map(built.files);
  cut.set(built.manifest.launchAsset.key, bundle.slice(0, bundle.length / 2));
  expect((await u.loadUpdate(writeUpdate("cut", { files: cut }), ours.cert)).problem).toBe(`a file doesn't match its hash (${built.manifest.launchAsset.key})`);
  const missing = new Map(built.files);
  missing.delete(built.manifest.assets[0].key);
  expect((await u.loadUpdate(writeUpdate("missing", { files: missing }), ours.cert)).problem).toContain("a file is missing");
});

const ask = (headers: Record<string, string>) => new Request("http://tern/api/app/update", { headers });
const PHONE_HEADERS = { "expo-platform": "ios", "expo-runtime-version": "rt-abc", "expo-protocol-version": "1" };

test("a phone gets the signed manifest only for the runtime it runs; otherwise no update", async () => {
  const { update } = await u.loadUpdate(writeUpdate("serve"), ours.cert);
  const res = u.manifestResponse(update, ask(PHONE_HEADERS));
  expect(res.status).toBe(200);
  expect(res.headers.get("expo-protocol-version")).toBe("1");
  const boundary = /boundary=(\S+)/.exec(res.headers.get("content-type")!)![1];
  const text = await res.text();
  const [, manifestPart, extensionsPart] = text.split(`--${boundary}`);
  const [head, body] = manifestPart.split("\r\n\r\n");
  expect(head).toContain('content-disposition: form-data; name="manifest"');
  const signature = /expo-signature: (.*)/.exec(head)![1];
  // the exact bytes signed, and their signature, reach the phone
  expect(body.replace(/\r\n$/, "")).toBe(update!.body);
  expect(u.verify(body.replace(/\r\n$/, ""), signature, ours.cert)).toBe(true);
  expect(extensionsPart).toContain('name="extensions"');
  expect(text.endsWith(`--${boundary}--\r\n`)).toBe(true);

  // built for other native code: an update could crash this phone, so it gets none
  for (const h of [{ ...PHONE_HEADERS, "expo-runtime-version": "rt-older" }, { ...PHONE_HEADERS, "expo-runtime-version": "" }, { "expo-platform": "ios" }, { ...PHONE_HEADERS, "expo-platform": "android" }]) {
    const none = u.manifestResponse(update, ask(h));
    expect(none.status).toBe(204);
    expect(none.headers.get("expo-protocol-version")).toBe("1");
  }
  expect(u.manifestResponse(null, ask(PHONE_HEADERS)).status).toBe(204);
});

test("its files, by key", async () => {
  const { update } = await u.loadUpdate(writeUpdate("files"), ours.cert);
  const res = u.assetResponse(update, built.manifest.launchAsset.key);
  expect(res.status).toBe(200);
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(bundle);
  expect(res.headers.get("content-type")).toBe("application/javascript");
  expect(u.assetResponse(update, "nope").status).toBe(404);
  expect(u.assetResponse(null, built.manifest.launchAsset.key).status).toBe(404);
});

test("over HTTP: only paired phones get in, and an update signed with another key is never served", async () => {
  // signed with a key made here, not the one whose certificate the app ships: Tern refuses to offer it
  const app = createApp({ demo: true, phoneUpdate: writeUpdate("http") });
  const PHONE = { requestIP: () => ({ address: "100.101.102.103", family: "IPv4", port: 50000 }) };
  const LOCAL = { requestIP: () => ({ address: "127.0.0.1", family: "IPv4", port: 50000 }) };
  const get = (path: string, env: object, headers: Record<string, string> = {}) => app.request(path, { headers }, env);

  expect((await get("/api/app/update", PHONE, PHONE_HEADERS)).status).toBe(401);
  expect((await get(`/api/app/assets/${built.manifest.launchAsset.key}`, PHONE)).status).toBe(401);
  expect((await get("/api/app", PHONE)).status).toBe(401);
  expect((await get("/api/app/update", PHONE, { ...PHONE_HEADERS, authorization: "Bearer made-up" })).status).toBe(401);

  devices.resetPairing();
  const { code } = (await (await app.request("/api/devices/pair", { method: "POST", headers: { "x-tern": "1" } }, LOCAL)).json()) as { code: string };
  const paired = await app.request("/api/pair", { method: "POST", headers: { "x-tern": "1", "content-type": "application/json" }, body: JSON.stringify({ code, name: "iPhone" }) }, PHONE);
  const { token } = (await paired.json()) as { token: string };
  const auth = { authorization: `Bearer ${token}` };

  const res = await get("/api/app/update", PHONE, { ...PHONE_HEADERS, ...auth });
  expect(res.status).toBe(204);
  expect((await get(`/api/app/assets/${built.manifest.launchAsset.key}`, PHONE, auth)).status).toBe(404);
  expect(await (await get("/api/app", PHONE, auth)).json()).toEqual({ api: u.API_VERSION, update: null });

  // what expo-updates sends (the app's updatesOverride): the token's hash, which opens the update files and nothing else
  const updates = updatesOverride({ server: "http://100.101.102.103:7420", token, deviceId: null })!.requestHeaders;
  expect(JSON.stringify(updates)).not.toContain(token);
  expect((await get("/api/app/update", PHONE, { ...PHONE_HEADERS, ...updates })).status).toBe(204);
  expect((await get(`/api/app/assets/${built.manifest.launchAsset.key}`, PHONE, updates)).status).toBe(404);
  for (const path of ["/api/app", "/api/accounts", "/api/devices", "/api/app/update/x"]) expect((await get(path, PHONE, updates)).status).toBe(401);
  const wrong = { "tern-update-key": "0".repeat(64) };
  expect((await get("/api/app/update", PHONE, { ...PHONE_HEADERS, ...wrong })).status).toBe(401);
  expect((await get("/api/app/update", PHONE, { ...PHONE_HEADERS, "tern-update-key": token })).status).toBe(401);
  // unpaired on the computer: the key stops working with the token
  const id = db.listDevices().find((d) => d.name === "iPhone")!.id;
  devices.revoke(id);
  expect((await get("/api/app/update", PHONE, { ...PHONE_HEADERS, ...updates })).status).toBe(401);
});

test("the app's code and Tern's API move together", () => {
  // the phone runs the code of the Tern it talks to: bump both when an older app can't follow a change
  expect(APP_API).toBe(u.API_VERSION);
});

test("the certificate the app ships is a code-signing certificate with no private key beside it", () => {
  const pem = readFileSync(join(import.meta.dir, "../mobile/updates/certificate.pem"), "utf8");
  expect(pem).toContain("BEGIN CERTIFICATE");
  expect(pem).not.toContain("PRIVATE KEY");
  const cert = new X509Certificate(pem);
  expect(cert.keyUsage ?? []).toContain("1.3.6.1.5.5.7.3.3");
  expect(new Date(cert.validTo).getFullYear()).toBeGreaterThan(2050);
});
