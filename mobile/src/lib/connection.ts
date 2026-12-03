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

/**
 * How long to wait before asking again after the `n`th miss in a row: 2 s, then 4, then every 8 s. Only asking notices
 * the computer waking (the phone's own network doesn't change), so a longer wait is how long mail stays stale after;
 * one small request every 8 s while the app is open costs next to nothing.
 */
export const retryDelay = (n: number) => Math.min(2000 * 2 ** n, 8_000);

/**
 * Tern pings the live stream every 25 s, so this long without a word means the stream died quietly (the network
 * changed under it, the computer slept mid-stream): it doesn't notice that by itself, and would sit there until the
 * app next went to the background, missing every change meanwhile.
 */
export const STREAM_QUIET_MS = 60_000;

/** Calls `stalled` once `ms` pass without `heard()`; each `heard()` starts the wait again, `stop()` ends it. */
export function quietWatch(ms: number, stalled: () => void) {
  let t: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (t) clearTimeout(t);
    t = null;
  };
  return {
    heard() {
      stop();
      t = setTimeout(() => {
        t = null;
        stalled();
      }, ms);
    },
    stop,
  };
}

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
