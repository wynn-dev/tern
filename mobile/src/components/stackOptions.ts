import type { ComponentProps } from "react";
import type { Stack } from "expo-router";

/** Every stack's screens: a soft edge under the bars, as Mail's. The hard one drew a line across the list that stopped short of the Duo's rail. */
export const stackOptions = {
  headerTransparent: true, headerLargeTitleShadowVisible: false, headerShadowVisible: false, scrollEdgeEffects: { top: "soft", bottom: "soft" },
} satisfies ComponentProps<typeof Stack>["screenOptions"];

/** A screen shown or taken away as part of a fold, or a change of section, comes and goes without a slide. */
export const instant = ({ route }: { route: { params?: object } }) =>
  ({ animation: (route.params as { instant?: string } | undefined)?.instant ? "none" as const : "default" as const });
