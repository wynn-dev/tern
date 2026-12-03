// Which of this phone's held sends to say something about, from the server's outbox, once the app is back.

/** A send this phone asked Tern to hold for Undo, kept on the phone until it's known how it went. */
export type Pending = { id: string; server: string; subject: string };

/** A send in Tern's outbox (GET /api/outbox); `draft` is the composer's copy, for held and failed ones. */
export type OutboxSend = { id: string; accountId: string; status: "held" | "sending" | "sent" | "failed"; error?: string | null; threadId?: string | null; sendAt: number; draft: unknown };

/**
 * What became of the phone's held sends while it wasn't listening (the app closed or in the background during the
 * hold): which went, which Gmail refused, which are still held (and can still be taken back), and which to forget.
 * Ones Tern no longer has were taken back, or went long ago; ones for another Tern wait for a pairing with it again.
 */
export function outcome(pending: Pending[], server: string, sends: OutboxSend[]) {
  const by = new Map(sends.map((s) => [s.id, s]));
  const out = { sent: [] as [Pending, OutboxSend][], failed: [] as [Pending, OutboxSend][], held: [] as [Pending, OutboxSend][], keep: [] as Pending[] };
  for (const p of pending) {
    // another Tern's: kept until the phone is paired with that Tern again, which can still say how it went
    if (p.server !== server) {
      out.keep.push(p);
      continue;
    }
    const s = by.get(p.id);
    if (!s) continue;
    if (s.status === "sent") out.sent.push([p, s]);
    else if (s.status === "failed") out.failed.push([p, s]);
    else {
      out.keep.push(p);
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
