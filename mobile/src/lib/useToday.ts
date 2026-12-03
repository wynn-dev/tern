import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { today, untilTomorrow } from "./today";

/**
 * The start of today, kept current: at midnight while the app is open, and when it comes back after a night in the
 * background (iOS freezes the timer meanwhile). Rows that say "9:41" or "Yesterday" draw again from it, rather than
 * keeping last night's words until their mail changes.
 */
export function useToday(): number {
  const [day, setDay] = useState(today);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      if (timer) clearTimeout(timer);
      const now = new Date();
      setDay(today(now));
      timer = setTimeout(check, untilTomorrow(now));
    };
    check();
    const sub = AppState.addEventListener("change", (s) => s === "active" && check());
    return () => {
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, []);
  return day;
}
