import { expect, test } from "bun:test"
import { homeDir } from "@/server/config"
import { dataDir } from "../../src/server/config"

const paths = [
  homeDir(),
  dataDir(),
  process.env.HOME,
  process.env.XDG_CONFIG_HOME,
  process.env.XDG_DATA_HOME,
]

test("even imports before any fixture see only disposable homes", () => {
  for (const path of paths) {
    expect(path).toBeTruthy()
    expect(path).not.toStartWith(process.env.CALLER_DIR!)
  }
})
