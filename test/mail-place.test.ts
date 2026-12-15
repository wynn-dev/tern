import { expect, test } from "bun:test";

// a DOM test, so it runs in a bun of its own (see a11y.test.ts)
test("Mail comes back to where it was, never to a removed account (test/mail-place.dom.ts)", () => {
  const run = Bun.spawnSync(["bun", "test", "./test/mail-place.dom.ts"], { cwd: `${import.meta.dir}/..`, stderr: "pipe", stdout: "pipe" });
  const out = run.stderr.toString() + run.stdout.toString();
  if (run.exitCode !== 0) console.error(out);
  expect(run.exitCode).toBe(0);
  expect(out).toMatch(/\b2 pass\b/);
}, 60_000);
