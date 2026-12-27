import "./isolate"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll } from "bun:test"
import { closeDatabase } from "@/server/db"
import { runLedger } from "@/server/tern/ledger"
import { matchOperation } from "@/server/tern/operations"

/** Points florin at a fresh data folder for the calling test file. */
export function useTempHome(): { dir: string } {
  const state = { dir: "" }
  let previous: string | undefined
  beforeAll(() => {
    previous = process.env.FLORIN_HOME
    state.dir = mkdtempSync(
      join(process.env.TMPDIR || tmpdir(), "florin-test-")
    )
    process.env.FLORIN_HOME = state.dir
    closeDatabase()
  })
  afterAll(() => {
    closeDatabase()
    if (previous === undefined) delete process.env.FLORIN_HOME
    else process.env.FLORIN_HOME = previous
    rmSync(state.dir, { recursive: true, force: true })
  })
  return state
}

/** Runs a ledger operation by its Money page path, as Tern does. */
export function ledgerRequest(method: string, path: string, body: unknown) {
  const operation = matchOperation(method, path.replace(/^\/api/, ""))
  if (!operation || operation.ownerOnly)
    throw new Error(`no ledger operation ${method} ${path}`)
  return runLedger({ ...operation, body })
}
