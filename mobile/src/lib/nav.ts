import type { useNavigationContainerRef } from "expo-router";
import type { TernPlace } from "./places";

/**
 * Moving between Tern's places. Mail, Calendar and Money are kept side by side under the root stack, each with a stack of
 * its own, so going from one to another leaves the first exactly as it was: its scroll, its search, what is open in it.
 * Sheets, Find and what opens from Find sit on the root stack, over whichever place is in front.
 */
type Route = { key?: string; name: string; params?: object; state?: State };
export type State = { key?: string; index?: number; routes: readonly Route[] };
export type Move = { type: string; target?: string; payload?: object };

const TABS = "(places)";
const NAMES: Record<TernPlace, string> = { mail: "(mail)", calendar: "calendar", money: "money" };

/** The root stack (the one the places are a screen of), the places' own state, and the stack of `place`, once each exists. */
export function placeStates(state: State | undefined, place: TernPlace) {
  let root = state;
  while (root && !root.routes.some((r) => r.name === TABS)) root = root.routes[root.index ?? root.routes.length - 1]?.state;
  const tabs = root?.routes.find((r) => r.name === TABS)?.state;
  return { root, tabs, stack: tabs?.routes.find((r) => r.name === NAMES[place])?.state };
}

/**
 * What it takes to show `place`: anything over the places goes, and then its tab, as it was left. `top` also takes that
 * place back to its first screen. Null when the places aren't there yet (the app opened straight on a sheet).
 */
export function placeMoves(state: State | undefined, place: TernPlace, top = false): Move[] | null {
  const { root, tabs, stack } = placeStates(state, place);
  if (!root?.key || !tabs?.key) return null;
  return [
    ...(root.routes.length > 1 ? [{ type: "POP_TO_TOP", target: root.key }] : []),
    ...(tabs.routes[tabs.index ?? 0]?.name === NAMES[place] ? [] : [{ type: "JUMP_TO", target: tabs.key, payload: { name: NAMES[place] } }]),
    ...(top && stack?.key && stack.routes.length > 1 ? [{ type: "POP_TO_TOP", target: stack.key }] : []),
  ];
}

type Container = ReturnType<typeof useNavigationContainerRef>;
let container: Pick<Container, "dispatch" | "getRootState" | "isReady"> | null = null;
/** The root layout hands over the app's navigation, for moves made from outside a screen (a widget, a link). */
export function keepNavigation(ref: typeof container) {
  container = ref;
}
export const rootState = () => (container?.isReady() ? (container.getRootState() as State | undefined) : undefined);
export const dispatch = (move: Move) => container?.dispatch(move as Parameters<Container["dispatch"]>[0]);

export function openPlace(place: TernPlace, top = false) {
  const moves = placeMoves(rootState(), place, top);
  if (moves) return moves.forEach(dispatch);
  const { router } = require("expo-router") as typeof import("expo-router");
  router.navigate(place === "mail" ? "/" : `/${place}`);
}

const over = () => placeStates(rootState(), "mail").root;

/** Closes Find and all that's open in it, and nothing under it. */
export function closeFind() {
  const root = over();
  if (root?.key && root.routes.at(-1)?.name === "find") dispatch({ type: "POP", target: root.key, payload: { count: 1 } });
}

/** Whether Find is open, under something or not. */
export const findOpen = () => !!over()?.routes.some((r) => r.name === "find");

/** Goes back to Find's results from a page inside it; false when Find isn't what's in front. */
export function backToFind() {
  const top = over()?.routes.at(-1);
  if (top?.name !== "find") return false;
  if (top.state?.key && top.state.routes.length > 1) dispatch({ type: "POP_TO_TOP", target: top.state.key });
  return true;
}

/** Goes back to the editor of entry `id` when it's open under what's in front; false when it isn't open. */
export function backToEditor(id: string) {
  const root = over();
  const at = root?.routes.findIndex((r) => r.name === "edit-entry" && (r.params as { id?: string } | undefined)?.id === id) ?? -1;
  if (!root?.key || at < 0) return false;
  if (at < root.routes.length - 1) dispatch({ type: "POP", target: root.key, payload: { count: root.routes.length - 1 - at } });
  return true;
}

/** The place an in-app link names, if it names one and nothing in it. */
export function placeAt(path: string): TernPlace | null {
  const at = path.split(/[?#]/)[0].replace(/\/+$/, "");
  return at === "" ? "mail" : at === "/calendar" ? "calendar" : at === "/money" ? "money" : null;
}
