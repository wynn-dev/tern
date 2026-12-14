// API types for florin updating itself (/api/update).

/** How the last check or update ended. */
export type UpdateOutcome =
  /** The newest release is the one running. */
  | "up-to-date"
  /** A newer release exists and wasn't installed (automatic updates off, or it can't restart). */
  | "available"
  /** An update is under way. */
  | "updating"
  /** The newer release is installed and answered after the restart. */
  | "updated"
  /** The newer release didn't start, so florin went back to the one before. */
  | "rolled-back"
  /** The check or the download failed; nothing changed. */
  | "failed"

export type UpdateStatus = {
  /** The version running now. */
  version: string
  /**
   * Whether this florin can update itself: true for a release installed by
   * install.sh, false for a development build or a tarball unpacked by hand.
   */
  installed: boolean
  /** Automatic updates: checked daily, installed on their own. On by default. */
  auto: boolean
  /** An update is running now. */
  updating: boolean
  /** When florin last asked GitHub for the newest release (ISO, UTC). */
  lastCheckAt: string | null
  /** The newest release seen at the last check. */
  latest: string | null
  outcome: UpdateOutcome | null
  /** The last result in plain words, e.g. "Updated from 0.5.0 to 0.5.1". */
  message: string | null
  /** When the last result happened (ISO, UTC). */
  at: string | null
}
