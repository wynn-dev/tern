// The version of florin that is running.
import { readFileSync, realpathSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import pkg from "../../package.json"

/** A release version, x.y.z. */
export const VERSION = /^\d+\.\d+\.\d+$/

let cached: string | undefined

/**
 * The version running: the VERSION file of the release it runs from
 * (<version>/app/cli.mjs beside <version>/VERSION, which scripts/package.sh
 * writes from package.json), else package.json's.
 */
export function florinVersion(): string {
  return (cached ??= readVersion())
}

function readVersion(): string {
  try {
    const cli = process.argv[1] && realpathSync(process.argv[1])
    if (cli && basename(dirname(cli)) === "app") {
      const version = readFileSync(
        join(dirname(dirname(cli)), "VERSION"),
        "utf8"
      ).trim()
      if (VERSION.test(version)) return version
    }
  } catch {
    // not a release
  }
  return pkg.version
}
