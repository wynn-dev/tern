import { expect, test } from "bun:test";

test("a bank's return inside Tern: every page, fresh links, Tern's expiry", () => {
  const run = Bun.spawnSync(["bun", "test", "./test/money-bank-return.dom.tsx"], { cwd: `${import.meta.dir}/..`, stderr: "pipe", stdout: "pipe" });
  const out = run.stderr.toString() + run.stdout.toString();
  if (run.exitCode !== 0) console.error(out);
  expect(run.exitCode).toBe(0);
  expect(out).toMatch(/\b5 pass\b/);
}, 60_000);
