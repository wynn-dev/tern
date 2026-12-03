import { PlatformColor } from "react-native";

/** iOS's own semantic colours, so light, dark and increased contrast all follow the system, as Mail's do. */
export const C = {
  label: PlatformColor("label"),
  secondary: PlatformColor("secondaryLabel"),
  tertiary: PlatformColor("tertiaryLabel"),
  quaternary: PlatformColor("quaternaryLabel"),
  bg: PlatformColor("systemBackground"),
  groupedBg: PlatformColor("systemGroupedBackground"),
  cell: PlatformColor("secondarySystemGroupedBackground"),
  fill: PlatformColor("tertiarySystemFill"),
  separator: PlatformColor("separator"),
  selected: PlatformColor("systemGray5"),
  tint: PlatformColor("systemBlue"),
  blue: PlatformColor("systemBlue"),
  orange: PlatformColor("systemOrange"),
  purple: PlatformColor("systemIndigo"),
  red: PlatformColor("systemRed"),
  green: PlatformColor("systemGreen"),
  gray: PlatformColor("systemGray"),
};

/**
 * An inset grouped list's corner, as iOS 26 rounds them (Settings, Calendar's event sheets): one-row groups read as
 * capsules. Every grouped screen uses it, so Settings, the calendars list and the event sheets match.
 */
export const GROUP_RADIUS = 26;

/**
 * The most a sheet's own bar (Done, its title) grows with Dynamic Type, as UIKit's bars stop growing: past it "Done"
 * outgrew its button and broke in two, and the title its 56 pt bar.
 */
export const BAR_TEXT_MAX = 1.6;
