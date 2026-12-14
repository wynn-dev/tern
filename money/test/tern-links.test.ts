import { randomBytes } from "node:crypto"
import { chmodSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { useTempHome } from "./setup"
import { tern } from "@/cli/tern"
import { Links, ternDirectory } from "@/server/tern/links"

const home = useTempHome()

test("links reject writable homes, redirected directories and shared socket directories", () => {
  const dir = join(home.dir, "tern")
  chmodSync(home.dir, 0o770)
  expect(ternDirectory).toThrow("owner-controlled")
  chmodSync(home.dir, 0o700)
  symlinkSync(home.dir, dir)
  expect(ternDirectory).toThrow("private")
  unlinkSync(dir)
  mkdirSync(dir, { mode: 0o700 })
  chmodSync(dir, 0o755)
  expect(ternDirectory).toThrow("private")
  chmodSync(dir, 0o700)
  expect(ternDirectory()).toBe(dir)
})

test("the CLI lists and revokes a named grant without exposing a client identity or context", () => {
  const output = vi.spyOn(console, "log").mockImplementation(() => undefined)
  const links = new Links()
  try {
    const client = randomBytes(32).toString("base64url")
    const { code } = links.status(client)
    expect(code).toMatch(/^[a-f0-9]{12}$/)
    expect(() => tern(["approve", code!, "name\nline"])).toThrow("usage")
    tern(["approve", code!, "My phone"])
    const { context } = links.status(client)
    expect(context).toBeTruthy()
    tern(["list"])
    expect(output).toHaveBeenLastCalledWith(`${code} linked My phone`)
    expect(() => tern(["approve", code!])).toThrow("already used")
    tern(["revoke", code!])
    expect(links.check(client, context!)).toEqual({ state: "revoked" })
    const next = links.status(client)
    expect(next.code).not.toBe(code)
    expect(() => tern(["approve", code!])).toThrow("expired")
  } finally {
    links.close()
    output.mockRestore()
  }
})
