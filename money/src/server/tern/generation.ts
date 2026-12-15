import { db } from "../db"

// SQLite can reuse the highest deleted rowid. Even the creation timestamp
// and all visible fields can be identical. Watch actual inserts (including
// generated transfer legs), not just POSTs or user-visible Activity entries.
// This single counter and high-water mark are connection-local, roll back
// with failed writes and disappear at shutdown. No persistent schema change.
export function watchTransactionIds() {
  const sql = db().$client
  sql.exec(`
    CREATE TEMP TABLE IF NOT EXISTS tern_generation AS
      SELECT coalesce(max(id), 0) AS highest, 0 AS generation FROM main.transactions;
    CREATE TEMP TRIGGER IF NOT EXISTS tern_insertion AFTER INSERT ON main.transactions BEGIN
      UPDATE tern_generation SET generation = generation + (NEW.id <= highest),
                                 highest = max(highest, NEW.id);
    END;
  `)
  const query = sql.prepare(
    "SELECT generation, data_version FROM tern_generation, pragma_data_version"
  )
  let previous = query.get()!
  return () => {
    if (db().$client !== sql) throw new Error("Money's ledger folder changed")
    const current = query.get()!
    const external = current.data_version !== previous.data_version
    if (external)
      sql.exec(`UPDATE tern_generation SET highest = max(highest,
      (SELECT coalesce(max(id), 0) FROM main.transactions))`)
    const changed = external || current.generation !== previous.generation
    previous = current
    return changed
  }
}
