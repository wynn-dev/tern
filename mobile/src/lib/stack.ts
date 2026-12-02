/**
 * Edits to the root stack's state for the fold/unfold handover. `router.back()` pops whatever is on top, and with
 * a compose sheet open over the thread that's the sheet: these touch only the thread's own route.
 */
export type StackRoute = { key: string; name: string; params?: object };
export type StackState<R extends StackRoute = StackRoute> = { routes: R[]; index: number };

/** The stack without one route (unfolding: the thread leaves, anything above it stays). */
export function withoutRoute<S extends StackState>(state: S, key: string): S {
  const routes = state.routes.filter((r) => r.key !== key);
  if (routes.length === state.routes.length) return state;
  return { ...state, routes, index: Math.min(state.index, routes.length - 1) };
}

/**
 * The stack with `route` right above the first `below` route (folding: the thread goes on the list, under a sheet
 * that's open, instead of on top of it). The top stays on top, so a draft being written stays in front.
 */
export function withRouteAbove<S extends StackState>(state: S, below: string, route: S["routes"][number]): S {
  const at = state.routes.findIndex((r) => r.name === below);
  if (at < 0) return state;
  const routes = [...state.routes.slice(0, at + 1), route, ...state.routes.slice(at + 1)];
  return { ...state, routes, index: routes.length - 1 };
}

/** Is anything (a sheet, Settings) above the route named `name`? */
export const covered = (state: StackState, name: string) => {
  const at = state.routes.findIndex((r) => r.name === name);
  return at >= 0 && at < state.routes.length - 1;
};
