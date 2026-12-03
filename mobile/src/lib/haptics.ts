import * as Haptics from "expo-haptics";

/**
 * The app's haptics, named for what happened rather than how it feels, so one event feels the same on every screen.
 *
 * They play through iOS's feedback generators (UIFeedbackGenerator), which stay silent when System Haptics is off in
 * Settings › Sounds & Haptics: nothing here goes around that setting. Controls that play their own (a switch, a
 * context menu, a picker wheel) get no second one from here.
 */

/** Two in a row closer than this are one: the action a tap runs doesn't buzz on top of the tap's own. */
const GAP_MS = 120;
/** After a swipe ticks at its threshold, the action that letting go runs stays quiet: the tick was its feedback. */
const AFTER_THRESHOLD_MS = 1500;

type Play = () => Promise<void>;

export function createHaptics(p: { select: Play; light: Play; medium: Play; success: Play; warning: Play; error: Play }, now: () => number = Date.now) {
  let last = -Infinity;
  let quietUntil = -Infinity;
  const play = (f: Play, { loud = false } = {}) => {
    const t = now();
    if (!loud && (t - last < GAP_MS || t < quietUntil)) return;
    last = t;
    // a haptic never breaks what it accompanies
    try {
      void f().catch(() => {});
    } catch {}
  };
  return {
    /** A choice changed: a filter, a suggestion taken, a sender picked, a day stepped, an Undo. */
    select: () => play(p.select),
    /** A swipe went far enough that letting go acts. The action it runs then plays nothing of its own. */
    threshold: () => {
      play(p.medium);
      quietUntil = now() + AFTER_THRESHOLD_MS;
    },
    /** Dragged back under the threshold: letting go won't act, so what comes next has its own feedback again. */
    released: () => {
      quietUntil = -Infinity;
    },
    /** Something picked up to drag: an event on the grid, or a new one's time. Its steps then tick with `select`. */
    lifted: () => play(p.medium, { loud: true }),
    /** A pull went far enough to refresh. */
    pulled: () => play(p.light),
    /** A thread left the list (archived, trashed, spam): light, since triage does it dozens of times in a row. */
    removed: () => play(p.light),
    /** Something finished that you waited on: sent, paired, added. */
    success: () => play(p.success),
    /** Stopped before it started: something to fix first. */
    warning: () => play(p.warning, { loud: true }),
    /** It didn't work. Never held back, not even after a threshold's tick. */
    error: () => play(p.error, { loud: true }),
  };
}

export const haptic = createHaptics({
  select: Haptics.selectionAsync,
  light: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  medium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
});
