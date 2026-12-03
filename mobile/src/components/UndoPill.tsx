import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { useEffect } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useToast } from "@/lib/client";
import { C } from "./theme";

/**
 * "Archived · Undo", floating above the toolbar on Liquid Glass for a few seconds after an action. `column` keeps it
 * to one pane of a split view (the list's, where Undo puts the thread back), off the divider between the panes. Else it
 * keeps to the list's width too: the iPhone Duo's bars are a rail along the right edge, inside the safe area's inset.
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
  if (!text) return null;
  const glass = isLiquidGlassAvailable();
  const Body = glass ? GlassView : View;
  return (
    <Animated.View key={id} entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={[styles.wrap, column ? { left: column.left, width: column.width } : { left: insets.left, right: insets.right }, { bottom: insets.bottom + bottom }]} pointerEvents="box-none">
      <Body style={[styles.pill, !glass && styles.fallback]} {...(glass ? { glassEffectStyle: "regular" as const, isInteractive: true } : {})}>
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
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", alignItems: "center", paddingHorizontal: 16 },
  pill: { flexDirection: "row", alignItems: "center", gap: 18, paddingHorizontal: 20, paddingVertical: 13, borderRadius: 999, maxWidth: 420 },
  fallback: { backgroundColor: C.cell, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 16, shadowOffset: { width: 0, height: 4 } },
  text: { fontSize: 15, fontWeight: "500", color: C.label, flexShrink: 1 },
  undo: { fontSize: 15, fontWeight: "600", color: C.tint },
});
