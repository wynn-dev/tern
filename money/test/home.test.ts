import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

for (const from of ["root", "money"]) {
  for (const inherited of [false, true]) {
    test(`Money tests leave ${inherited ? "inherited" : "default"} homes untouched from ${from}`, () => {
      const outer = mkdtempSync(join(tmpdir(), "money-caller-"))
      try {
        const home = join(outer, "home")
        const paths = {
          FLORIN_HOME: join(outer, "florin"),
          TERN_HOME: join(outer, "tern"),
          XDG_DATA_HOME: join(outer, "data"),
          XDG_CONFIG_HOME: join(outer, "config"),
        }
        const dirs = [join(home, ".florin"), ...Object.values(paths)]
        for (const dir of dirs) {
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, "sentinel"), "untouched")
        }
        const cwd = resolve(import.meta.dir, from === "root" ? "../.." : "..")
        for (const file of ["reports-transfers.test.ts", "home.probe.ts"]) {
          const run = Bun.spawnSync([process.execPath, "test", join(import.meta.dir, file)], {
            cwd,
            env: { HOME: home, TMPDIR: tmpdir(), CALLER_DIR: outer, ...(inherited && paths) },
          })
          for (const dir of dirs) {
            expect(readdirSync(dir)).toEqual(["sentinel"])
            expect(readFileSync(join(dir, "sentinel"), "utf8")).toBe("untouched")
          }
          expect(run.exitCode, run.stderr.toString()).toBe(0)
          expect(run.stderr.toString()).toMatch(/\b[1-9]\d* pass\b/)
        }
      } finally {
        rmSync(outer, { recursive: true, force: true })
      }
    }, 30_000)
  }
}
