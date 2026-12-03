import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { C } from "./theme";

/**
 * The navigation's colours, from the app's system colours rather than React Navigation's fixed greys: an opaque
 * header (Compose's) and every screen's backdrop are the background the screen itself draws, so a sheet's bar
 * matches its body, in dark mode's lifted sheet colour too, and a push or a fold never shows a grey edge.
 * Apart from theme.ts, which screens import without the router.
 */
export function navigationTheme(dark: boolean): Theme {
  const base = dark ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: { primary: C.tint, background: C.bg, card: C.bg, text: C.label, border: C.separator, notification: C.red },
  };
}
