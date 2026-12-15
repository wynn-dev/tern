import { createHmac, randomBytes } from "node:crypto"
import { lstatSync, mkdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { homeDir } from "../config"

export function ternDirectory() {
  const home = statSync(homeDir())
  const uid = process.getuid?.()
  if (home.uid !== uid || home.mode & 0o022)
    throw new Error("Florin needs an owner-controlled home for Tern")
  const dir = join(homeDir(), "tern")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const info = lstatSync(dir)
  if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o777) !== 0o700)
    throw new Error("Florin needs a private tern directory (mode 0700)")
  return dir
}

type Link = {
  client: string
  state: "linked" | "revoked" | "unlinked"
  code: string | null
  expires: number | null
  grant: string | null
}

export class Links {
  private readonly store = new DatabaseSync(join(ternDirectory(), "links.db"))
  private key = randomBytes(32)

  constructor() {
    this.store.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS links (
        client TEXT PRIMARY KEY, state TEXT NOT NULL, code TEXT UNIQUE,
        expires INTEGER, grant TEXT, label TEXT
      ) STRICT;
    `)
  }

  close() {
    this.store.close()
  }

  locked<TResult>(fn: () => TResult) {
    this.store.exec("BEGIN IMMEDIATE")
    try {
      const result = fn()
      this.store.exec("COMMIT")
      return result
    } catch (error) {
      this.store.exec("ROLLBACK")
      throw error
    }
  }

  private find(client: string) {
    return this.store
      .prepare("SELECT * FROM links WHERE client = ?")
      .get(client) as Link | undefined
  }

  role(client: string) {
    const link = this.find(client)
    return link?.state === "linked" ? this.access(link).role : null
  }

  allowPhone(client: string, owner?: string, includeSettings = false) {
    return this.locked(() => {
      if (owner && this.role(owner) !== "owner") return false
      if (includeSettings && !owner) return false
      const current = this.role(client)
      if (current && (!includeSettings || current === "owner")) return true
      const { code } = this.status(client)
      return !!code && this.grant(code, includeSettings)
    })
  }

  signIn(client: string) {
    return this.locked(() => {
      if (this.find(client)) return false
      const { code } = this.status(client)
      return !!code && this.grant(code, true)
    })
  }

  invalidateViews() {
    this.key = randomBytes(32)
  }

  private context(link: Link) {
    return createHmac("sha256", this.key)
      .update(link.grant!)
      .digest("base64url")
  }

  private access(link: Link) {
    const role = link.grant?.startsWith("owner:") ? "owner" : "ledger"
    return { state: "linked", role, context: this.context(link) } as const
  }

  status(client: string) {
    const link = this.find(client)
    if (link?.state === "linked") return { ...this.access(link), code: link.code }
    const now = Date.now()
    if (link?.code && link.expires! > now)
      return { state: link.state, code: link.code }
    this.store.prepare("DELETE FROM links WHERE expires <= ?").run(now)
    const count = this.store
      .prepare("SELECT count(*) AS total FROM links")
      .get()!
    if (Number(count.total) >= 256) return { state: "unavailable" }
    const code = randomBytes(6).toString("hex")
    const state = link?.state ?? "unlinked"
    this.store
      .prepare(
        "INSERT INTO links(client, state, code, expires) VALUES (?, ?, ?, ?)"
      )
      .run(client, state, code, now + 300_000)
    return { state, code }
  }

  check(client: string, context: string) {
    const link = this.find(client)
    if (!link || link.state === "unlinked")
      return { state: "unlinked" } as const
    if (link.state !== "linked" || this.context(link) !== context)
      return { state: "revoked" } as const
    return this.access(link)
  }

  revoke(client: string, context?: string) {
    if (!context || this.check(client, context).state === "linked")
      this.store
        .prepare(
          `UPDATE links SET state = 'revoked', code = NULL,
        grant = NULL, expires = 0, label = NULL WHERE client = ?`
        )
        .run(client)
    return { state: "revoked" }
  }

  owner(action: string, code?: string, label?: string) {
    return this.locked(() => {
      if (action === "list")
        return this.store
          .prepare(
            `SELECT code, state, label, CASE WHEN state = 'linked'
              THEN CASE WHEN substr(grant, 1, 6) = 'owner:' THEN 'owner' ELSE 'ledger' END END AS role FROM links
          WHERE state = 'linked' OR expires > ? ORDER BY rowid`
          )
          .all(Date.now())
          .map((row) =>
            [row.code, row.state === "linked" ? "linked" : "pending", row.role, row.label].filter(Boolean).join(" ")
          )
          .join("\n")
      if (!code) return
      const row = this.store
        .prepare(
          `SELECT client FROM links WHERE code = ?
        AND (state = 'linked' OR expires > ?)`
        )
        .get(code, Date.now())
      if (!row) return
      if (action === "revoke") return this.revoke(String(row.client)).state
      if (action !== "approve" && action !== "owner") return
      if (this.grant(code, action === "owner", label)) return "linked"
    })
  }

  private grant(code: string, owner: boolean, label?: string) {
    const grant = (owner ? "owner:" : "") + randomBytes(32).toString("hex")
    const result = this.store
      .prepare(
        `UPDATE links SET state = 'linked', grant = ?,
        expires = NULL, label = coalesce(?, label) WHERE code = ?
        AND (state <> 'linked' OR (? = 1 AND substr(grant, 1, 6) <> 'owner:'))`
      )
      .run(grant, label ?? null, code, Number(owner))
    return !!result.changes
  }
}
