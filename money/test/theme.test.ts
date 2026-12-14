import { expect, test } from "bun:test"

// a DOM test, so it runs in a bun of its own (see theme.dom.tsx)
test("Money follows the theme Tern sends (test/theme.dom.tsx)", () => {
  const run = Bun.spawnSync(["bun", "test", "./test/theme.dom.tsx"], {
    cwd: `${import.meta.dir}/..`,
    stderr: "pipe",
    stdout: "pipe",
  })
  const out = run.stderr.toString() + run.stdout.toString()
  if (run.exitCode !== 0) console.error(out)
  expect(run.exitCode).toBe(0)
  expect(out).toMatch(/\b1 pass\b/)
}, 60_000)
