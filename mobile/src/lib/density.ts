/**
 * How many lines of each mail's preview the list shows, pinched as Photos pinches its grid: fingers together for a
 * denser list (down to sender and subject alone), apart for more of each mail. Kept on the phone, as Mail's setting.
 */
export const PREVIEW_LINES = [0, 1, 2, 3] as const;
export type PreviewLines = (typeof PREVIEW_LINES)[number];
export const DEFAULT_LINES: PreviewLines = 2;

/** How far the fingers go, as a share of where they started, before the list steps one way or the other. */
const IN = 0.8;
const OUT = 1.25;

/**
 * A pinch's step, by its scale since it began or last stepped: one denser, one roomier, or none. A pinch that keeps
 * going steps again from there, so one long pinch walks all the way.
 */
export function pinchStep(lines: PreviewLines, scale: number): PreviewLines {
  const i = PREVIEW_LINES.indexOf(lines);
  if (scale <= IN && i > 0) return PREVIEW_LINES[i - 1];
  if (scale >= OUT && i < PREVIEW_LINES.length - 1) return PREVIEW_LINES[i + 1];
  return lines;
}

/** Whether a pinch has gone far enough that the list should step (or would, if it weren't at the end already). */
export const pinchPassed = (scale: number) => scale <= IN || scale >= OUT;

/** What VoiceOver says once the list steps, as the pinch has no other way to say where it got to. */
export const densityName = (lines: PreviewLines) => (lines === 0 ? "No preview" : `${lines} line${lines === 1 ? "" : "s"} of preview`);
