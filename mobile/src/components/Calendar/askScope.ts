import { ActionSheetIOS } from "react-native";
import type { CalEvent, Scope } from "@/lib/types";

const guestsWord = (e: CalEvent) => {
  const n = e.attendees.filter((a) => !a.self && !a.organizer).length;
  return n ? `${n === 1 ? "Your guest" : `Your ${n} guests`} will be told.` : undefined;
};

/**
 * Which times of a repeating event a change or a delete takes, worded as Calendar asks; a one-off event's change goes
 * at once, and its delete asks to be sure. Guests hear of it from Google: the sheet says so. A new repeat (`futureOnly`)
 * goes for this time and the later ones.
 */
export function askScope(e: CalEvent, verb: "Save" | "Delete", then: (scope: Scope) => void, opts: { futureOnly?: boolean } = {}) {
  const message = guestsWord(e);
  // a new repeat starts from this time, as Calendar has it: it can't go for this one alone
  if (e.recurring_id && opts.futureOnly) {
    return ActionSheetIOS.showActionSheetWithOptions(
      { title: "This is a repeating event.", message: ["The new repeat starts with this event.", message].filter(Boolean).join(" "), options: ["Save for Future Events", "Cancel"], cancelButtonIndex: 1 },
      (i) => i === 0 && then("following"),
    );
  }
  if (!e.recurring_id) {
    if (verb === "Save") return then("one");
    return ActionSheetIOS.showActionSheetWithOptions(
      { message, options: ["Delete Event", "Cancel"], cancelButtonIndex: 1, destructiveButtonIndex: 0 },
      (i) => i === 0 && then("one"),
    );
  }
  const options = verb === "Save" ? ["Save for This Event Only", "Save for Future Events", "Cancel"] : ["Delete This Event Only", "Delete All Future Events", "Cancel"];
  ActionSheetIOS.showActionSheetWithOptions(
    { title: "This is a repeating event.", message, options, cancelButtonIndex: 2, ...(verb === "Delete" && { destructiveButtonIndex: [0, 1] }) },
    (i) => i < 2 && then(i === 0 ? "one" : "following"),
  );
}
