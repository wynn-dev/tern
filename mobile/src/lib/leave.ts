/**
 * Leaving what is in front for another place from outside the app (a link, a widget). Moving between Tern's places keeps
 * everything as it was, so nothing asks. A sheet over the app is different: it would stay over the place the link opens,
 * so it closes first, and asks first when it holds changes. Each open sheet sets a guard: it runs the move it's given
 * once it has gone, or never, if its changes are kept.
 */
export type LeaveGuard = (go: () => void) => void;

const guards: LeaveGuard[] = [];

/** Set while a sheet is open; returns what takes it away again. */
export function setLeaveGuard(guard: LeaveGuard) {
  guards.push(guard);
  return () => {
    const at = guards.indexOf(guard);
    if (at >= 0) guards.splice(at, 1);
  };
}

/** Run `go` (a move away from what's in front) now, or once every open sheet, the top one first, lets it. */
export function leaveThen(go: () => void) {
  guards.reduce<() => void>((next, guard) => () => guard(next), go)();
}
