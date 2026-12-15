// Money inside Tern says Money, never the old app's name, in what the person
// or their assistant reads: errors, MCP instructions and tool descriptions.
import { describe, expect, test } from "bun:test"
import { useTempHome } from "./setup"
import * as data from "@/server/data"
import { INSTRUCTIONS } from "@/server/mcp/server"
import { tools } from "@/server/mcp/tools"
import { handleMcpRequest } from "@/server/mcp/http"
import { parsePositions, parseTransactions } from "@/server/schwab/csv"

useTempHome()

const OLD = /florin/i

function message(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error("expected an error")
}

describe("wording", () => {
  test("MCP instructions, tool titles and descriptions say Money", () => {
    expect(INSTRUCTIONS).toStartWith("This is Money, an envelope budget.")
    for (const tool of tools) {
      expect(`${tool.name}: ${tool.title} ${tool.description}`).not.toMatch(OLD)
      for (const [key, field] of Object.entries(tool.input))
        expect(`${tool.name}.${key}: ${field.description ?? ""}`).not.toMatch(OLD)
    }
  })

  test("settings errors say Money", () => {
    const url = message(() => data.updateSettings("person", { publicUrl: "not a url" }))
    expect(url).toContain("publicUrl must be an address")
    expect(url).not.toMatch(OLD)
    const locale = message(() => data.updateSettings("person", { locale: "zz-ZZ-x-nope" }))
    expect(locale).not.toMatch(OLD)
  })

  test("a file that isn't Schwab's says Money found no header", () => {
    for (const parse of [parsePositions, parseTransactions]) {
      const text = message(() => parse("Name,Value\nA,1\n"))
      expect(text).toContain("Money found no header line")
      expect(text).not.toMatch(OLD)
    }
  })

  test("MCP refusals say Money", async () => {
    const missing = await handleMcpRequest(new Request("http://127.0.0.1/mcp", { method: "POST" }))
    expect(missing.status).toBe(401)
    expect((await missing.json()).error).toStartWith("Money's MCP needs an access token")
  })
})
