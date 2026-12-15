/**
 * Leaving the screen in front for another place (Mail, Calendar, a link from outside the app) without losing an
 * unsaved edit. The screen with one to keep (Money, while focused) sets a guard; anything that moves the app
 * elsewhere goes through `leaveThen`, which runs the move at once with no guard set, or hands it to the guard, which
 * asks first and runs it only once the edit may go.
 */
export type LeaveGuard = (go: () => void) => void;

let guard: LeaveGuard | null = null;

/** Set while a screen holds edits to ask about; returns what clears it again (only if it's still this guard). */
export function setLeaveGuard(next: LeaveGuard) {
  guard = next;
  return () => {
    if (guard === next) guard = null;
  };
}

/** Is a screen holding edits to ask about? */
export const guarded = () => !!guard;

/** Run `go` (a navigation away from the screen in front) now, or once its guard lets it. */
export function leaveThen(go: () => void) {
  if (guard) guard(go);
  else go();
}

/**
 * A guard that asks (`ask`) about leaving, except while the screen is `held` (Money just back in the app, hidden until
 * it has checked access again): then the newest move waits until it isn't, and asks then. `stop` drops a move still
 * waiting, as the screen goes.
 */
export function heldGuard(opts: { held: () => boolean; onChange: (listener: () => void) => () => void; ask: LeaveGuard }) {
  let waiting: (() => void) | undefined;
  const stop = () => {
    waiting?.();
    waiting = undefined;
  };
  const guard: LeaveGuard = (go) => {
    stop();
    if (!opts.held()) return opts.ask(go);
    waiting = opts.onChange(() => {
      if (opts.held()) return;
      stop();
      opts.ask(go);
    });
  };
  return { guard, stop };
}
