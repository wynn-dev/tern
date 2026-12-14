// `florin update`: installs the newest release beside the running one,
// restarts florin's service on it and goes back if it doesn't start (see
// src/server/update.ts). The daily job and Settings' Update now run this same
// command in a process of their own.
import { existsSync } from "node:fs"
import { HEALTH_WAIT_MS, installation, runUpdate } from "../server/update"
import { Unavailable, address, adoptUnitEnv, platform } from "./service"
import type { Platform } from "./service"
import type { ServiceSteps } from "../server/update"

const HELP = `Usage: florin update [--check]

  florin update           Install the newest release and restart florin's service on it
  florin update --check   Only say whether there is a newer release

If the new version doesn't start, florin goes back to the one before. Your data
is never touched. Settings › General turns automatic (daily) updates off.`

export async function update(args: string[]): Promise<void> {
  if (args.includes("help") || args.includes("--help")) {
    console.log(HELP)
    return
  }
  const unknown = args.find((a) => a !== "--check" && a !== "--scheduled")
  if (unknown) {
    console.error(`florin update: unknown option "${unknown}"\n\n${HELP}`)
    process.exitCode = 2
    return
  }
  const inst = installation()
  if (!inst)
    throw new Error(
      "this florin wasn't installed with install.sh, so it can't update itself; run the install line again to update it"
    )
  const service = serviceSteps()
  const result = await runUpdate(inst, service, {
    scheduled: args.includes("--scheduled"),
    checkOnly: args.includes("--check"),
  })
  console.log(result.message)
  if (result.outcome === "failed" || result.outcome === "rolled-back")
    process.exitCode = 1
}

/** The service as an update sees it: absent where systemd or launchd can't be reached. */
function serviceSteps(): ServiceSteps {
  let p: Platform | null = null
  try {
    p = platform()
    p.check()
    // See what the service sees: its data folder, port and release feed.
    adoptUnitEnv(p.unitPath)
  } catch (error) {
    if (!(error instanceof Unavailable)) throw error
    p = null
  }
  return {
    running: () => !!p && existsSync(p.unitPath) && p.status().running,
    restart: () => p!.restart(),
    waitFor: (version) => waitForVersion(p!, version),
    say: (line) => console.log(line),
  }
}

/**
 * Waits until florin answers /api/health as `version`. Gives up early when
 * the service stops with an error, and says why with its last log line.
 */
export async function waitForVersion(
  p: Platform,
  version: string,
  ms = HEALTH_WAIT_MS
): Promise<{ ok: true } | { ok: false; why: string }> {
  const url = address()
  const started = Date.now()
  const mark = p.logMark()
  while (Date.now() - started < ms) {
    try {
      const response = await fetch(`${url}/api/health`, {
        signal: AbortSignal.timeout(1000),
      })
      if (
        response.ok &&
        ((await response.json()) as { version?: string }).version === version
      )
        return { ok: true }
    } catch {
      // not answering yet
    }
    const status = p.status()
    if (!status.running && /fail/.test(status.state))
      return { ok: false, why: withLog("it stopped with an error", p, mark) }
    await new Promise((done) => setTimeout(done, 500))
  }
  return {
    ok: false,
    why: withLog(
      `it didn't answer at ${url} within ${ms / 1000} seconds`,
      p,
      mark
    ),
  }
}

function withLog(why: string, p: Platform, mark: string): string {
  const last = p
    .logSince(mark)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .pop()
  return last ? `${why}; its log ends: ${last.slice(0, 200)}` : why
}
