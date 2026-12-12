import { expect, test } from "bun:test";

test("Money and Find in the Tern workspace", () => {
  const run = Bun.spawnSync(["bun", "test", "./test/web-money-workspace.dom.tsx"], { cwd: `${import.meta.dir}/..`, stderr: "pipe", stdout: "pipe" });
  const out = run.stderr.toString() + run.stdout.toString();
  if (run.exitCode !== 0) console.error(out);
  expect(run.exitCode).toBe(0);
  expect(out).toMatch(/\b[1-9]\d* pass\b/);
}, 60_000);
