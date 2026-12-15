// go-place.isolated.ts mocks the router for its whole process, so it runs in a process of its own, started from here
// (an extra script in package.json would change the app's fingerprint).
import { expect, test } from "bun:test";

test("one tap between Mail, Calendar and Money, through Money's unsaved-changes question (tests/go-place.isolated.ts)", () => {
  const run = Bun.spawnSync([process.execPath, "test", "./tests/go-place.isolated.ts"], { cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) console.error(run.stderr.toString());
  expect(run.exitCode).toBe(0);
}, 60_000);
