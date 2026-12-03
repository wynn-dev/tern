// Builds the iPhone app's over-the-air update for this commit: exports its JavaScript and assets, writes the
// manifest and signs it, into dist/phone-update, which scripts/embed.ts puts in the tern binary (see
// src/server/updates-phone.ts).
//
//   bun scripts/phone-update.ts [--out dist/phone-update] [--key private-key.pem]
//   bun scripts/phone-update.ts fingerprint     the app's runtime version: a hash of its native code
//   bun scripts/phone-update.ts commit-time     when mobile/ last changed, in ms: the update's date, and a build's
//
// The key is the TERN_UPDATES_KEY secret (its PEM text) or --key. Without one there's no update, and the release
// still ships: phones keep the code they have.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildManifest, sign, verify } from "../src/server/updates-phone";

const root = resolve(import.meta.dir, "..");
const mobile = join(root, "mobile");

function run(cmd: string[], cwd = mobile): string {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", env: process.env });
  if (!r.success) throw new Error(`${cmd.join(" ")} failed:\n${r.stderr.toString()}${r.stdout.toString()}`.trim());
  return r.stdout.toString();
}
const bunx = (...args: string[]) => run([process.execPath, "x", ...args]);

/** The runtime version expo-updates computes for the iOS app: the same one its build embeds. */
export const fingerprint = () => (JSON.parse(bunx("expo-updates", "runtimeversion:resolve", "--platform", "ios")) as { runtimeVersion: string }).runtimeVersion;

/** The time of the last commit that changed mobile/ (a full clone: `fetch-depth: 0`). */
export function commitTime(): Date {
  const iso = run(["git", "log", "-1", "--format=%cI", "--", "mobile"], root).trim();
  if (!iso) throw new Error("no commit changed mobile/: is this a shallow clone? Check out with fetch-depth: 0");
  return new Date(iso);
}

async function build(out: string, keyPem: string) {
  const exported = join(root, "dist/phone-export");
  rmSync(exported, { recursive: true, force: true });
  console.log("exporting the app's JavaScript for iOS…");
  bunx("expo", "export", "--platform", "ios", "--output-dir", exported);
  const meta = (await Bun.file(join(exported, "metadata.json")).json()) as {
    fileMetadata: { ios: { bundle: string; assets: { path: string; ext: string }[] } };
  };
  const read = async (p: string) => new Uint8Array(await Bun.file(join(exported, p)).arrayBuffer());
  const runtimeVersion = fingerprint();
  const { manifest, files } = buildManifest({
    runtimeVersion,
    createdAt: commitTime().toISOString(),
    bundle: await read(meta.fileMetadata.ios.bundle),
    assets: await Promise.all(meta.fileMetadata.ios.assets.map(async (a) => ({ bytes: await read(a.path), ext: a.ext }))),
    expoClient: JSON.parse(bunx("expo", "config", "--type", "public", "--json")),
  });
  const body = JSON.stringify(manifest);
  const signature = sign(body, keyPem);
  if (!verify(body, signature)) {
    throw new Error("the signing key doesn't match mobile/updates/certificate.pem: the app would refuse this update");
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "assets"), { recursive: true });
  writeFileSync(join(out, "manifest.json"), body);
  writeFileSync(join(out, "signature"), signature);
  for (const [key, bytes] of files) writeFileSync(join(out, "assets", key), bytes);
  rmSync(exported, { recursive: true, force: true });
  console.log(`${out}: update ${manifest.id} for runtime ${runtimeVersion}, ${readdirSync(join(out, "assets")).length} files, code of ${manifest.createdAt}`);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string", default: "dist/phone-update" }, key: { type: "string" } } });
  const cmd = positionals[0];
  if (cmd === "fingerprint") console.log(fingerprint());
  else if (cmd === "commit-time") console.log(commitTime().getTime());
  else if (cmd) throw new Error(`unknown command ${cmd}`);
  else {
    const key = values.key ? await Bun.file(values.key).text() : process.env.TERN_UPDATES_KEY;
    const out = resolve(root, values.out!);
    if (!key?.trim()) {
      rmSync(out, { recursive: true, force: true });
      const msg = "No TERN_UPDATES_KEY: this build carries no update for the iPhone app, and phones keep the code they have.";
      console.log(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : msg);
    } else {
      await build(out, key);
    }
  }
}
