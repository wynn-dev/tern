// Which of this phone's held sends to say something about, from the server's outbox, once the app is back.

/**
 * A send this phone asked Tern to hold for Undo, kept on the phone until it's known how it went. `at`: when the phone
 * first kept it (older entries have none until they're next written).
 */
export type Pending = { id: string; server: string; subject: string; at?: number };

/** How long a send kept for another Tern waits for a pairing with it again: as long as Tern itself keeps a failed one. */
export const KEEP_MS = 30 * 86400_000;

/** A send in Tern's outbox (GET /api/outbox); `draft` is the composer's copy, for held and failed ones. */
export type OutboxSend = { id: string; accountId: string; status: "held" | "sending" | "sent" | "failed"; error?: string | null; threadId?: string | null; sendAt: number; draft: unknown };

/**
 * What became of the phone's held sends while it wasn't listening (the app closed or in the background during the
 * hold): which went, which Gmail refused, which are still held (and can still be taken back), and which to forget.
 * A send is this Tern's when its outbox has it, at whatever address the phone reached it by this time (send ids are
 * random, so another Tern's never match). Ones this Tern no longer has were taken back, or went long ago; ones it never
 * had are another Tern's, kept for a pairing with it again, but not past the time that Tern would still know them.
 */
export function outcome(pending: Pending[], server: string, sends: OutboxSend[], now = Date.now()) {
  const by = new Map(sends.map((s) => [s.id, s]));
  const out = { sent: [] as [Pending, OutboxSend][], failed: [] as [Pending, OutboxSend][], held: [] as [Pending, OutboxSend][], keep: [] as Pending[] };
  for (const p of pending) {
    const s = by.get(p.id);
    if (!s) {
      if (p.server !== server && now - (p.at ?? now) < KEEP_MS) out.keep.push({ ...p, at: p.at ?? now });
      continue;
    }
    if (s.status === "sent") out.sent.push([p, s]);
    else if (s.status === "failed") out.failed.push([p, s]);
    else {
      // this Tern's from now on, at the address it answered at
      out.keep.push({ ...p, server, at: p.at ?? now });
      if (s.status === "held") out.held.push([p, s]);
    }
  }
  return out;
}

/** What the pill says of sends that went while the app was closed. */
export function sentWhileAway(subjects: string[]) {
  if (subjects.length > 1) return `${subjects.length} messages were sent`;
  return subjects[0]?.trim() ? `“${subjects[0].trim()}” was sent` : "Your message was sent";
}
