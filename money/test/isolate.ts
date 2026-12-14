import { afterAll } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const home = mkdtempSync(join(tmpdir(), "tern-test-"))
process.env.HOME = home
process.env.TERN_HOME = join(home, "tern")
process.env.FLORIN_HOME = join(home, ".florin")
process.env.XDG_CONFIG_HOME = join(home, ".config")
process.env.XDG_DATA_HOME = join(home, ".local", "share")

afterAll(() => rmSync(home, { recursive: true, force: true }))
