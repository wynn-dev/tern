import { realpathSync } from "node:fs"
import { dirname, join } from "node:path"
import { definePlugin } from "nitro"
import { startMoney } from "../tern/server"

export default definePlugin((nitro) => {
  if (process.argv[2] !== "start") return
  const app = dirname(realpathSync(process.argv[1]))
  const service = startMoney(join(app, "money.html")).catch(() => {
    console.warn(
      "Tern Money unavailable. Check the release, Florin home permissions and socket path."
    )
  })
  nitro.hooks.hook("close", async () => {
    const server = await service
    if (server) await server[Symbol.asyncDispose]()
  })
})
