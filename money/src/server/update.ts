// florin updating itself. A release installed by install.sh lives in
// <share>/<version> (share is ~/.local/share/florin), with <share>/current
// linking to the version in use; the service and ~/.local/bin/florin run
// through that link. An update does what install.sh does, from inside florin:
// it reads the newest release's checksums.txt, downloads the tarball for this
// os and arch, checks it against checksums.txt, unpacks it beside the running
// version and switches `current` to it. Then it restarts the service and waits
// for the new version to answer; if it doesn't, it switches back, restarts the
// version before and records why. Older versions go only once the new one
// answers. The data folder (~/.florin) is never touched.
//
// State lives beside the versions, in <share>/update.json: the automatic
// updates switch, the last check and the last result. The daily job (in the
// server) only checks; the update itself runs as `florin update` in a process
// of its own, outside the service, so restarting the service doesn't stop it.
//
// FLORIN_UPDATE_URL points florin at another release feed: a folder (http(s)
// or file:) holding checksums.txt and the tarballs, as install.sh's
// FLORIN_DOWNLOAD_URL does. The tests serve fake releases from one.
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { platform as servicePlatform, serviceName } from "../cli/service"
import { InvalidInput } from "./data/validate"
import { VERSION, florinVersion } from "./version"
import type { UpdateOutcome, UpdateStatus } from "@/shared/update"

export const REPO = "wynn-dev/florin"
export const UPDATE_JOB = "update"
export const UPDATE_EVERY_MS = 24 * 60 * 60 * 1000
/** How long a new version has to answer after its restart. */
export const HEALTH_WAIT_MS = 60_000

// ---------------------------------------------------------------------------
// The running installation

export type Installation = {
  /** <share>/<version>: bin/florin, node/, app/, VERSION. */
  root: string
  /** The folder holding every installed version and the `current` link. */
  share: string
  version: string
}

/**
 * The release this process runs from, when install.sh installed it: the
 * script is <share>/<version>/app/cli.mjs and <share>/current links to that
 * version. Null for a development build or a tarball unpacked by hand.
 */
export function installation(
  script: string | undefined = process.argv[1]
): Installation | null {
  try {
    if (!script) return null
    const app = dirname(realpathSync(script))
    const root = dirname(app)
    if (basename(app) !== "app" || !existsSync(join(root, "bin", "florin")))
      return null
    const share = dirname(root)
    // install.sh's link to the version in use; an update switches it.
    readlinkSync(join(share, "current"))
    const version = readFileSync(join(root, "VERSION"), "utf8").trim()
    return VERSION.test(version) ? { root, share, version } : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Versions, platforms and checksums

/** Compares two x.y.z versions: negative when a is older, positive when newer. */
export function compareVersions(a: string, b: string): number {
  if (!VERSION.test(a) || !VERSION.test(b))
    throw new Error(`can't compare versions ${a} and ${b}`)
  const pa = a.split(".").map(Number)
  const pb = b.split(".").map(Number)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

/** This machine as release tarballs name it: linux-x64, darwin-arm64, … */
export function platformName(
  os: string = process.platform,
  arch: string = process.arch
): string {
  if (os !== "linux" && os !== "darwin")
    throw new Error(`florin has no build for ${os}`)
  if (arch !== "x64" && arch !== "arm64")
    throw new Error(`florin has no build for ${arch} processors`)
  return `${os}-${arch}`
}

export type Release = { version: string; file: string; sha256: string }

/**
 * The release a checksums.txt describes, for one platform: its lines are
 * "<sha256>  florin-<version>-<platform>.tar.gz", as scripts/package.sh writes.
 */
export function releaseFromChecksums(text: string, platform: string): Release {
  for (const line of text.split(/\r?\n/)) {
    const match =
      /^([0-9a-f]{64}) {2}(florin-(.+)-([a-z]+-[a-z0-9]+)\.tar\.gz)$/.exec(
        line.trim()
      )
    if (match && match[4] === platform && VERSION.test(match[3]))
      return { version: match[3], file: match[2], sha256: match[1] }
  }
  throw new Error(`the newest release has no florin build for ${platform}`)
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256")
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject)
  })
}

// ---------------------------------------------------------------------------
// The release feed

/** Where checksums.txt and the tarballs are: FLORIN_UPDATE_URL, else GitHub Releases. */
export function feedUrl(version?: string): string {
  const override = process.env.FLORIN_UPDATE_URL
  if (override) return override.replace(/\/+$/, "")
  return version
    ? `https://github.com/${REPO}/releases/download/v${version}`
    : `https://github.com/${REPO}/releases/latest/download`
}

async function download(url: string, timeoutMs: number): Promise<Buffer> {
  if (url.startsWith("file:")) return readFile(fileURLToPath(url))
  const response = await fetch(url, {
    headers: { "User-Agent": `florin/${florinVersion()}` },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok)
    throw new Error(`${url} answered ${response.status} ${response.statusText}`)
  return Buffer.from(await response.arrayBuffer())
}

/** Reads the newest release's checksums.txt and finds this platform's tarball in it. */
export async function newestRelease(
  platform = platformName()
): Promise<Release> {
  let text: string
  try {
    text = (await download(`${feedUrl()}/checksums.txt`, 30_000)).toString(
      "utf8"
    )
  } catch (error) {
    throw new Error(
      `couldn't reach the release feed: ${(error as Error).message}`
    )
  }
  return releaseFromChecksums(text, platform)
}

// ---------------------------------------------------------------------------
// update.json and the lock

type UpdateFile = {
  auto: boolean
  lastCheckAt: string | null
  latest: string | null
  outcome: UpdateOutcome | null
  message: string | null
  at: string | null
  /** A version that didn't start; automatic updates leave it alone. */
  failedVersion: string | null
}

const EMPTY: UpdateFile = {
  auto: true,
  lastCheckAt: null,
  latest: null,
  outcome: null,
  message: null,
  at: null,
  failedVersion: null,
}

const stateFile = (share: string) => join(share, "update.json")
const lockFile = (share: string) => join(share, ".update.lock")

export function readUpdateFile(share: string): UpdateFile {
  try {
    return {
      ...EMPTY,
      ...(JSON.parse(readFileSync(stateFile(share), "utf8")) as object),
    }
  } catch {
    return { ...EMPTY }
  }
}

/** Merges `patch` into update.json, written whole or not at all. */
export function writeUpdateFile(
  share: string,
  patch: Partial<UpdateFile>
): UpdateFile {
  const next = { ...readUpdateFile(share), ...patch }
  const temp = `${stateFile(share)}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(next, null, 2) + "\n")
  renameSync(temp, stateFile(share))
  return next
}

/** Records how a check or update ended. */
function record(
  share: string,
  outcome: UpdateOutcome,
  message: string,
  extra: Partial<UpdateFile> = {}
): UpdateFile {
  return writeUpdateFile(share, {
    outcome,
    message,
    at: new Date().toISOString(),
    ...extra,
  })
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as { code?: string }).code === "EPERM"
  }
}

/** The pid holding the update lock, if that process still runs. */
function lockHolder(share: string): number | null {
  try {
    const pid = Number(readFileSync(lockFile(share), "utf8"))
    return pid > 0 && alive(pid) ? pid : null
  } catch {
    return null
  }
}

/** Takes the update lock, so two updates never run at once; returns its release. */
export function lockUpdates(share: string): () => void {
  const path = lockFile(share)
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = openSync(path, "wx")
      writeFileSync(fd, String(process.pid))
      closeSync(fd)
      return () => rmSync(path, { force: true })
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST" || attempt > 0)
        throw error
      const holder = lockHolder(share)
      if (holder)
        throw new Error(`an update is already running (pid ${holder})`)
      unlinkSync(path) // left by an update that died
    }
  }
}

// ---------------------------------------------------------------------------
// Installing a release beside the running one

/**
 * Downloads a release's tarball, checks it against its checksum and unpacks
 * it to <share>/<version>, leaving every installed version and the `current`
 * link as they are. Returns the new version's folder.
 */
export async function installRelease(
  share: string,
  release: Release,
  platform = platformName()
): Promise<string> {
  const work = join(share, `.download-${release.version}`)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  try {
    const tarball = join(work, release.file)
    await writeFile(
      tarball,
      await download(`${feedUrl(release.version)}/${release.file}`, 600_000)
    )
    const actual = await sha256File(tarball)
    if (actual !== release.sha256)
      throw new Error(
        `the download of ${release.file} doesn't match its checksum (expected ${release.sha256}, got ${actual}); nothing was installed`
      )
    const tar = spawnSync("tar", ["-xzf", tarball, "-C", work], {
      encoding: "utf8",
    })
    if (tar.status !== 0)
      throw new Error(
        `couldn't unpack ${release.file}: ${(tar.stderr || tar.error?.message || "").trim()}`
      )
    const unpacked = join(work, `florin-${release.version}-${platform}`)
    if (!existsSync(join(unpacked, "bin", "florin")))
      throw new Error(
        `${release.file} doesn't hold bin/florin; nothing was installed`
      )
    const version = readFileSync(join(unpacked, "VERSION"), "utf8").trim()
    if (version !== release.version)
      throw new Error(
        `${release.file} says it is florin ${version}; nothing was installed`
      )
    const target = join(share, release.version)
    rmSync(target, { recursive: true, force: true })
    renameSync(unpacked, target)
    return target
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Points <share>/current at a version, in one step (a new link renamed over the old). */
export function switchCurrent(share: string, version: string): void {
  const temp = join(share, `.current-${process.pid}`)
  rmSync(temp, { force: true })
  symlinkSync(version, temp)
  renameSync(temp, join(share, "current"))
}

/** The version <share>/current points at. */
export function currentVersion(share: string): string {
  return basename(readlinkSync(join(share, "current")))
}

/** Removes every installed version but `keep`, and what earlier runs left half done. */
export function removeOtherVersions(share: string, keep: string[]): void {
  for (const name of readdirSync(share)) {
    const leftover = /^\.(new|old|download)-/.test(name)
    if (!leftover && (!VERSION.test(name) || keep.includes(name))) continue
    const path = join(share, name)
    if (leftover || statSync(path).isDirectory())
      rmSync(path, { recursive: true, force: true })
  }
}

/**
 * Asks the feed for the newest release and records the check. Resolves with
 * the release when it is newer than `from`, else null (recorded as up to
 * date); a feed that can't be read is recorded as failed and thrown.
 */
async function check(share: string, from: string): Promise<Release | null> {
  let release: Release
  try {
    release = await newestRelease()
  } catch (error) {
    record(share, "failed", capitalise((error as Error).message))
    throw error
  }
  writeUpdateFile(share, {
    lastCheckAt: new Date().toISOString(),
    latest: release.version,
  })
  if (compareVersions(release.version, from) > 0) return release
  record(share, "up-to-date", `florin ${from} is the newest release`)
  return null
}

const SKIPPED = (version: string) =>
  `florin ${version} didn't start last time, so it isn't installed on its own; Update now tries again`

// ---------------------------------------------------------------------------
// The update itself

/** What an update needs from the service it restarts (src/cli/update.ts gives the real one). */
export type ServiceSteps = {
  /** Whether florin's service is installed and running, so an update restarts it. */
  running: () => boolean
  restart: () => void
  /** Waits until `version` answers; resolves with why not when it doesn't in time. */
  waitFor: (
    version: string
  ) => Promise<{ ok: true } | { ok: false; why: string }>
  say: (line: string) => void
}

export type UpdateResult = {
  outcome: UpdateOutcome
  message: string
  version: string
}

/**
 * Updates an installation to the newest release: checks, installs beside the
 * running version, switches `current`, restarts the service and waits for it,
 * switching back when the new version doesn't answer. `scheduled` updates
 * (the daily job's) leave a version that failed before alone.
 */
export async function runUpdate(
  inst: Installation,
  service: ServiceSteps,
  options: { scheduled?: boolean; checkOnly?: boolean } = {}
): Promise<UpdateResult> {
  const { share } = inst
  const unlock = lockUpdates(share)
  const done = (
    outcome: UpdateOutcome,
    message: string,
    version: string,
    extra: Partial<UpdateFile> = {}
  ): UpdateResult => {
    record(share, outcome, message, extra)
    return { outcome, message, version }
  }
  try {
    const from = currentVersion(share)
    let release: Release | null
    try {
      release = await check(share, from)
    } catch (error) {
      return {
        outcome: "failed",
        message: capitalise((error as Error).message),
        version: from,
      }
    }
    if (!release)
      return {
        outcome: "up-to-date",
        message: `florin ${from} is the newest release`,
        version: from,
      }
    const to = release.version
    if (options.checkOnly)
      return done("available", `florin ${to} is available`, from)
    if (options.scheduled && readUpdateFile(share).failedVersion === to)
      return done("available", SKIPPED(to), from)
    const restart = service.running()
    record(share, "updating", `Updating from ${from} to ${to}`)
    service.say(`Downloading florin ${to}`)
    try {
      await installRelease(share, release)
    } catch (error) {
      return done("failed", capitalise((error as Error).message), from)
    }
    switchCurrent(share, to)
    if (!restart) {
      // Nothing to restart: the next start runs the new version. Keep the
      // one before, which a florin started by hand may still be running.
      removeOtherVersions(share, [to, from])
      return done(
        "updated",
        `Installed florin ${to}; it runs from the next florin start`,
        to,
        { failedVersion: null }
      )
    }
    service.say(`Restarting florin's service on ${to}`)
    const started = await restartOn(service, to)
    if (started.ok) {
      removeOtherVersions(share, [to])
      return done("updated", `Updated from ${from} to ${to}`, to, {
        failedVersion: null,
      })
    }
    service.say(
      `florin ${to} didn't start (${started.why}); going back to ${from}`
    )
    switchCurrent(share, from)
    const back = await restartOn(service, from)
    rmSync(join(share, to), { recursive: true, force: true })
    return done(
      "rolled-back",
      // The outcome first: Settings shows the message on one line.
      back.ok
        ? `florin ${to} didn't start, so florin went back to ${from}: ${started.why}`
        : `florin ${to} didn't start, and ${from}, which florin went back to, didn't answer either: florin service status shows why. ${capitalise(started.why)}`,
      from,
      { failedVersion: to }
    )
  } finally {
    unlock()
  }
}

/** Restarts the service and waits for `version` to answer; a failed restart is a failed start. */
async function restartOn(
  service: ServiceSteps,
  version: string
): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    service.restart()
    return await service.waitFor(version)
  } catch (error) {
    return { ok: false, why: (error as Error).message }
  }
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ---------------------------------------------------------------------------
// From the server: the daily job, Update now and the status

/** Whether this process is florin's service (systemd unit or launchd agent). */
function runsAsService(): boolean {
  try {
    return servicePlatform().status().pid === String(process.pid)
  } catch {
    return false
  }
}

/**
 * Starts `florin update` in a process of its own, outside the service, so
 * the restart doesn't stop it: a transient systemd unit on Linux, a process
 * in its own session on macOS (launchd stops only the service's group).
 */
function startUpdater(inst: Installation, args: string[]): void {
  const launcher = join(inst.root, "bin", "florin")
  const env = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[0].startsWith("FLORIN_") && entry[1] !== undefined
  )
  if (process.platform === "linux") {
    const result = spawnSync(
      "systemd-run",
      [
        "--user",
        "--collect",
        "--quiet",
        `--unit=${serviceName()}-update-${Date.now()}`,
        ...env.map(([key, value]) => `--setenv=${key}=${value}`),
        launcher,
        "update",
        ...args,
      ],
      { encoding: "utf8" }
    )
    if (result.status !== 0)
      throw new Error(
        `couldn't start the update: ${(result.stderr || result.error?.message || "systemd-run failed").trim()}`
      )
    return
  }
  const log = openSync(join(inst.share, "update.log"), "a")
  spawn(launcher, ["update", ...args], {
    detached: true,
    stdio: ["ignore", log, log],
  }).unref()
  closeSync(log)
}

/**
 * Checks and, with a newer release, starts `florin update` beside the
 * service. `scheduled` is the daily job: it leaves a version that failed
 * before alone, and only records what it can't do.
 */
async function checkAndStart(
  inst: Installation,
  scheduled: boolean
): Promise<void> {
  if (lockHolder(inst.share)) return
  const release = await check(inst.share, inst.version)
  if (!release) return
  const to = release.version
  if (scheduled && readUpdateFile(inst.share).failedVersion === to) {
    record(inst.share, "available", SKIPPED(to))
    return
  }
  if (!runsAsService()) {
    const message = `florin ${to} is available, but this florin runs in a terminal rather than as its service, so it can't restart itself: stop it, run florin update, and start it again`
    record(inst.share, "available", message)
    if (scheduled) return
    throw new InvalidInput(message)
  }
  record(inst.share, "updating", `Updating from ${inst.version} to ${to}`)
  try {
    startUpdater(inst, scheduled ? ["--scheduled"] : [])
  } catch (error) {
    record(inst.share, "failed", capitalise((error as Error).message))
    throw error
  }
}

/** The daily job: checks for a newer release and, when automatic updates are on, installs it. */
export async function scheduledUpdate(): Promise<void> {
  const inst = installation()
  if (inst && readUpdateFile(inst.share).auto) await checkAndStart(inst, true)
}

/** Update now: checks and, with a newer release, starts the update. */
export async function updateNow(): Promise<UpdateStatus> {
  const inst = requireInstallation()
  try {
    await checkAndStart(inst, false)
  } catch (error) {
    if (error instanceof InvalidInput) throw error
    // recorded in update.json; the status says what went wrong
  }
  return updateStatus()
}

function requireInstallation(): Installation {
  const inst = installation()
  if (!inst)
    throw new InvalidInput(
      "this florin wasn't installed with install.sh, so it can't update itself"
    )
  return inst
}

/** Turns automatic updates on or off. */
export function setAutoUpdate(auto: boolean): UpdateStatus {
  if (typeof auto !== "boolean")
    throw new InvalidInput("auto must be true or false")
  writeUpdateFile(requireInstallation().share, { auto })
  return updateStatus()
}

/** An update recorded as running that no process holds is one that died. */
const STARTING_MS = 60_000

export function updateStatus(): UpdateStatus {
  const inst = installation()
  const version = florinVersion()
  if (!inst)
    return {
      version,
      installed: false,
      auto: false,
      updating: false,
      lastCheckAt: null,
      latest: null,
      outcome: null,
      message: null,
      at: null,
    }
  const state = readUpdateFile(inst.share)
  const starting =
    state.outcome === "updating" &&
    !!state.at &&
    Date.now() - Date.parse(state.at) < STARTING_MS
  const updating = !!lockHolder(inst.share) || starting
  const died = state.outcome === "updating" && !updating
  return {
    version,
    installed: true,
    auto: state.auto,
    updating,
    lastCheckAt: state.lastCheckAt,
    latest: state.latest,
    outcome: died ? "failed" : state.outcome,
    message: died ? "The update stopped before it finished" : state.message,
    at: state.at,
  }
}
