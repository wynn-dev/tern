import type { SFSymbol } from "sf-symbols-typescript";
import type { StackState } from "@/lib/stack";

/**
 * Tern's three places on the phone: Mail, Calendar and Money, each one tap from the others.
 */
export type TernPlace = "mail" | "calendar" | "money";

export const PLACES: readonly { place: TernPlace; title: string; icon: SFSymbol; on: SFSymbol; path: "/" | "/calendar" | "/money" }[] = [
  { place: "mail", title: "Mail", icon: "envelope", on: "envelope.fill", path: "/" },
  { place: "calendar", title: "Calendar", icon: "calendar", on: "calendar", path: "/calendar" },
  { place: "money", title: "Money", icon: "creditcard", on: "creditcard.fill", path: "/money" },
];

/** Mail's own screens on the stack: the list, and a thread pushed on it while folded. */
const isMail = (name: string) => name === "index" || name.startsWith("thread/");

/**
 * Is the screen `name` (Calendar, Money) a place straight on Mail, as one tap opens it? Then Mail, one tap away beside
 * it, is also where Back would go, and the screen shows no Back of its own. Over anything else (a thread, Find) Back
 * goes there, and stays.
 */
export function onMail(state: StackState | undefined, name: string) {
  if (!state) return false;
  const at = state.routes.map((r) => r.name).lastIndexOf(name);
  return at > 0 && state.routes[at - 1].name === "index";
}

export type PlaceMove =
  | { kind: "none" }
  | { kind: "home" }
  | { kind: "back"; count: number }
  | { kind: "push" | "replace"; path: "/calendar" | "/money" };

/**
 * How one tap moves between the places, with Mail always at the foot of the stack, as it was left (its list, search
 * and a thread open on it). To Mail: back down to its nearest screen, the thread Calendar was opened from included.
 * From Mail, Calendar or Money goes on top; between Calendar and Money, one takes the other's place, so Back (and the
 * edge swipe) still leads where it did rather than through every place seen. `names` is the stack's, foot first.
 */
export function placeMove(from: TernPlace, to: TernPlace, names: readonly string[] = []): PlaceMove {
  if (from === to) return { kind: "none" };
  if (to === "mail") {
    let at = names.length - 1;
    while (at >= 0 && !isMail(names[at])) at--;
    if (at < 0) return { kind: "home" };
    const count = names.length - 1 - at;
    return count ? { kind: "back", count } : { kind: "none" };
  }
  const path = to === "calendar" ? "/calendar" : "/money";
  return from === "mail" ? { kind: "push", path } : { kind: "replace", path };
}

/** Where Money was last, by the Money open there (its role and ledger), so the next one opens there again. */
let moneyLeft: { money: string; at: string } | null = null;

/**
 * Money, open in `money`, says it is at `here` (a section or page). The first time after it opens, it goes back to
 * where that Money was last (Budget, left for Calendar a tap ago, rather than Home): that place is returned. Else
 * `here` is remembered, and null is returned.
 */
export function moneyArrive(money: string, here: string, first: boolean): string | null {
  if (first && moneyLeft?.money === money && moneyLeft.at !== here) return moneyLeft.at;
  moneyLeft = { money, at: here };
  return null;
}
