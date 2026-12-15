import { router } from "expo-router";
import { haptic } from "@/lib/haptics";
import { leaveThen } from "@/lib/leave";
import { placeMove, type TernPlace } from "@/lib/places";

/** One tap from `from` to `to` (lib/places), over the stack `names`: Money asks first about unsaved changes (lib/leave), as its Back does. */
export function goPlace(from: TernPlace, to: TernPlace, names: readonly string[]) {
  const move = placeMove(from, to, names);
  if (move.kind === "none") return;
  haptic.select();
  leaveThen(() => {
    if (move.kind === "home") router.dismissTo("/");
    else if (move.kind === "back") router.dismiss(move.count);
    else if (move.kind === "push") router.push(move.path);
    else router.replace(move.path);
  });
}
