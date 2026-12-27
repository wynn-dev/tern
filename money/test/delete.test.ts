import { expect, test } from "bun:test"

// a DOM test, so it runs in a bun of its own (see delete.dom.tsx)
test("Delete and its Undo act only on what the dialog showed (test/delete.dom.tsx)", () => {
  const run = Bun.spawnSync(["bun", "test", "./test/delete.dom.tsx"], {
    cwd: `${import.meta.dir}/..`,
    stderr: "pipe",
    stdout: "pipe",
  })
  const out = run.stderr.toString() + run.stdout.toString()
  if (run.exitCode !== 0) console.error(out)
  expect(run.exitCode).toBe(0)
  expect(out).toMatch(/\b4 pass\b/)
}, 60_000)
