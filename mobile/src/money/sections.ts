import type { Scheme } from "./frame";

/**
 * Money's places, in the order Tern's sidebar lists them on the computer. Tern draws them natively (a sidebar beside
 * Money unfolded, a menu in the bar folded) and asks Money to go to one with `{ type: "go", to }`; Money says which
 * one it's in with `section` on its `navigation` messages. A Money too old to say so gets neither, and keeps its own.
 */
export const SECTIONS = [
  { to: "/", label: "Home", icon: "house" },
  { to: "/transactions", label: "Transactions", icon: "arrow.left.arrow.right" },
  { to: "/budget", label: "Budget", icon: "chart.pie" },
  { to: "/accounts", label: "Accounts", icon: "building.columns" },
  { to: "/reports", label: "Reports", icon: "chart.bar" },
  { to: "/subscriptions", label: "Subscriptions", icon: "repeat" },
  { to: "/activity", label: "Activity", icon: "clock.arrow.circlepath" },
  { to: "/settings", label: "Settings", icon: "gearshape" },
] as const;

export type Section = (typeof SECTIONS)[number]["to"];

/** A section Money reported, or null for anything else (an older Money sends none). */
export function sectionOf(value: unknown): Section | null {
  return SECTIONS.find(s => s.to === value)?.to ?? null;
}

/**
 * Tern's side of Money's places and theme, for one Money page that opened in `scheme`. Money that reported a
 * `section` takes `go` and `theme`; until then (and ever, for an older Money, which would fail on either) none is sent.
 */
export function hostChannel(send: (message: object) => void, scheme: Scheme) {
  let hosted = false;
  let shown = scheme;
  const channel = {
    scheme,
    /** A `navigation` message's section; the first one makes Money catch up on a theme that changed as it opened. */
    navigated(value: unknown, current: Scheme): Section | null {
      const section = sectionOf(value);
      if (section && !hosted) {
        hosted = true;
        channel.theme(current);
      }
      return section;
    },
    theme(value: Scheme) {
      if (hosted && value !== shown) send({ type: "theme", value: shown = value });
    },
    go(to: Section) {
      if (hosted && sectionOf(to)) send({ type: "go", to });
    },
  };
  return channel;
}
