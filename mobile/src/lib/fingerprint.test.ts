// The app's fingerprint is its runtime version: TestFlight builds run only when it changes (scripts/testflight.ts),
// and everything else reaches phones as an over-the-air update. So whatever ends up in the native build must be in it.
// Needs mobile/'s packages installed (CI's test job does).
import { expect, test } from "bun:test";
import { createFingerprintAsync } from "expo/fingerprint";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import appConfig from "../../app.config";

const root = join(import.meta.dir, "../..");
const fingerprint = createFingerprintAsync(root);
const hashedFiles = async () => (await fingerprint).sources.flatMap((s) => (s.type === "file" ? [s.filePath] : []));

test("the update certificate is part of the fingerprint, so a new one ships in a TestFlight build", async () => {
  expect(await hashedFiles()).toContain("updates/certificate.pem");
}, 60_000);

test("the widget extension's Swift and assets ship with a new runtime", async () => {
  expect((await fingerprint).sources.some((source) => source.type === "dir" && source.filePath === "widgets" && source.hash)).toBe(true);
}, 60_000);

test("the app's own config plugins are part of the fingerprint, so a change to one ships in a TestFlight build", async () => {
  const plugins = readdirSync(join(root, "plugins")).map((f) => `plugins/${f}`);
  expect(plugins.length).toBeGreaterThan(0);
  const hashed = await hashedFiles();
  for (const p of plugins) expect(hashed).toContain(p);
}, 60_000);

test("app.config.ts has no inline config plugins: the fingerprint can't see a function's body, so they go in plugins/", () => {
  // a plugin applied in app.config.ts leaves its mods on the config it exports; one listed in `plugins` doesn't
  expect(Object.keys(appConfig)).not.toContain("mods");
  for (const p of appConfig.plugins ?? []) {
    const name = Array.isArray(p) ? p[0] : p;
    expect(typeof name).toBe("string");
  }
});

test("the app's own native modules are part of the fingerprint, so a change to one ships in a TestFlight build", async () => {
  const hashed = (await fingerprint).sources.flatMap((s) => (s.type === "dir" || s.type === "file" ? [s.filePath] : []));
  for (const m of readdirSync(join(root, "modules"))) expect(hashed.some((p) => p === `modules/${m}` || p.startsWith(`modules/${m}/`))).toBe(true);
}, 60_000);
