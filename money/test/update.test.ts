// florin updating itself (src/server/update.ts): versions, checksums, the
// install beside the running version, and going back when the new one
// doesn't start. Releases come from a fake feed: a folder of tarballs and a
// checksums.txt, read through FLORIN_UPDATE_URL as file: URLs.
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import {
  compareVersions,
  currentVersion,
  installRelease,
  installation,
  lockUpdates,
  platformName,
  readUpdateFile,
  releaseFromChecksums,
  removeOtherVersions,
  runUpdate,
  writeUpdateFile,
} from "@/server/update"
import type { Installation, ServiceSteps } from "@/server/update"

const platform = platformName()
let dir: string
let share: string
let feed: string

beforeEach(() => {
  dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "florin-update-"))
  share = join(dir, "share")
  feed = join(dir, "feed")
  mkdirSync(share)
  mkdirSync(feed)
  process.env.FLORIN_UPDATE_URL = pathToFileURL(feed).href
})

afterEach(() => {
  delete process.env.FLORIN_UPDATE_URL
  rmSync(dir, { recursive: true, force: true })
})

/** A release folder as scripts/package.sh lays it out, enough for an update. */
function releaseTree(parent: string, version: string): string {
  const root = join(parent, `florin-${version}-${platform}`)
  mkdirSync(join(root, "bin"), { recursive: true })
  mkdirSync(join(root, "app"), { recursive: true })
  writeFileSync(join(root, "bin", "florin"), "#!/bin/sh\n", { mode: 0o755 })
  writeFileSync(join(root, "app", "cli.mjs"), "")
  writeFileSync(join(root, "VERSION"), `${version}\n`)
  return root
}

/** Installs `version` in share as install.sh does, with `current` linking to it. */
function installed(version: string): Installation {
  const work = mkdtempSync(join(dir, "tree-"))
  const root = join(share, version)
  execFileSync("mv", [releaseTree(work, version), root])
  symlinkSync(version, join(share, "current"))
  return { root, share, version }
}

/** Publishes `version` as the newest release in the feed. */
function publish(version: string, options: { corrupt?: boolean } = {}) {
  const work = mkdtempSync(join(dir, "tree-"))
  releaseTree(work, version)
  const file = `florin-${version}-${platform}.tar.gz`
  execFileSync("tar", [
    "-czf",
    join(feed, file),
    "-C",
    work,
    `florin-${version}-${platform}`,
  ])
  const sum = createHash("sha256")
    .update(readFileSync(join(feed, file)))
    .digest("hex")
  writeFileSync(
    join(feed, "checksums.txt"),
    `${options.corrupt ? "0".repeat(64) : sum}  ${file}\n`
  )
}

/** A service that runs whatever `current` links to, if `starts` lets it. */
function fakeService(starts: (version: string) => boolean = () => true) {
  const restarts: string[] = []
  const service: ServiceSteps = {
    running: () => true,
    restart: () => restarts.push(currentVersion(share)),
    waitFor: async (version) =>
      currentVersion(share) === version && starts(version)
        ? { ok: true }
        : { ok: false, why: "it didn't answer within 60 seconds" },
    say: () => {},
  }
  return { service, restarts }
}

const versions = () =>
  readdirSync(share)
    .filter((name) => /^\d/.test(name))
    .sort()

describe("versions", () => {
  test("compares each part as a number", () => {
    expect(compareVersions("0.5.10", "0.5.9")).toBeGreaterThan(0)
    expect(compareVersions("0.4.1", "0.5.0")).toBeLessThan(0)
    expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0)
    expect(compareVersions("0.5.2", "0.5.2")).toBe(0)
    expect(() => compareVersions("0.5", "0.5.1")).toThrow()
  })

  test("names platforms as release tarballs do", () => {
    expect(platformName("linux", "x64")).toBe("linux-x64")
    expect(platformName("darwin", "arm64")).toBe("darwin-arm64")
    expect(() => platformName("win32", "x64")).toThrow(/no build for win32/)
    expect(() => platformName("linux", "ia32")).toThrow(/ia32/)
  })
})

describe("checksums.txt", () => {
  const sums = [
    `${"a".repeat(64)}  florin-0.5.3-darwin-arm64.tar.gz`,
    `${"b".repeat(64)}  florin-0.5.3-linux-x64.tar.gz`,
  ].join("\n")

  test("finds this platform's tarball, its version and checksum", () => {
    expect(releaseFromChecksums(sums, "linux-x64")).toEqual({
      version: "0.5.3",
      file: "florin-0.5.3-linux-x64.tar.gz",
      sha256: "b".repeat(64),
    })
  })

  test("refuses a release without this platform", () => {
    expect(() => releaseFromChecksums(sums, "linux-arm64")).toThrow(
      /no florin build for linux-arm64/
    )
  })

  test("a download that doesn't match its checksum installs nothing", async () => {
    installed("0.5.0")
    publish("0.5.1", { corrupt: true })
    const release = releaseFromChecksums(
      readFileSync(join(feed, "checksums.txt"), "utf8"),
      platform
    )
    await expect(installRelease(share, release)).rejects.toThrow(
      /doesn't match its checksum/
    )
    expect(versions()).toEqual(["0.5.0"])
    expect(readdirSync(share).some((n) => n.startsWith(".download"))).toBe(
      false
    )
  })
})

describe("installation", () => {
  test("is a release under a share folder with a current link", () => {
    const inst = installed("0.5.0")
    expect(installation(join(inst.root, "app", "cli.mjs"))).toEqual(inst)
    expect(installation(join(share, "current", "app", "cli.mjs"))).toEqual(inst)
  })

  test("is null for a development build", () => {
    expect(installation(join(process.cwd(), ".output", "cli.mjs"))).toBe(null)
    expect(installation(undefined)).toBe(null)
  })
})

describe("runUpdate", () => {
  test("installs the newer release, restarts on it and removes the old one", async () => {
    const inst = installed("0.5.0")
    writeFileSync(join(share, "update.json"), JSON.stringify({ auto: false }))
    publish("0.5.1")
    const { service, restarts } = fakeService()
    const result = await runUpdate(inst, service)
    expect(result).toMatchObject({
      outcome: "updated",
      message: "Updated from 0.5.0 to 0.5.1",
    })
    expect(restarts).toEqual(["0.5.1"])
    expect(currentVersion(share)).toBe("0.5.1")
    expect(versions()).toEqual(["0.5.1"])
    const state = readUpdateFile(share)
    expect(state).toMatchObject({
      auto: false,
      latest: "0.5.1",
      outcome: "updated",
      failedVersion: null,
    })
    expect(state.lastCheckAt).not.toBe(null)
    expect(existsSync(join(share, ".update.lock"))).toBe(false)
  })

  test("goes back to the version before when the new one doesn't start", async () => {
    const inst = installed("0.5.0")
    publish("0.5.1")
    const { service, restarts } = fakeService((v) => v !== "0.5.1")
    const result = await runUpdate(inst, service)
    expect(result.outcome).toBe("rolled-back")
    expect(result.message).toBe(
      "florin 0.5.1 didn't start, so florin went back to 0.5.0: it didn't answer within 60 seconds"
    )
    expect(restarts).toEqual(["0.5.1", "0.5.0"])
    expect(currentVersion(share)).toBe("0.5.0")
    expect(versions()).toEqual(["0.5.0"])
    expect(readUpdateFile(share)).toMatchObject({
      outcome: "rolled-back",
      failedVersion: "0.5.1",
    })

    // The daily update leaves that version alone; Update now tries again.
    const scheduled = await runUpdate(inst, service, { scheduled: true })
    expect(scheduled.outcome).toBe("available")
    expect(restarts).toHaveLength(2)
    const again = await runUpdate(inst, fakeService().service)
    expect(again.outcome).toBe("updated")
    expect(readUpdateFile(share).failedVersion).toBe(null)
  })

  test("a restart that fails is a failed start", async () => {
    const inst = installed("0.5.0")
    publish("0.5.1")
    const { service } = fakeService()
    let first = true
    service.restart = () => {
      if (first) {
        first = false
        throw new Error("systemctl --user restart florin.service failed")
      }
    }
    const result = await runUpdate(inst, service)
    expect(result.outcome).toBe("rolled-back")
    expect(result.message).toContain("systemctl --user restart")
    expect(currentVersion(share)).toBe("0.5.0")
  })

  test("does nothing when the running version is the newest", async () => {
    const inst = installed("0.5.1")
    publish("0.5.1")
    const { service, restarts } = fakeService()
    expect((await runUpdate(inst, service)).outcome).toBe("up-to-date")
    expect(restarts).toEqual([])
    expect(readUpdateFile(share).outcome).toBe("up-to-date")
  })

  test("only says so with checkOnly", async () => {
    const inst = installed("0.5.0")
    publish("0.6.0")
    const { service } = fakeService()
    expect(await runUpdate(inst, service, { checkOnly: true })).toMatchObject({
      outcome: "available",
      message: "florin 0.6.0 is available",
    })
    expect(versions()).toEqual(["0.5.0"])
  })

  test("without a running service, installs and keeps the version before", async () => {
    const inst = installed("0.5.0")
    publish("0.5.1")
    const { service, restarts } = fakeService()
    service.running = () => false
    const result = await runUpdate(inst, service)
    expect(result.message).toBe(
      "Installed florin 0.5.1; it runs from the next florin start"
    )
    expect(restarts).toEqual([])
    expect(currentVersion(share)).toBe("0.5.1")
    expect(versions()).toEqual(["0.5.0", "0.5.1"])
  })

  test("records a feed it can't reach and changes nothing", async () => {
    const inst = installed("0.5.0")
    const result = await runUpdate(inst, fakeService().service)
    expect(result.outcome).toBe("failed")
    expect(result.message).toMatch(/^Couldn't reach the release feed/)
    expect(currentVersion(share)).toBe("0.5.0")
  })
})

describe("housekeeping", () => {
  test("one update at a time; a lock left by a dead process is taken over", async () => {
    const unlock = lockUpdates(share)
    expect(() => lockUpdates(share)).toThrow(/already running/)
    unlock()
    const child = spawn(process.execPath, ["-e", ""])
    await new Promise((done) => child.on("exit", done))
    writeFileSync(join(share, ".update.lock"), String(child.pid))
    lockUpdates(share)()
  })

  test("removing old versions keeps update.json and the current link", () => {
    installed("0.5.0")
    mkdirSync(join(share, "0.4.1"))
    mkdirSync(join(share, ".download-0.5.2"))
    writeUpdateFile(share, { auto: false })
    removeOtherVersions(share, ["0.5.0"])
    expect(readdirSync(share).sort()).toEqual([
      "0.5.0",
      "current",
      "update.json",
    ])
    expect(readUpdateFile(share).auto).toBe(false)
  })
})
