import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { today, untilTomorrow } from "./today";

/**
 * The start of today, kept current: at midnight while the app is open, and when it comes back after a night in the
 * background (iOS freezes the timer meanwhile). Rows and messages that say "9:41" or "Yesterday" draw again from it,
 * rather than keeping last night's words until their mail changes. One timer and one listener serve every reader of it.
 */
export function useToday(): number {
  return useSyncExternalStore(subscribe, current);
}

let day = today();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let sub: { remove: () => void } | null = null;

const current = () => day;

function check() {
  if (timer) clearTimeout(timer);
  const now = new Date();
  const next = today(now);
  timer = setTimeout(check, untilTomorrow(now));
  if (next === day) return;
  day = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    check();
    sub = AppState.addEventListener("change", (s) => s === "active" && check());
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    if (timer) clearTimeout(timer);
    timer = null;
    sub?.remove();
    sub = null;
  };
}
