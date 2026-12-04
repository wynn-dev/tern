import { create } from "zustand";
import { ApiError, isTailscale } from "./api";
import { messageDate } from "./format";

/**
 * Can this phone reach its Tern right now? Every request and the live-events stream report here: an answer of any
 * kind means yes, no answer (the computer asleep, off Tailscale, another network) means no. While it's no, the
 * app keeps showing what it has, says so in the toolbar, and asks again on a backoff until Tern answers.
 */
type ConnectionState = {
  online: boolean;
  /**
   * Whether the app says it can't reach Tern (the toolbar's button, Settings, an empty list's message). It follows
   * `online`, except that a miss in the first moments after launch or coming back to the app is said only if nothing
   * answers in GRACE_MS: the network (Tailscale above all) is often still waking then, and the probe or the stream
   * answers a moment later. Saying offline for those two seconds would flash the warning on most returns.
   */
  offlineShown: boolean;
  /** When Tern last answered, so the app can say how old what's on screen is. */
  lastSeen: number | null;
  /** Until when a miss isn't said yet (launch, and each return to the app). */
  graceUntil: number;
  report: (ok: boolean, now?: number) => void;
  /** The app is back in front: give the network its moment again. */
  resumed: (now?: number) => void;
};

/** How long after launch or a return a miss waits to be said: the first probe asks again after 2 s. */
export const GRACE_MS = 4_000;

let saying: ReturnType<typeof setTimeout> | null = null;
const stopSaying = () => {
  if (saying) clearTimeout(saying);
  saying = null;
};

export const useConnection = create<ConnectionState>((set, get) => ({
  online: true,
  offlineShown: false,
  lastSeen: null,
  graceUntil: Date.now() + GRACE_MS,
  report(ok, now = Date.now()) {
    if (ok) {
      stopSaying();
      set({ online: true, offlineShown: false, lastSeen: now });
      return;
    }
    if (!get().online) return;
    const wait = get().graceUntil - now;
    if (wait <= 0) return set({ online: false, offlineShown: true });
    set({ online: false });
    stopSaying();
    saying = setTimeout(() => {
      saying = null;
      if (!get().online) set({ offlineShown: true });
    }, wait);
  },
  resumed(now = Date.now()) {
    set({ graceUntil: now + GRACE_MS });
    // a miss still waiting to be said (it came just before the app went away; its timer runs out the moment the app
    // is back) waits out the new grace instead: the network is waking again
    if (!saying) return;
    stopSaying();
    saying = setTimeout(() => {
      saying = null;
      if (!get().online) set({ offlineShown: true });
    }, GRACE_MS);
  },
}));

/**
 * Resolves once Tern answers again (any request, the probe, the stream reopening): at once when it's answering now.
 * What waits on it asks again then, so a change made while Tern was out of reach goes once it's back.
 */
export function whenAnswering(): Promise<void> {
  if (useConnection.getState().online) return Promise.resolve();
  return new Promise((done) => {
    const off = useConnection.subscribe((s) => {
      if (!s.online) return;
      off();
      done();
    });
  });
}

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

/** The likely why Tern isn't answering, by how the phone reaches it. */
export const offlineWhy = (server: string) =>
  isTailscale(server) ? "The computer running Tern may be asleep, or Tailscale may be off on this iPhone." : "The computer running Tern may be asleep, or this iPhone may be off its Wi-Fi.";

/** What the toolbar's offline button says: which Tern isn't answering, the likely why, and how old the mail is. */
export function offlineMessage(server: string, lastSeen: number | null, now = new Date()): string {
  let host = server;
  try {
    host = new URL(server).hostname;
  } catch {}
  const shown = lastSeen == null ? "" : `\n\nMail shown is from ${messageDate(lastSeen, now).replace(/^Today at /, "")}.`;
  return `Tern at ${host} isn't answering. ${offlineWhy(server)}${shown}`;
}

/** The computer's name as people say it: a Tailscale name's first part ("mymac"), else its address. */
export function computerName(server: string): string {
  try {
    const h = new URL(server).hostname;
    return /\.ts\.net$/i.test(h) ? h.split(".")[0] : h;
  } catch {
    return server;
  }
}

/** How long a list with nothing to show waits on Tern before saying what it's waiting for. */
export const WAIT_SAID_MS = 2_500;

/**
 * What a list with nothing to show yet says while its mail is on its way or can't come: a spinner, then after a moment
 * which computer it's waiting for; once Tern is known not to answer, why, and that the mail comes by itself (the probe
 * asks again). A miss still inside the grace (lib/connection's offlineShown) still says it's waiting. `null`: the list
 * has its answer, and the mailbox's own words apply.
 */
export function listWaiting(o: { pending: boolean; error: unknown; offlineShown: boolean; waitedLong: boolean; server: string }):
  | { kind: "waiting"; line: string | null }
  | { kind: "unreachable"; title: string; line: string }
  | { kind: "failed"; title: string; line: string }
  | null {
  const unreachable = o.error instanceof ApiError && o.error.status === 0;
  if (o.pending || (unreachable && !o.offlineShown)) return { kind: "waiting", line: o.waitedLong ? `Waiting for Tern on ${computerName(o.server)}…` : null };
  if (unreachable) return { kind: "unreachable", title: "Can't Reach Tern", line: `${offlineWhy(o.server)} Your mail shows here as soon as it answers.` };
  if (o.error) return { kind: "failed", title: "Can't Load Mail", line: o.error instanceof Error ? o.error.message : String(o.error) };
  return null;
}
