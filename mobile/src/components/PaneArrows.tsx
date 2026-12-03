import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { useHeaderHeight } from "expo-router/build/react-navigation/elements/Header/useHeaderHeight";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, View } from "react-native";
import { haptic } from "@/lib/haptics";
import type { Selected } from "@/lib/ui";
import { useNeighbours } from "@/lib/useNeighbours";
import { C } from "./theme";

/**
 * The open thread's up and down chevrons, unfolded: in the reader pane's own top corner, as iPad Mail has them over
 * its message, on glass that the mail scrolls under. The subject wraps short of them (Reader's `room`). The rail beside it holds nine buttons and no more (index.tsx),
 * and these are the pane's, not the list's. Folded, they're in the thread screen's bar instead.
 */
export function PaneArrows({ sel }: { sel: Selected }) {
  const near = useNeighbours(sel);
  const top = useHeaderHeight();
  const glass = isLiquidGlassAvailable();
  const Body = glass ? GlassView : View;
  return (
    // just under the bar, level with the subject's first line: the bar's own band takes every touch in it
    <View style={[styles.wrap, { top: top + 2 }]} pointerEvents="box-none">
      <Body style={[styles.pill, !glass && styles.fallback]} {...(glass ? { glassEffectStyle: "regular" as const, isInteractive: true } : {})}>
        <Arrow icon="chevron.up" label="Previous Message" on={near.hasPrev} onPress={near.up} />
        <Arrow icon="chevron.down" label="Next Message" on={near.hasNext} onPress={near.down} />
      </Body>
    </View>
  );
}

function Arrow({ icon, label, on, onPress }: { icon: "chevron.up" | "chevron.down"; label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        haptic.select();
        onPress();
      }}
      disabled={!on}
      style={({ pressed }) => [styles.arrow, pressed && { opacity: 0.45 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !on }}
    >
      <SymbolView name={icon} size={17} weight="semibold" tintColor={on ? C.tint : C.quaternary} />
    </Pressable>
  );
}

/** How far from the pane's right edge the arrows reach: the subject's first line stops short of it. */
export const PANE_ARROWS_ROOM = 12 + 4 + 2 * 44 + 4;
/** How far under the bar the arrows' foot is, with a little air: a subject that starts under them starts there. */
export const PANE_ARROWS_FOOT = 2 + 44 + 4;

const styles = StyleSheet.create({
  wrap: { position: "absolute", right: 12 },
  pill: { flexDirection: "row", alignItems: "center", paddingHorizontal: 4, borderRadius: 999 },
  fallback: { backgroundColor: C.cell, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 3 } },
  arrow: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
