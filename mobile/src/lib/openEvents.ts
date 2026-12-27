import { router } from "expo-router";
import { useCal } from "./calendar";
import type { CalEvent } from "./types";

/** An event, or a busy hour's list, in the sheet over what's in front. */
export const openEvents = (events: CalEvent[]) => {
  useCal.getState().setSheet(events);
  router.push("/event");
};
