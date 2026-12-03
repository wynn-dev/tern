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
  gray: PlatformColor("systemGray"),
};
