/** The shapes Tern's server sends (src/server in the repo root; the web app's src/web/lib/api.ts has the same). */
export type Address = { name: string; email: string };
export type Attachment = { id: string; filename: string; mimeType: string; size: number };
export type Account = { id: string; email: string; name: string; color: string; status: string; error: string | null; connected: boolean };
export type Thread = {
  account_id: string; thread_id: string; subject: string; snippet: string; last_date: number; participants: Address[];
  count: number; unread: number; starred: number; in_inbox: number; in_sent: number; in_trash: number; in_spam: number;
  has_attachments: number; labels: string[]; category: string | null; priority: number | null; summary: string | null;
  needs_reply: number | null; ai_at: number | null;
};
export type Message = {
  id: string; account_id: string; thread_id: string; internal_date: number; from_name: string; from_email: string;
  to: Address[]; cc: Address[]; subject: string; snippet: string; text: string; html: string; labels: string[];
  message_id: string; references: string; attachments: Attachment[];
};
export type Counts = {
  accounts: Record<string, { inbox: number; inboxUnread: number; needsReply: number; categories: Record<string, number> }>;
  categories: Record<string, number>;
};
export type AccountsResponse = { accounts: Account[]; counts: Counts; labels: { account_id: string; id: string; name: string }[] };
export type Action = "archive" | "inbox" | "star" | "unstar" | "read" | "unread" | "trash" | "untrash" | "spam" | "notspam";
export type Session = { authed: boolean; passwordRequired: boolean; demo: boolean };
export type Stats = { today: string; cleared: number; zeroToday: boolean; streak: number };
export type SendInput = {
  accountId: string; to: string; cc?: string; bcc?: string; subject: string; text: string; threadId?: string;
  /** A draft written in Gmail, its body untouched: Gmail's own HTML goes, not the plain text. */
  html?: string;
  /** A reply: the message quoted under it. A forward: the message carried under it. Both by id. */
  quote?: string; forward?: string;
  /** Files to send: a forwarded message's own, by its id and theirs, or one uploaded (a Gmail draft's files). */
  attachments?: ({ message: string; id: string } | { upload: string })[];
  /** Hold it this long on the server first, so it can still be taken back (DELETE /api/send/:id). */
  delayMs?: number;
};
export type SendEvent = { type: "send"; id: string; status: "sent" | "failed"; accountId: string; threadId?: string; error?: string };
export type TernEvent =
  | { type: "threads"; keys: [string, string][] }
  | { type: "account"; accountId: string }
  | { type: "ai"; keys: [string, string][] }
  | { type: "sync"; accountId: string; status: string; progress?: number }
  | SendEvent;

export const threadKey = (t: { account_id: string; thread_id: string }) => `${t.account_id}:${t.thread_id}`;
