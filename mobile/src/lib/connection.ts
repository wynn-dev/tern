import { create } from "zustand";
import { isTailscale } from "./api";
import { messageDate } from "./format";

/**
 * Can this phone reach its Tern right now? Every request and the live-events stream report here: an answer of any
 * kind means yes, no answer (the computer asleep, off Tailscale, another network) means no. While it's no, the
 * app keeps showing what it has, says so in the toolbar, and asks again on a backoff until Tern answers.
 */
type ConnectionState = {
  online: boolean;
  /** When Tern last answered, so the app can say how old what's on screen is. */
  lastSeen: number | null;
  report: (ok: boolean, now?: number) => void;
};

export const useConnection = create<ConnectionState>((set, get) => ({
  online: true,
  lastSeen: null,
  report(ok, now = Date.now()) {
    if (ok) set({ online: true, lastSeen: now });
    else if (get().online) set({ online: false });
  },
}));

/** How long to wait before asking again after the `n`th miss in a row: 2 s, doubling, at most 30 s. */
export const retryDelay = (n: number) => Math.min(2000 * 2 ** n, 30_000);


/** What the toolbar's offline button says: which Tern isn't answering, the likely why, and how old the mail is. */
export function offlineMessage(server: string, lastSeen: number | null, now = new Date()): string {
  let host = server;
  try {
    host = new URL(server).hostname;
  } catch {}
  const why = isTailscale(server)
    ? "The computer running Tern may be asleep, or Tailscale may be off on this iPhone."
    : "The computer running Tern may be asleep, or this iPhone may be off its Wi-Fi.";
  const shown = lastSeen == null ? "" : `\n\nMail shown is from ${messageDate(lastSeen, now).replace(/^Today at /, "")}.`;
  return `Tern at ${host} isn't answering. ${why}${shown}`;
}
