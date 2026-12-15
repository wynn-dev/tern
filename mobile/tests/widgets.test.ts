import { expect, test } from "bun:test";

test("widget lifecycle and routing with an isolated native bridge (tests/widgets.isolated.ts)", () => {
  const run = Bun.spawnSync([process.execPath, "test", "./tests/widgets.isolated.ts"], { cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) console.error(run.stderr.toString());
  expect(run.exitCode).toBe(0);
}, 60_000);
