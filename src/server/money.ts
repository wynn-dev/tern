import { randomId } from "./crypto";
import { getDb, hasSession } from "./db";
import { approval, digest, execute, phoneLinks, revokeClient, type Action } from "./florin";

export type Subject = `session:${string}` | `device:${string}` | `browser:${string}`;
type Binding = { client: string; context: string | null };

function lookup(subject: Subject) {
  return getDb().query<Binding, [string]>("SELECT client, context FROM money_clients WHERE subject = ?").get(subject);
}

function bind(subject: Subject) {
  const now = Date.now();
  getDb().query(`INSERT INTO money_clients (subject, client, touched) VALUES (?, ?, ?)
    ON CONFLICT(subject) DO UPDATE SET touched = excluded.touched WHERE touched < ?`)
    .run(subject, randomId(32), now, now - 3600_000);
}

export function acceptMoneySession(session: string, origin: string, signIn: boolean) {
  const db = getDb();
  const login = db.query<{ origin: string; pending: number }, [string]>("SELECT origin, pending FROM personal_logins WHERE session = ?").get(session);
  if (!login) return true;
  if (login.origin !== origin) return false;
  if (!login.pending) return true;
  if (!signIn || !phoneLinks) return false;
  try {
    return db.transaction(() => {
      if (!db.query("UPDATE personal_logins SET pending = 0 WHERE session = ? AND pending = 1").run(session).changes) return false;
      const subject = `session:${session}` as const;
      if (!hasSession(session) || lookup(subject)) return false;
      bind(subject);
      if (!phoneLinks?.signIn(lookup(subject)!.client)) throw new Error("Money unavailable");
      return true;
    })();
  } catch {
    return false;
  }
}

export function phoneManager(local: boolean, session: string | null, personal = false) {
  if (!phoneLinks || (session && !hasSession(session))) return null;
  const owner = !local && session ? lookup(`session:${session}`)?.client : undefined;
  if (!local && (!owner || phoneLinks.role(owner) !== "owner")) return null;
  return {
    personal: personal && !!owner,
    role(id: string) {
      const binding = lookup(`device:${id}`);
      return binding && phoneLinks?.role(binding.client);
    },
    allow(id: string, includeSettings = false) {
      if (!phoneLinks || (session && !hasSession(session))) return false;
      if (includeSettings && !personal) return false;
      if (owner && lookup(`session:${session}`)?.client !== owner) return false;
      const subject = `device:${id}` as const;
      bind(subject);
      return phoneLinks.allowPhone(lookup(subject)!.client, owner, includeSettings);
    },
  };
}

const pending = new Map<string, Set<AbortController>>();
let draining: Promise<void> | undefined;

export function drainRevocations() {
  return draining ??= drain().finally(() => { draining = undefined; });
}

async function drain() {
  try {
    const db = getDb();
    const cutoff = Date.now() - 30 * 86400_000;
    db.query(`UPDATE money_clients SET subject = NULL, context = NULL
      WHERE (subject LIKE 'browser:%' AND touched <= ?)
      OR (subject LIKE 'session:%' AND NOT EXISTS (SELECT 1 FROM sessions WHERE id = substr(subject, 9) AND created_at > ?))`)
      .run(cutoff, cutoff);
    const rows = db.query<{ client: string }, []>("SELECT client FROM money_clients WHERE subject IS NULL LIMIT 64").all();
    for (const { client } of rows) {
      await revokeClient(client);
      db.query("DELETE FROM money_clients WHERE client = ? AND subject IS NULL").run(client);
    }
  } catch {
    return;
  }
}

export function forgetMoney(subject: Subject, context?: string) {
  const saved = lookup(subject);
  if (context && saved && saved.context !== context) return "revoked";
  if (saved) {
    const removed = getDb().query("UPDATE money_clients SET subject = NULL, context = NULL WHERE client = ? AND context IS ?")
      .run(saved.client, saved.context);
    if (!removed.changes) return "revoked";
  }
  for (const controller of pending.get(subject) ?? []) controller.abort();
  void drainRevocations();
  return "unlinked";
}

export async function money(subject: Subject | null, request: AbortSignal, action?: Action, context?: string) {
  if (!subject) return { state: "unavailable" } as const;
  const db = getDb();
  if (!action) bind(subject);
  const saved = lookup(subject);
  const revoked = { state: "revoked" } as const;
  if (!saved || (action && (!context || context !== saved.context))) return revoked;
  const { client } = saved;
  const current = (statusMarker: string | null = null) => {
    const latest = lookup(subject);
    return latest?.client === client &&
      (latest.context === saved.context || (!action && statusMarker !== null && latest.context === statusMarker)) &&
      (!subject.startsWith("session:") || hasSession(subject.slice(8)));
  };
  const controller = new AbortController();
  const requests = pending.get(subject) ?? new Set<AbortController>();
  pending.set(subject, requests.add(controller));
  const timeout = action?.op === "request" && action.ownerOnly ? 600_000 : 6000;
  const signal = AbortSignal.any([request, controller.signal, AbortSignal.timeout(timeout)]);
  try {
    const link = await approval(client, signal);
    const marker = link.state === "linked" ? digest(`${client}:${link.context}:${link.sha256}`) : null;
    if (!current(marker)) return revoked;
    if (!action) {
      if (marker !== saved.context) db.query("UPDATE money_clients SET context = ? WHERE client = ? AND subject = ?").run(marker, client, subject);
      return link.state === "linked" ? { state: "linked", context: marker!, role: link.role, code: link.code, checkedSave: true, checkedDelete: true } as const : link;
    }
    if (link.state !== "linked" || marker !== context) return revoked;
    const result = await execute(client, link, action, signal);
    if (!result || !current()) return revoked;
    const after = await approval(client, signal);
    if (!current() || after.state !== "linked" || after.context !== link.context || after.sha256 !== link.sha256) return revoked;
    return { state: "linked", context, ...result } as const;
  } catch {
    if (!current()) return revoked;
    return { state: "unavailable", ...(!action && saved.context && { unlinkContext: saved.context }) } as const;
  } finally {
    requests.delete(controller);
    if (!requests.size) pending.delete(subject);
  }
}
