import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { useEffect } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
import { useToast } from "@/lib/client";
import { openAgain } from "@/lib/drafts";
import { haptic } from "@/lib/haptics";
import { minimisedTitle, useMinimised } from "@/lib/minimised";
import { C } from "./theme";

/**
 * "Archived · Undo", floating above the toolbar on Liquid Glass for a few seconds after an action. `column` keeps it
 * to one pane of a split view (the list's, where Undo puts the thread back), off the divider between the panes. Else it
 * keeps to the list's width too: the iPhone Duo's bars are a rail along the right edge, inside the safe area's inset.
 * A draft swiped down waits here too, over the Undo, till it's tapped to open again (lib/minimised.ts).
 */
export function UndoPill({ bottom = 64, column }: { bottom?: number; column?: { left: number; width: number } }) {
  const { text, undo, id, hide } = useToast();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!text) return;
    // VoiceOver says what happened, and gives you time to reach Undo before the pill goes
    AccessibilityInfo.announceForAccessibility(text);
    let t: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (!gone) t = setTimeout(hide, (undo ? 5000 : 3500) * (on ? 3 : 1));
    });
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [id, text, undo, hide]);
  const draft = useMinimised((s) => s.draft);
  const glass = isLiquidGlassAvailable();
  const Body = glass ? GlassView : View;
  const glassy = glass ? { glassEffectStyle: "regular" as const, isInteractive: true } : {};
  return (
    <View style={[styles.wrap, column ? { left: column.left, width: column.width } : { left: insets.left, right: insets.right }, { bottom: insets.bottom + bottom }]} pointerEvents="box-none">
      {/* a draft swiped down, as Mail keeps it: over the toolbar, a tap away, under any Undo */}
      {draft ? (
        <Animated.View key={draft.id} entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={styles.item}>
          <Pressable
            onPress={() => {
              const d = useMinimised.getState().take(draft.id);
              if (!d) return;
              haptic.select();
              openAgain(d);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Draft: ${minimisedTitle(draft)}`}
            accessibilityHint="Opens the message you were writing"
          >
            {({ pressed }) => (
              <Body style={[styles.pill, styles.draft, !glass && styles.fallback, pressed && { opacity: 0.6 }]} {...glassy}>
                <SymbolView name="square.and.pencil" size={17} tintColor={C.tint} />
                <Text style={styles.text} numberOfLines={1}>
                  {minimisedTitle(draft)}
                </Text>
                <SymbolView name="chevron.up" size={13} weight="semibold" tintColor={C.tertiary} />
              </Body>
            )}
          </Pressable>
        </Animated.View>
      ) : null}
      {text ? (
        <Animated.View key={id} entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={styles.item}>
          <Body style={[styles.pill, !glass && styles.fallback]} {...glassy}>
            <Text style={styles.text} numberOfLines={2}>
              {text}
            </Text>
            {undo ? (
              <Pressable onPress={undo} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Undo: ${text}`}>
                <Text style={styles.undo}>Undo</Text>
              </Pressable>
            ) : null}
          </Body>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", alignItems: "center", paddingHorizontal: 16, gap: 10 },
  item: { maxWidth: "100%" },
  pill: { flexDirection: "row", alignItems: "center", gap: 18, paddingHorizontal: 20, paddingVertical: 13, borderRadius: 999, maxWidth: 420 },
  fallback: { backgroundColor: C.cell, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 16, shadowOffset: { width: 0, height: 4 } },
  draft: { gap: 10, paddingVertical: 12, minHeight: 48 },
  text: { fontSize: 15, fontWeight: "500", color: C.label, flexShrink: 1 },
  undo: { fontSize: 15, fontWeight: "600", color: C.tint },
});
