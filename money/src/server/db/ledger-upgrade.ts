import { createHash } from "node:crypto"
import { migrationFiles } from "./migrations"
import type { DatabaseSync } from "node:sqlite"

const subscriptions = "20261212105330_subscriptions"
const identity = "20261212215638_transaction_identity"
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")
const shipped = Object.entries(migrationFiles).map(([name, sql]) => ({
  name,
  hash: sha256(sql),
}))
const historical = {
  [subscriptions]: "2c74d714484bdfd1029163c1cf886e553f445617efa9cadc1d7b2485ef5b510c",
  [identity]: "d44a033ff8c5c407ea0894d3fcddcfbe90f3a1c8aed6fed1f78399d1cead556d",
}
const schemaHashes = {
  shipped: "70c668da6eff9cbeac7dbdb258f66610495193a0458c7ebe8d48ec5e91d84a86",
  historical: "76737c12e96c7930d10fba84b23b5374be8f597913f87ccd8aa30c14b2b30dfd",
  repaired: "64b1d8d4fc477c7063f5a11325e0dc98a5eb0558b90383a86766a0b2e1fdf200",
}

export function ledgerShape(read: (query: string) => unknown[]) {
  const entries = read(
    "SELECT name, hash, created_at, applied_at FROM __drizzle_migrations ORDER BY id"
  ) as { name: string; hash: string }[]
  const objects = read(`SELECT sql FROM sqlite_schema
    WHERE name NOT GLOB 'sqlite_*' AND name <> '__drizzle_migrations' ORDER BY name`) as { sql: string }[]
  const schema = sha256(JSON.stringify(objects.map((row) => row.sql)))
  if (entries.length === shipped.length) {
    const matches = (overrides: Record<string, string>) =>
      shipped.every(({ name, hash }, index) =>
        entries[index].name === name && entries[index].hash === (overrides[name] ?? hash)
      )
    if (schema === schemaHashes.shipped && matches({})) return "shipped"
    if (matches(historical)) {
      if (schema === schemaHashes.historical) return "historical"
      if (schema === schemaHashes.repaired) return "repaired"
    }
  }
  throw new Error("Unsupported Money ledger schema or migration history")
}

export function upgradeLedger(database: DatabaseSync) {
  const tables = database.prepare(
    "SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'"
  ).all()
  if (!tables.length) return
  if (
    tables.length === 1 && tables[0].name === "__drizzle_migrations" &&
    !database.prepare("SELECT 1 FROM __drizzle_migrations LIMIT 1").get()
  ) return
  const read = (query: string) => database.prepare(query).all()
  if (ledgerShape(read) !== "historical") return
  database.exec(`
    ALTER TABLE subscriptions ADD settled_through text;
    ALTER TABLE transactions ADD legacy_hold_origin text;
    ALTER TABLE transactions ADD status_before_match text;
    ALTER TABLE transactions ADD pending_bank_date text;
    ALTER TABLE transactions ADD pending_bank_amount integer;
  `)
  const inference = migrationFiles[identity].split("--> statement-breakpoint")[2]
  database.exec(`
    CREATE TEMP TABLE __new_transactions AS SELECT * FROM transactions WHERE 0;
    ${inference}
    UPDATE transactions SET legacy_hold_origin = inferred.legacy_hold_origin
    FROM temp.__new_transactions AS inferred
    WHERE transactions.id = inferred.id AND inferred.legacy_hold_origin IS NOT NULL;
    DROP TABLE temp.__new_transactions;
  `)
  if (ledgerShape(read) !== "repaired")
    throw new Error("Incomplete Money ledger repair")
}
