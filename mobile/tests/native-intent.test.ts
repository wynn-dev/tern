// native-intent.isolated.ts mocks the session and the router for its whole process, so it runs in a process of its own,
// started from here: an extra script in package.json would change the app's fingerprint and need a TestFlight build.
import { expect, test } from "bun:test";

test("links opened in the app show their place as it was left, once open sheets have closed (tests/native-intent.isolated.ts)", () => {
  const run = Bun.spawnSync([process.execPath, "test", "./tests/native-intent.isolated.ts"], { cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) console.error(run.stderr.toString());
  expect(run.exitCode).toBe(0);
}, 60_000);
