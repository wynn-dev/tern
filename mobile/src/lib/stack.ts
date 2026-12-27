/**
 * Edits to a place's stack for the fold/unfold handover. A push or a Back acts on what is in front, which may be another
 * place or a sheet: these touch only the one route.
 */
export type StackRoute = { key: string; name: string; params?: object };
export type StackState<R extends StackRoute = StackRoute> = { routes: R[]; index: number };

/** The stack without one route (unfolding: the pushed page leaves, anything above it stays). */
export function withoutRoute<S extends StackState>(state: S, key: string): S {
  const routes = state.routes.filter((r) => r.key !== key);
  if (routes.length === state.routes.length) return state;
  return { ...state, routes, index: Math.min(state.index, routes.length - 1) };
}

/**
 * The stack with `route` right above the first `below` route (folding: what was open beside the list goes on it). The top
 * stays on top.
 */
export function withRouteAbove<S extends StackState>(state: S, below: string, route: S["routes"][number]): S {
  const at = state.routes.findIndex((r) => r.name === below);
  if (at < 0) return state;
  const routes = [...state.routes.slice(0, at + 1), route, ...state.routes.slice(at + 1)];
  return { ...state, routes, index: routes.length - 1 };
}
