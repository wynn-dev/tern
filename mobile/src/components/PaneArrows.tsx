import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { SymbolView } from "expo-symbols";
import { useMemo, useRef, useState } from "react";
import { AccessibilityInfo, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { subjectOf } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { skimTarget } from "@/lib/lists";
import type { Thread } from "@/lib/types";
import { openPreview, useUi, type Selected } from "@/lib/ui";
import { useNeighbours } from "@/lib/useNeighbours";
import { useThreadActions } from "@/lib/useThreadActions";
import { C } from "./theme";

/** A steady landing point in either posture. Never remount this with the letter: the pan continues across rows. */
export function PaneArrows({ sel, bottom, parked }: { sel: Selected; bottom: number; parked: boolean }) {
  const near = useNeighbours(sel);
  const actions = useThreadActions(sel);
  const i = near.rows.findIndex((t) => t.account_id === sel.account && t.thread_id === sel.thread);
  const [moving, setMoving] = useState(false);
  const current = useRef({ ...near, i, sel });
  current.current = { ...near, i, sel };
  const preview = (t: Thread | null) => {
    const ui = useUi.getState();
    if (!t || !ui.selected || (t.account_id === ui.selected.account && t.thread_id === ui.selected.thread)) return;
    haptic.select();
    ui.select({ account: t.account_id, thread: t.thread_id, preview: true });
    AccessibilityInfo.announceForAccessibility(`Preview: ${subjectOf(t.subject)}`);
  };
  const pan = useMemo(() => {
    let y = 0;
    let start = current.current;
    const move = (at: number) => {
      const live = current.current;
      if (live.scope !== start.scope) return;
      preview(skimTarget(start.rows, start.i, at - y, live.rows));
    };
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: (e) => { y = e.nativeEvent.pageY; return false; },
      onMoveShouldSetPanResponderCapture: (e, g) => current.current.i >= 0 && g.numberActiveTouches === 1 && Math.abs(e.nativeEvent.pageY - y) > 8,
      onPanResponderGrant: (e) => { start = current.current; setMoving(true); move(e.nativeEvent.pageY); },
      onPanResponderMove: (e) => move(e.nativeEvent.pageY),
      onPanResponderRelease: (e) => { move(e.nativeEvent.pageY); setMoving(false); },
      onPanResponderTerminate: () => {
        if (current.current.scope === start.scope && skimTarget(start.rows, start.i, 0, current.current.rows)) useUi.getState().select(start.sel);
        setMoving(false);
      },
    });
  }, []);
  const glass = isLiquidGlassAvailable();
  const Body = glass ? GlassView : View;
  const position = i < 0 ? "–" : `${i + 1} / ${near.rows.length}${near.more ? "+" : ""}`;
  return (
    <View style={[styles.wrap, { paddingBottom: bottom, paddingTop: parked ? 78 : 6 }]} pointerEvents="box-none">
      <Body style={[styles.pill, !glass && styles.fallback]} {...(glass ? { glassEffectStyle: "regular" as const, isInteractive: true } : {})}>
        <Pressable onPress={actions.archive} disabled={moving || !actions.ready} accessibilityRole="button"
          accessibilityLabel={actions.inInbox ? "Archive" : "Move to Inbox"} style={styles.key}>
          <SymbolView name={actions.inInbox ? "archivebox" : "tray.and.arrow.down"} size={19} tintColor={moving || !actions.ready ? C.tertiary : C.label} />
        </Pressable>
        <View {...pan.panHandlers} style={[styles.strip, moving && { backgroundColor: C.fill }]}>
          <Arrow icon="chevron.up" label="Previous Message" on={near.hasPrev} onPress={near.up} />
          <Pressable style={styles.count} accessibilityRole="adjustable" accessibilityLabel={sel.preview ? "Preview" : "Conversation"}
            accessibilityValue={{ text: position }} accessibilityHint="Swipe up or down to preview without marking read. Double tap to open."
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={({ nativeEvent }) => preview(skimTarget(near.rows, i, nativeEvent.actionName === "increment" ? -34 : 34, near.rows))}
            onPress={() => openPreview(sel.account, sel.thread)}>
            <Text style={[styles.number, sel.preview && styles.preview]} maxFontSizeMultiplier={1.4} numberOfLines={1}>{position}</Text>
          </Pressable>
          <Arrow icon="chevron.down" label="Next Message" on={near.hasNext} onPress={near.down} />
        </View>
      </Body>
    </View>
  );
}

function Arrow({ icon, label, on, onPress }: { icon: "chevron.up" | "chevron.down"; label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={() => { haptic.select(); onPress(); }} disabled={!on} accessibilityRole="button" accessibilityLabel={label}
      accessibilityHint="Drag vertically to skim without marking read" accessibilityState={{ disabled: !on }}
      style={({ pressed }) => [styles.key, pressed && { opacity: 0.45 }]}>
      <SymbolView name={icon} size={17} weight="semibold" tintColor={on ? C.label : C.tertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: "auto", alignItems: "center" },
  pill: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6, borderRadius: 28 },
  fallback: { backgroundColor: C.cell, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 3 } },
  strip: { flexDirection: "row", alignItems: "center", borderRadius: 24 },
  key: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  count: { minWidth: 62, height: 48, alignItems: "center", justifyContent: "center" },
  number: { color: C.secondary, fontSize: 13, fontVariant: ["tabular-nums"] },
  preview: { fontWeight: "600", color: C.label },
});
