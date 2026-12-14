import { useAnimatedReaction, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "@/lib/haptics";

/**
 * Ticks as a swipe crosses the point where letting go runs its action, as Mail's full swipe does, so you feel it
 * before you let go; dragged back under, letting go won't act. Put it in the actions' renderer with their progress
 * and the threshold as a share of their width.
 */
export function SwipeHaptic({ progress, at, live }: {
  progress: SharedValue<number>; at: number;
  /** False while letting go can't run the action (a drag that can only shut the row): no tick then. */
  live?: SharedValue<boolean>;
}) {
  useAnimatedReaction(
    () => (live ? live.value : true) && progress.value >= at,
    (past, was) => {
      if (was === null || past === was) return;
      scheduleOnRN(past ? haptic.threshold : haptic.released);
    },
  );
  return null;
}
