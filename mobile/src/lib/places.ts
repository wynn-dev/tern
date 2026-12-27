import type { SFSymbol } from "sf-symbols-typescript";

/**
 * Tern's three places on the phone: Mail, Calendar and Money, each one tap from the others.
 */
export type TernPlace = "mail" | "calendar" | "money";

export const PLACES: readonly { place: TernPlace; title: string; icon: SFSymbol; on: SFSymbol }[] = [
  { place: "mail", title: "Mail", icon: "envelope", on: "envelope.fill" },
  { place: "calendar", title: "Calendar", icon: "calendar", on: "calendar" },
  { place: "money", title: "Money", icon: "creditcard", on: "creditcard.fill" },
];
