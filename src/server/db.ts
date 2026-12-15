import { Database } from "bun:sqlite";
import { join } from "node:path";
import { migrateCalendar } from "./calendar-db";
import { ensureDataDir, loadConfig, type Config } from "./config";
import { draftPreview } from "./mime";

export type Account = {
  id: string;
  email: string;
  name: string;
  color: string;
  token: string | null;
  history_id: string | null;
  status: string;
  error: string | null;
  created_at: number;
  /** Plain text, put under what you write from this account. */
  signature: string;
  /** The OAuth scopes the account granted, space-separated; null for one connected before Tern kept them. */
  scopes: string | null;
};

export type Address = { name: string; email: string };
export type Attachment = { id: string; filename: string; mimeType: string; size: number };

export type Message = {
  id: string;
  account_id: string;
  thread_id: string;
  internal_date: number;
  from_name: string;
  from_email: string;
  to: Address[];
  cc: Address[];
  subject: string;
  snippet: string;
  text: string;
  html: string;
  labels: string[];
  message_id: string;
  references: string;
  attachments: Attachment[];
  /**
   * A draft Tern wrote (GET of a thread only): the composer's id for it, sent or discarded too while Tern still knows
   * it, or null for a draft Tern didn't write. A phone holding a reply for Undo leaves out that reply's own draft by
   * it, not a draft begun beside it.
   */
  draft_id?: string | null;
};

export type Thread = {
  account_id: string;
  thread_id: string;
  subject: string;
  snippet: string;
  last_date: number;
  participants: Address[];
  count: number;
  unread: number;
  starred: number;
  in_inbox: number;
  in_sent: number;
  in_trash: number;
  in_spam: number;
  has_attachments: number;
  labels: string[];
  category: string | null;
  priority: number | null;
  summary: string | null;
  needs_reply: number | null;
  ai_at: number | null;
  /** In Drafts: the newest draft in it, as its row shows it. */
  draft?: { to: Address[]; snippet: string; date: number };
};

export const CATEGORIES = [
  "important",
  "personal",
  "work",
  "updates",
  "finance",
  "travel",
  "newsletters",
  "promotions",
  "social",
] as const;
export type Category = (typeof CATEGORIES)[number];

let db: Database;

export function openDb(path = join(ensureDataDir(), "tern.db")): Database {
  db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate();
  migrateCalendar(db);
  return db;
}

export const getDb = () => db;

function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL,
      token TEXT,
      history_id TEXT,
      status TEXT NOT NULL DEFAULT 'idle',
      error TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      rowid INTEGER PRIMARY KEY,
      id TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL,
      internal_date INTEGER NOT NULL,
      from_name TEXT NOT NULL DEFAULT '',
      from_email TEXT NOT NULL DEFAULT '',
      to_json TEXT NOT NULL DEFAULT '[]',
      cc_json TEXT NOT NULL DEFAULT '[]',
      subject TEXT NOT NULL DEFAULT '',
      snippet TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '',
      html TEXT NOT NULL DEFAULT '',
      labels TEXT NOT NULL DEFAULT '[]',
      message_id TEXT NOT NULL DEFAULT '',
      refs TEXT NOT NULL DEFAULT '',
      attachments TEXT NOT NULL DEFAULT '[]',
      UNIQUE(account_id, id)
    );
    CREATE INDEX IF NOT EXISTS messages_thread ON messages(account_id, thread_id, internal_date);

    CREATE TABLE IF NOT EXISTS threads (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      snippet TEXT NOT NULL DEFAULT '',
      last_date INTEGER NOT NULL,
      participants TEXT NOT NULL DEFAULT '[]',
      count INTEGER NOT NULL DEFAULT 0,
      unread INTEGER NOT NULL DEFAULT 0,
      starred INTEGER NOT NULL DEFAULT 0,
      in_inbox INTEGER NOT NULL DEFAULT 0,
      in_sent INTEGER NOT NULL DEFAULT 0,
      in_trash INTEGER NOT NULL DEFAULT 0,
      in_spam INTEGER NOT NULL DEFAULT 0,
      has_attachments INTEGER NOT NULL DEFAULT 0,
      labels TEXT NOT NULL DEFAULT '[]',
      category TEXT,
      priority INTEGER,
      summary TEXT,
      needs_reply INTEGER,
      ai_at INTEGER,
      PRIMARY KEY (account_id, thread_id)
    );
    CREATE INDEX IF NOT EXISTS threads_date ON threads(last_date DESC);
    CREATE INDEX IF NOT EXISTS threads_inbox ON threads(in_inbox, last_date DESC);
    CREATE INDEX IF NOT EXISTS threads_ai ON threads(ai_at);
    CREATE INDEX IF NOT EXISTS threads_page ON threads(last_date DESC, account_id DESC, thread_id DESC);

    CREATE TABLE IF NOT EXISTS labels (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      PRIMARY KEY (account_id, id)
    );

    -- threads you cleared in Tern, per local day: read while unread in the inbox, or taken out of it
    CREATE TABLE IF NOT EXISTS triage_threads (
      day TEXT NOT NULL,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      removed TEXT,
      PRIMARY KEY (day, account_id, thread_id)
    );
    -- the days you reached zero unread in the inbox: per account, and '' for All accounts
    CREATE TABLE IF NOT EXISTS zero_days (
      scope TEXT NOT NULL,
      day TEXT NOT NULL,
      PRIMARY KEY (scope, day)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS personal_logins (
      session TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      origin TEXT NOT NULL,
      pending INTEGER NOT NULL DEFAULT 1
    );
    -- paired phones: only a SHA-256 of each device token is kept
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS money_clients (
      client TEXT PRIMARY KEY,
      subject TEXT UNIQUE,
      context TEXT,
      touched INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS money_unpair AFTER DELETE ON devices BEGIN
      UPDATE money_clients SET subject = NULL, context = NULL WHERE subject = 'device:' || old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS money_logout AFTER DELETE ON sessions BEGIN
      UPDATE money_clients SET subject = NULL, context = NULL WHERE subject = 'session:' || old.id;
    END;

    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      subject, sender, body, content='messages', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(rowid, subject, sender, body) VALUES (new.rowid, new.subject, new.from_name || ' ' || new.from_email, new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, subject, sender, body) VALUES ('delete', old.rowid, old.subject, old.from_name || ' ' || old.from_email, old.text);
    END;
    CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF subject, text ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, subject, sender, body) VALUES ('delete', old.rowid, old.subject, old.from_name || ' ' || old.from_email, old.text);
      INSERT INTO messages_fts(rowid, subject, sender, body) VALUES (new.rowid, new.subject, new.from_name || ' ' || new.from_email, new.text);
    END;
  `);  migrateCompose();
}

/** What writing mail needs: each account's signature, and files attached to messages not sent yet. */
function migrateCompose() {
  const cols = (db.query("PRAGMA table_info(accounts)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("signature")) db.exec("ALTER TABLE accounts ADD COLUMN signature TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      data BLOB NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS outbox (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      input TEXT NOT NULL,
      draft TEXT,
      send_at INTEGER NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      thread_id TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      draft TEXT NOT NULL,
      input TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      gmail_account TEXT,
      gmail_id TEXT,
      message_id TEXT,
      error TEXT,
      closed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS drafts_message ON drafts (gmail_account, message_id);
    -- drafts a held send went from, by the composer's id: no content, kept 30 days (outbox rows go after one)
    CREATE TABLE IF NOT EXISTS sent_drafts (
      draft_id TEXT PRIMARY KEY,
      send_id TEXT NOT NULL,
      sent_at INTEGER NOT NULL,
      thread_id TEXT
    );
  `);
  // made before it kept the conversation each went into
  const sentCols = (db.query("PRAGMA table_info(sent_drafts)").all() as { name: string }[]).map((c) => c.name);
  if (!sentCols.includes("thread_id")) db.exec("ALTER TABLE sent_drafts ADD COLUMN thread_id TEXT");
}

// ---------- accounts ----------

const ACCOUNT_COLORS = ["#6366f1", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#8b5cf6", "#ef4444", "#84cc16"];

export function listAccounts(): Account[] {
  return db.query("SELECT * FROM accounts ORDER BY created_at").all() as Account[];
}

export function getAccount(id: string): Account | null {
  return db.query("SELECT * FROM accounts WHERE id = ?").get(id) as Account | null;
}

export function upsertAccount(a: { id: string; email: string; name: string; token: string | null }): Account {
  const existing = db.query("SELECT * FROM accounts WHERE email = ?").get(a.email) as Account | null;
  if (existing) {
    db.query("UPDATE accounts SET token = ?, name = ?, status = 'idle', error = NULL WHERE id = ?").run(a.token, a.name, existing.id);
    return getAccount(existing.id)!;
  }
  const n = (db.query("SELECT COUNT(*) AS n FROM accounts").get() as { n: number }).n;
  db.query("INSERT INTO accounts (id, email, name, color, token, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    a.id, a.email, a.name, ACCOUNT_COLORS[n % ACCOUNT_COLORS.length], a.token, Date.now(),
  );
  return getAccount(a.id)!;
}

export function updateAccount(id: string, patch: Partial<Pick<Account, "token" | "history_id" | "status" | "error" | "name" | "color" | "signature" | "scopes">>) {
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return;
  db.query(`UPDATE accounts SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => patch[k] ?? null), id);
}

export function deleteAccount(id: string) {
  db.transaction(() => {
    db.query("DELETE FROM messages WHERE account_id = ?").run(id);
    db.query("DELETE FROM triage_threads WHERE account_id = ?").run(id);
    db.query("DELETE FROM zero_days WHERE scope = ?").run(id);
    db.query("DELETE FROM accounts WHERE id = ?").run(id);
  })();
}

// ---------- messages & threads ----------

type MessageRow = Omit<Message, "to" | "cc" | "labels" | "attachments" | "references"> & {
  to_json: string; cc_json: string; labels: string; attachments: string; refs: string;
};

const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  account_id: r.account_id,
  thread_id: r.thread_id,
  internal_date: r.internal_date,
  from_name: r.from_name,
  from_email: r.from_email,
  to: JSON.parse(r.to_json),
  cc: JSON.parse(r.cc_json),
  subject: r.subject,
  snippet: r.snippet,
  text: r.text,
  html: r.html,
  labels: JSON.parse(r.labels),
  message_id: r.message_id,
  references: r.refs,
  attachments: JSON.parse(r.attachments),
});

export function upsertMessages(msgs: Message[]) {
  if (!msgs.length) return;
  const ins = db.query(`
    INSERT INTO messages (id, account_id, thread_id, internal_date, from_name, from_email, to_json, cc_json, subject, snippet, text, html, labels, message_id, refs, attachments)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, id) DO UPDATE SET labels = excluded.labels, snippet = excluded.snippet
  `);
  const touched = new Set<string>();
  db.transaction(() => {
    for (const m of msgs) {
      ins.run(m.id, m.account_id, m.thread_id, m.internal_date, m.from_name, m.from_email, JSON.stringify(m.to), JSON.stringify(m.cc),
        m.subject, m.snippet, m.text, m.html, JSON.stringify(m.labels), m.message_id, m.references, JSON.stringify(m.attachments));
      touched.add(`${m.account_id}\u0000${m.thread_id}`);
    }
    for (const key of touched) {
      const [a, t] = key.split("\u0000");
      rebuildThread(a, t);
    }
  })();
  return [...touched].map((k) => k.split("\u0000") as [string, string]);
}

export function setMessageLabels(accountId: string, messageId: string, labels: string[]) {
  const r = db.query("UPDATE messages SET labels = ? WHERE account_id = ? AND id = ? RETURNING thread_id").get(
    JSON.stringify(labels), accountId, messageId,
  ) as { thread_id: string } | null;
  if (r) rebuildThread(accountId, r.thread_id);
  return r?.thread_id ?? null;
}

export function deleteMessage(accountId: string, messageId: string) {
  const r = db.query("DELETE FROM messages WHERE account_id = ? AND id = ? RETURNING thread_id").get(accountId, messageId) as
    | { thread_id: string }
    | null;
  if (r) rebuildThread(accountId, r.thread_id);
  return r?.thread_id ?? null;
}

export function hasMessage(accountId: string, id: string) {
  return !!db.query("SELECT 1 FROM messages WHERE account_id = ? AND id = ?").get(accountId, id);
}

/** The account wrote this message: Gmail filed it as sent, or it's from the account's own address. */
const fromMe = (m: Pick<Message, "from_email" | "labels">, email: string | undefined) =>
  m.labels.includes("SENT") || (!!email && m.from_email.toLowerCase() === email.toLowerCase());

const accountEmail = (accountId: string) =>
  (db.query("SELECT email FROM accounts WHERE id = ?").get(accountId) as { email: string } | null)?.email;

/**
 * Recompute a thread's summary row from its messages; drops it when none are left.
 * A thread whose last message is the account's own has been answered, so it leaves Needs reply;
 * a draft doesn't count, since it hasn't been sent.
 */
export function rebuildThread(accountId: string, threadId: string) {
  const rows = db
    .query("SELECT * FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY internal_date")
    .all(accountId, threadId) as MessageRow[];
  if (!rows.length) {
    db.query("DELETE FROM threads WHERE account_id = ? AND thread_id = ?").run(accountId, threadId);
    return;
  }
  const msgs = rows.map(toMessage);
  const all = new Set(msgs.flatMap((m) => m.labels));
  const last = msgs.at(-1)!;
  const seen = new Map<string, Address>();
  for (const m of msgs) if (m.from_email && !seen.has(m.from_email)) seen.set(m.from_email, { name: m.from_name, email: m.from_email });
  const any = (l: string) => (msgs.some((m) => m.labels.includes(l)) ? 1 : 0);
  const every = (l: string) => (msgs.every((m) => m.labels.includes(l)) ? 1 : 0);
  const lastSent = msgs.findLast((m) => !m.labels.includes("DRAFT"));
  const answered = lastSent && fromMe(lastSent, accountEmail(accountId)) ? 1 : 0;
  db.query(`
    INSERT INTO threads (account_id, thread_id, subject, snippet, last_date, participants, count, unread, starred, in_inbox, in_sent, in_trash, in_spam, has_attachments, labels)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, thread_id) DO UPDATE SET
      subject = excluded.subject, snippet = excluded.snippet, last_date = excluded.last_date, participants = excluded.participants,
      count = excluded.count, unread = excluded.unread, starred = excluded.starred, in_inbox = excluded.in_inbox, in_sent = excluded.in_sent,
      in_trash = excluded.in_trash, in_spam = excluded.in_spam, has_attachments = excluded.has_attachments, labels = excluded.labels,
      ai_at = CASE WHEN threads.last_date < excluded.last_date THEN NULL ELSE threads.ai_at END,
      needs_reply = CASE WHEN ? THEN 0 ELSE threads.needs_reply END
  `).run(
    accountId, threadId, msgs[0].subject || last.subject, last.snippet, last.internal_date, JSON.stringify([...seen.values()].slice(0, 6)),
    msgs.length, any("UNREAD"), any("STARRED"), any("INBOX"), any("SENT"), every("TRASH"), any("SPAM"),
    msgs.some((m) => m.attachments.length) ? 1 : 0, JSON.stringify([...all]), answered,
  );
}

type ThreadRow = Omit<Thread, "participants" | "labels"> & { participants: string; labels: string };
const toThread = (r: ThreadRow): Thread => ({ ...r, participants: JSON.parse(r.participants), labels: JSON.parse(r.labels) });

/** `unread`: only unread threads, for the Inbox's Unread view. */
export type ThreadQuery = { view: string; account?: string; q?: string; unread?: boolean; cursor?: string; limit?: number };

/**
 * Where the next page starts: the last thread's (last_date, account_id, thread_id), which is unique,
 * so threads that share a timestamp are neither skipped nor repeated across pages.
 */
export const threadCursor = (t: Pick<Thread, "last_date" | "account_id" | "thread_id">) =>
  Buffer.from(JSON.stringify([t.last_date, t.account_id, t.thread_id])).toString("base64url");

export function parseCursor(c: string): [number, string, string] | null {
  try {
    const v = JSON.parse(Buffer.from(c, "base64url").toString());
    return Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "string" && typeof v[2] === "string" ? [v[0], v[1], v[2]] : null;
  } catch {
    return null;
  }
}

export function queryThreads({ view, account, q, unread, cursor, limit = 60 }: ThreadQuery): Thread[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (view === "inbox") where.push("t.in_inbox = 1 AND t.in_trash = 0 AND t.in_spam = 0");
  else if (view === "starred") where.push("t.starred = 1 AND t.in_trash = 0 AND t.in_spam = 0");
  else if (view === "sent") where.push("t.in_sent = 1 AND t.in_trash = 0");
  else if (view === "trash") where.push("t.in_trash = 1");
  else if (view === "spam") where.push("t.in_spam = 1");
  else if (view === "all") where.push("t.in_trash = 0 AND t.in_spam = 0");
  else if (view === "drafts") where.push("t.in_trash = 0 AND EXISTS (SELECT 1 FROM json_each(t.labels) WHERE value = 'DRAFT')");
  else if (view === "needs-reply") where.push("t.needs_reply = 1 AND t.in_inbox = 1 AND t.in_trash = 0 AND t.in_spam = 0");
  else if (view.startsWith("category:")) {
    where.push("t.category = ? AND t.in_inbox = 1 AND t.in_trash = 0 AND t.in_spam = 0");
    args.push(view.slice(9));
  } else if (view.startsWith("label:")) {
    // by name, so a label that several accounts share is one view; Gmail's label ids are per account
    where.push(`t.in_trash = 0 AND t.in_spam = 0 AND EXISTS (SELECT 1 FROM json_each(t.labels) j
      JOIN labels l ON l.account_id = t.account_id AND l.id = j.value WHERE l.name = ?)`);
    args.push(view.slice(6));
  }
  if (unread) where.push("t.unread = 1");
  if (account) {
    where.push("t.account_id = ?");
    args.push(account);
  }
  const after = cursor ? parseCursor(cursor) : null;
  if (cursor && !after) throw new Error("Bad cursor");
  if (after) {
    where.push("(t.last_date, t.account_id, t.thread_id) < (?, ?, ?)");
    args.push(...after);
  }
  if (q?.trim()) {
    where.push(`EXISTS (SELECT 1 FROM messages m JOIN messages_fts f ON f.rowid = m.rowid
      WHERE messages_fts MATCH ? AND m.account_id = t.account_id AND m.thread_id = t.thread_id)`);
    args.push(ftsQuery(q));
  }
  const sql = `SELECT t.* FROM threads t ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY t.last_date DESC, t.account_id DESC, t.thread_id DESC LIMIT ?`;
  const threads = (db.query(sql).all(...args, limit) as ThreadRow[]).map(toThread);
  if (view === "drafts") for (const t of threads) t.draft = newestDraft(t.account_id, t.thread_id);
  return threads;
}

/** A thread's newest draft, as Drafts lists it: who it's to, how it starts, when it was saved. */
function newestDraft(accountId: string, threadId: string): Thread["draft"] {
  const r = db
    .query(`SELECT to_json, snippet, text, internal_date FROM messages WHERE account_id = ? AND thread_id = ?
      AND EXISTS (SELECT 1 FROM json_each(labels) WHERE value = 'DRAFT') ORDER BY internal_date DESC LIMIT 1`)
    .get(accountId, threadId) as { to_json: string; snippet: string; text: string; internal_date: number } | null;
  // what you wrote: a reply's draft holds its quote, which Gmail's snippet (and the demo's) starts on when it's new
  return r ? { to: JSON.parse(r.to_json), snippet: draftPreview(r.text, r.snippet), date: r.internal_date } : undefined;
}

/** Turn free text into a safe FTS5 prefix query: `foo bar` → `"foo"* "bar"*`. */
function ftsQuery(q: string) {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `"${w.replace(/"/g, '""')}"*`)
    .join(" ");
}

export const hasThread = (accountId: string, threadId: string) =>
  !!db.query("SELECT 1 FROM threads WHERE account_id = ? AND thread_id = ?").get(accountId, threadId);

export function getThread(accountId: string, threadId: string): { thread: Thread; messages: Message[] } | null {
  const t = db.query("SELECT * FROM threads WHERE account_id = ? AND thread_id = ?").get(accountId, threadId) as ThreadRow | null;
  if (!t) return null;
  const rows = db
    .query("SELECT * FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY internal_date")
    .all(accountId, threadId) as MessageRow[];
  const messages = rows.map(toMessage);
  const drafts = messages.filter((m) => m.labels.includes("DRAFT"));
  if (drafts.length) {
    // an open draft wins over a closed one on the same message (reopened after Gmail kept a copy it should have dropped)
    const ours = db
      .query(`SELECT id, message_id FROM drafts WHERE gmail_account = ? AND message_id IN (${drafts.map(() => "?").join(",")}) ORDER BY closed DESC, updated_at`)
      .all(accountId, ...drafts.map((m) => m.id)) as { id: string; message_id: string }[];
    const by = new Map(ours.map((d) => [d.message_id, d.id]));
    // null for one Tern didn't write (begun in Gmail): a Tern from before these ids sends none at all, and a phone
    // tells the two apart by that
    for (const m of drafts) m.draft_id = by.get(m.id) ?? null;
  }
  return { thread: toThread(t), messages };
}

export function getMessage(accountId: string, id: string): Message | null {
  const r = db.query("SELECT * FROM messages WHERE account_id = ? AND id = ?").get(accountId, id) as MessageRow | null;
  return r && toMessage(r);
}

export function threadMessages(accountId: string, threadId: string): Message[] {
  return (db.query("SELECT * FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY internal_date").all(accountId, threadId) as MessageRow[]).map(toMessage);
}

export type Counts = {
  /** `inbox` is every thread in the inbox, read or not: zero is inbox zero. */
  accounts: Record<string, { inbox: number; inboxUnread: number; needsReply: number; drafts: number; categories: Record<string, number> }>;
  /** Unread per smart view across all accounts; each account's own are in `accounts[id].categories`. */
  categories: Record<string, number>;
};

export function counts(): Counts {
  const rows = db.query(`
    SELECT account_id,
      SUM(CASE WHEN in_inbox = 1 AND in_trash = 0 AND in_spam = 0 THEN 1 ELSE 0 END) AS inbox,
      SUM(CASE WHEN in_inbox = 1 AND in_trash = 0 AND in_spam = 0 AND unread = 1 THEN 1 ELSE 0 END) AS inbox_unread,
      SUM(CASE WHEN in_inbox = 1 AND in_trash = 0 AND in_spam = 0 AND needs_reply = 1 THEN 1 ELSE 0 END) AS needs_reply,
      SUM(CASE WHEN in_trash = 0 AND EXISTS (SELECT 1 FROM json_each(labels) WHERE value = 'DRAFT') THEN 1 ELSE 0 END) AS drafts
    FROM threads GROUP BY account_id
  `).all() as { account_id: string; inbox: number; inbox_unread: number; needs_reply: number; drafts: number }[];
  const cats = db.query(`
    SELECT account_id, category, COUNT(*) AS n FROM threads
    WHERE category IS NOT NULL AND in_inbox = 1 AND in_trash = 0 AND in_spam = 0 AND unread = 1 GROUP BY account_id, category
  `).all() as { account_id: string; category: string; n: number }[];
  const out: Counts = {
    accounts: Object.fromEntries(rows.map((r) => [r.account_id, { inbox: r.inbox, inboxUnread: r.inbox_unread, needsReply: r.needs_reply, drafts: r.drafts, categories: {} }])),
    categories: {},
  };
  for (const c of cats) {
    out.categories[c.category] = (out.categories[c.category] ?? 0) + c.n;
    out.accounts[c.account_id].categories[c.category] = c.n;
  }
  return out;
}

/** Inbox threads from the last `days` days the AI hasn't looked at since their last message. */
export function unclassifiedThreads(limit: number, days = 14): Thread[] {
  return (db.query(`SELECT * FROM threads WHERE ai_at IS NULL AND in_inbox = 1 AND in_trash = 0 AND in_spam = 0 AND last_date > ?
    ORDER BY last_date DESC LIMIT ?`).all(Date.now() - days * 86400_000, limit) as ThreadRow[]).map(toThread);
}

export function setThreadAi(accountId: string, threadId: string, ai: { category: string; priority: number; summary: string; needs_reply: boolean }) {
  // the AI reads the whole thread and can still say "reply"; a thread you answered last isn't waiting on you
  const last = ai.needs_reply
    ? (db.query(`SELECT from_email, labels FROM messages WHERE account_id = ? AND thread_id = ?
        AND NOT EXISTS (SELECT 1 FROM json_each(labels) WHERE value = 'DRAFT') ORDER BY internal_date DESC LIMIT 1`)
        .get(accountId, threadId) as { from_email: string; labels: string } | null)
    : null;
  const needsReply = ai.needs_reply && !(last && fromMe({ from_email: last.from_email, labels: JSON.parse(last.labels) }, accountEmail(accountId)));
  db.query("UPDATE threads SET category = ?, priority = ?, summary = ?, needs_reply = ?, ai_at = ? WHERE account_id = ? AND thread_id = ?").run(
    ai.category, ai.priority, ai.summary, needsReply ? 1 : 0, Date.now(), accountId, threadId,
  );
}

export function replaceLabels(accountId: string, labels: { id: string; name: string; type: string }[]) {
  db.transaction(() => {
    db.query("DELETE FROM labels WHERE account_id = ?").run(accountId);
    const ins = db.query("INSERT INTO labels (account_id, id, name, type) VALUES (?, ?, ?, ?)");
    for (const l of labels) ins.run(accountId, l.id, l.name, l.type);
  })();
}

export function userLabels() {
  return db.query("SELECT account_id, id, name FROM labels WHERE type = 'user' ORDER BY name").all() as { account_id: string; id: string; name: string }[];
}

// ---------- sessions ----------

export function createSession(id: string, verified: Config, personalOrigin: string | null) {
  return db.transaction(() => {
    const current = loadConfig();
    if (verified.passwordHash !== current.passwordHash || verified.personal !== current.personal) return false;
    db.query("INSERT INTO sessions (id, created_at) VALUES (?, ?)").run(id, Date.now());
    if (personalOrigin) db.query("INSERT INTO personal_logins (session, origin) VALUES (?, ?)").run(id, personalOrigin);
    return true;
  }).immediate();
}
export function hasSession(id: string) {
  return !!db.query("SELECT 1 FROM sessions WHERE id = ? AND created_at > ?").get(id, Date.now() - 30 * 86400_000);
}
export function deleteSession(id: string) {
  db.query("DELETE FROM sessions WHERE id = ?").run(id);
}

// ---------- writing mail ----------

export type Upload = { id: string; filename: string; mimeType: string; size: number };

export function saveUpload(u: Upload & { data: Uint8Array }) {
  db.query("INSERT INTO uploads (id, filename, mime_type, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    u.id, u.filename, u.mimeType, u.size, u.data, Date.now(),
  );
}

export function getUpload(id: string): (Upload & { data: Uint8Array }) | null {
  const r = db.query("SELECT id, filename, mime_type, size, data FROM uploads WHERE id = ?").get(id) as
    | { id: string; filename: string; mime_type: string; size: number; data: Uint8Array }
    | null;
  return r && { id: r.id, filename: r.filename, mimeType: r.mime_type, size: r.size, data: r.data };
}

export function deleteUploads(ids: string[]) {
  const del = db.query("DELETE FROM uploads WHERE id = ?");
  db.transaction(() => ids.forEach((id) => del.run(id)))();
}

/** Files attached to something never sent, after `days`; a draft still in Drafts keeps its files however old. */
export function pruneUploads(days = 30) {
  db.query(`
    DELETE FROM uploads WHERE created_at < ? AND id NOT IN (
      SELECT json_extract(f.value, '$.upload') FROM drafts, json_each(drafts.input, '$.attachments') f
        WHERE drafts.closed = 0 AND json_valid(drafts.input) AND json_extract(f.value, '$.upload') IS NOT NULL
    )
  `).run(Date.now() - days * 86400_000);
}

/**
 * A send held for Undo, kept on disk so a restart (an update, a crash) doesn't lose it: `held` until it goes,
 * `sending` while Gmail has it, then `sent` or `failed`. `input` is what was asked to send; `draft` is the composer's
 * own copy, handed back if it fails so it can open again as it was.
 */
export type OutboxRow = {
  id: string; accountId: string; input: string; draft: string | null; sendAt: number;
  status: "held" | "sending" | "sent" | "failed"; error: string | null; threadId: string | null; updatedAt: number;
};

const outboxRow = (r: Record<string, unknown> | null): OutboxRow | null =>
  r && {
    id: r.id as string, accountId: r.account_id as string, input: r.input as string, draft: r.draft as string | null, sendAt: r.send_at as number,
    status: r.status as OutboxRow["status"], error: r.error as string | null, threadId: r.thread_id as string | null, updatedAt: r.updated_at as number,
  };

export function holdSend(o: { id: string; accountId: string; input: string; draft?: string; sendAt: number }) {
  db.query("INSERT INTO outbox (id, account_id, input, draft, send_at, status, updated_at) VALUES (?, ?, ?, ?, ?, 'held', ?)").run(
    o.id, o.accountId, o.input, o.draft ?? null, o.sendAt, Date.now(),
  );
}

export const getOutbox = (id: string) => outboxRow(db.query("SELECT * FROM outbox WHERE id = ?").get(id) as Record<string, unknown> | null);

export const listOutbox = () => (db.query("SELECT * FROM outbox ORDER BY send_at").all() as Record<string, unknown>[]).map((r) => outboxRow(r)!);

/**
 * The send already made from this draft (the composer's id), if one is held, going or gone: a send asked for again
 * after its answer was lost (the connection dropped as Tern took it) is that one, not a second copy of the message.
 */
export const outboxForDraft = (draftId: string) =>
  outboxRow(db.query("SELECT * FROM outbox WHERE draft IS NOT NULL AND json_valid(draft) AND json_extract(draft, '$.id') = ? AND status IN ('held', 'sending', 'sent') ORDER BY updated_at DESC LIMIT 1").get(draftId) as Record<string, unknown> | null);

/**
 * A phone can ask again for a send whose answer it lost long after Tern let go of the send's outbox row (out of reach
 * for days): which draft each went from is kept, alone, for 30 days, so it's still that send and not a second message.
 */
export const draftSent = (draftId: string, sendId: string, threadId?: string) =>
  db.query("INSERT OR REPLACE INTO sent_drafts (draft_id, send_id, sent_at, thread_id) VALUES (?, ?, ?, ?)").run(draftId, sendId, Date.now(), threadId ?? null);
/** The send made from this draft, and the conversation it went into (none for one kept before Tern noted it). */
export function sentFromDraft(draftId: string): { id: string; threadId?: string } | null {
  const r = db.query("SELECT send_id, thread_id FROM sent_drafts WHERE draft_id = ?").get(draftId) as { send_id: string; thread_id: string | null } | null;
  return r && { id: r.send_id, threadId: r.thread_id ?? undefined };
}

/** Move a send from one state to the next; false when it wasn't in `from` (taken back, or already moved on). */
export function moveSend(id: string, from: OutboxRow["status"], to: OutboxRow["status"], p: { error?: string; threadId?: string } = {}) {
  return db.query("UPDATE outbox SET status = ?, error = ?, thread_id = COALESCE(?, thread_id), updated_at = ? WHERE id = ? AND status = ?")
    .run(to, p.error ?? null, p.threadId ?? null, Date.now(), id, from).changes > 0;
}

/** Forget a send: one taken back while held (`status` held), or a failed one whose draft was opened again. */
export function dropSend(id: string, status?: OutboxRow["status"]) {
  return (status
    ? db.query("DELETE FROM outbox WHERE id = ? AND status = ?").run(id, status)
    : db.query("DELETE FROM outbox WHERE id = ?").run(id)
  ).changes > 0;
}

/**
 * Sends that went, after a day (long enough for a closed tab to hear how they went); failed ones, and the record of
 * which drafts were sent, after 30.
 */
export function pruneOutbox() {
  db.query("DELETE FROM outbox WHERE (status = 'sent' AND updated_at < ?) OR (status = 'failed' AND updated_at < ?)").run(
    Date.now() - 86400_000, Date.now() - 30 * 86400_000,
  );
  db.query("DELETE FROM sent_drafts WHERE sent_at < ?").run(Date.now() - 30 * 86400_000);
}

/**
 * A draft as the composer last saved it, kept here first so neither a restart nor Gmail being away loses it, and
 * copied to Gmail's drafts after (`synced_at` is the save Gmail has). `gmail_*` say where its Gmail copy is: the
 * account (From can change), the draft, and the message that holds it now. One sent or discarded is `closed`, and
 * stays a day, so a save that was on its way as it went can't bring it back.
 */
export type DraftRow = {
  id: string; accountId: string; draft: string; input: string; updatedAt: number; syncedAt: number | null;
  gmailAccount: string | null; gmailId: string | null; messageId: string | null; error: string | null; closed: boolean;
};

const draftRow = (r: Record<string, unknown> | null): DraftRow | null =>
  r && {
    id: r.id as string, accountId: r.account_id as string, draft: r.draft as string, input: r.input as string, updatedAt: r.updated_at as number,
    syncedAt: r.synced_at as number | null, gmailAccount: r.gmail_account as string | null, gmailId: r.gmail_id as string | null,
    messageId: r.message_id as string | null, error: r.error as string | null, closed: !!r.closed,
  };

export const getDraft = (id: string) => draftRow(db.query("SELECT * FROM drafts WHERE id = ?").get(id) as Record<string, unknown> | null);

/** The draft of ours whose Gmail copy is this message, if any. */
export const draftForMessage = (accountId: string, messageId: string) =>
  draftRow(db.query("SELECT * FROM drafts WHERE gmail_account = ? AND message_id = ? AND closed = 0").get(accountId, messageId) as Record<string, unknown> | null);

/** Drafts Gmail doesn't have as they are now. */
export const unsyncedDrafts = () =>
  (db.query("SELECT * FROM drafts WHERE closed = 0 AND (synced_at IS NULL OR synced_at < updated_at)").all() as Record<string, unknown>[]).map((r) => draftRow(r)!);

/** Keep what the composer holds; false for a draft that's been sent or discarded. */
export function putDraft(d: { id: string; accountId: string; draft: string; input: string; gmail?: { account: string; id: string; messageId: string } }) {
  const now = Date.now();
  return db.query(`
    INSERT INTO drafts (id, account_id, draft, input, updated_at, synced_at, gmail_account, gmail_id, message_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET account_id = excluded.account_id, draft = excluded.draft, input = excluded.input,
      -- always later than the last save, so one in the same millisecond as a sync still counts as unsynced
      updated_at = MAX(excluded.updated_at, drafts.updated_at + 1)
    WHERE drafts.closed = 0
  `).run(d.id, d.accountId, d.draft, d.input, now, d.gmail ? now : null, d.gmail?.account ?? null, d.gmail?.id ?? null, d.gmail?.messageId ?? null).changes > 0;
}

/** Gmail has the draft as it was saved at `at`, in this account, draft and message (or none: it's gone from Gmail). */
export function draftSynced(id: string, at: number, gmail: { account: string; id: string; messageId: string } | null, error?: string) {
  db.query("UPDATE drafts SET synced_at = ?, gmail_account = ?, gmail_id = ?, message_id = ?, error = ? WHERE id = ?").run(
    error ? null : at, gmail?.account ?? null, gmail?.id ?? null, gmail?.messageId ?? null, error ?? null, id,
  );
}

export const draftFailed = (id: string, error: string) => db.query("UPDATE drafts SET error = ? WHERE id = ?").run(error, id);
/** It's been sent or discarded: no save brings it back. False when it already was, or never was. */
export const closeDraft = (id: string) => db.query("UPDATE drafts SET closed = 1, updated_at = ? WHERE id = ? AND closed = 0").run(Date.now(), id).changes > 0;
/** Closed drafts after a day. */
export const pruneDrafts = () => db.query("DELETE FROM drafts WHERE closed = 1 AND updated_at < ?").run(Date.now() - 86400_000);

export type Contact = { name: string; email: string; score: number };

const AUTOMATED = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|bounces?|postmaster)([+.-]|@)|@(bounce|email|mail|mailer|notifications?)\.[^.]+\.[^.]+$/i;

let contactsCache: { at: string; list: Contact[] } | null = null;

/**
 * The people in your mail, best first: whom you've written to counts three times what writing to you does, and
 * either fades over a few months. Senders that are machines (noreply@, notifications@) are left out unless you've
 * written to them. Their name is the last one they went by. Kept until the mail changes.
 */
export function contacts(limit = 3000): Contact[] {
  const stamp = db.query("SELECT COALESCE(MAX(rowid), 0) || ':' || COUNT(*) AS at FROM messages").get() as { at: string };
  if (contactsCache?.at === stamp.at) return contactsCache.list;
  const now = Date.now();
  const rows = db.query(`
    WITH c(email, name, w, at) AS (
      SELECT lower(from_email), from_name, 1, internal_date FROM messages
        WHERE from_email != '' AND NOT EXISTS (SELECT 1 FROM json_each(labels) WHERE value IN ('SENT', 'SPAM', 'DRAFT'))
      UNION ALL
      SELECT lower(json_extract(j.value, '$.email')), json_extract(j.value, '$.name'), 3, m.internal_date
        FROM messages m, json_each(m.to_json) j WHERE EXISTS (SELECT 1 FROM json_each(m.labels) WHERE value = 'SENT')
      UNION ALL
      SELECT lower(json_extract(j.value, '$.email')), json_extract(j.value, '$.name'), 3, m.internal_date
        FROM messages m, json_each(m.cc_json) j WHERE EXISTS (SELECT 1 FROM json_each(m.labels) WHERE value = 'SENT')
    )
    SELECT email,
      MAX(CASE WHEN name != '' THEN printf('%020d', at) || name END) AS named,
      SUM(w / (1.0 + (? - at) / 86400000.0 / 60)) AS score,
      MAX(w) AS wrote
    FROM c WHERE email LIKE '%_@_%' GROUP BY email
  `).all(now) as { email: string; named: string | null; score: number; wrote: number }[];
  const list = rows
    .filter((r) => r.wrote === 3 || !AUTOMATED.test(r.email))
    .map((r) => ({ email: r.email, name: r.named?.slice(20) ?? "", score: Math.round(r.score * 1000) / 1000 }))
    .sort((a, b) => b.score - a.score || a.email.localeCompare(b.email))
    .slice(0, limit);
  contactsCache = { at: stamp.at, list };
  return list;
}

// ---------- paired devices ----------

export type Device = { id: string; name: string; token_hash: string; created_at: number; last_seen: number };

export function createDevice(d: { id: string; name: string; tokenHash: string; now: number }) {
  db.query("INSERT INTO devices (id, name, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?)").run(d.id, d.name, d.tokenHash, d.now, d.now);
}
export function listDevices() {
  return db.query("SELECT * FROM devices ORDER BY created_at").all() as Device[];
}
export function touchDevice(id: string, now: number) {
  db.query("UPDATE devices SET last_seen = ? WHERE id = ?").run(now, id);
}
/** False when there was no such device. */
export function deleteDevice(id: string) {
  return db.query("DELETE FROM devices WHERE id = ?").run(id).changes > 0;
}
