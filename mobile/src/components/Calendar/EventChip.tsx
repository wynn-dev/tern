import type { ComponentProps } from "react";
import { Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import { busyOnly, colorOf, RESPONSE_WORD, time, tint, title, whenText } from "@/lib/calendar";
import type { CalEvent, Calendar } from "@/lib/types";
import { C } from "../theme";

/**
 * How far the grid's text follows a larger text size: its hours, days and chips sit in boxes of fixed points, so past
 * this they'd clip rather than read better (Calendar's grid grows as little). Lists (the agenda, the sheet) scale fully.
 */
export const GRID_TEXT_MAX = 1.3;

/**
 * An event on the grid: its calendar's colour as a tint and a bar down its side, the title first and then the time
 * (and where) when there's room. One that's over keeps its text readable, in grey on a paler tint. Your answer shows in it: an outline only while you haven't answered, fainter for a maybe, struck
 * through for a no.
 */
export function EventChip({ e, cal, past, style, onPress, lines, titleStyle, actions, onAction }: {
  e: CalEvent; cal?: Calendar; past: boolean; style: ViewStyle; onPress: () => void; /** Lines of text it has room for. */ lines: number;
  /** Moves the title along the chip (an all-day bar's title keeps to the days on screen as they scroll). */
  titleStyle?: ComponentProps<typeof Animated.View>["style"];
  /** VoiceOver's actions rotor: moving and resizing it without a drag (lib/a11y). */
  actions?: { name: string; label: string }[]; onAction?: (name: string) => void;
}) {
  const color = colorOf(e, cal);
  const r = e.self_response;
  const busy = busyOnly(e, cal);
  const unanswered = r === "needsAction";
  const name = (
    <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.title, past && { color: C.secondary }, r === "declined" && styles.struck]} numberOfLines={Math.max(1, lines - (lines > 1 && !e.all_day ? 1 : 0))}>
      {title(e)}
    </Text>
  );
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[title(e), whenText(e, true), r && r !== "accepted" ? RESPONSE_WORD[r] : null, e.location, cal?.name].filter(Boolean).join(", ")}
      accessibilityActions={actions?.length ? actions : undefined}
      onAccessibilityAction={onAction ? (ev) => onAction(ev.nativeEvent.actionName) : undefined}
      style={({ pressed }) => [
        styles.chip,
        // not answered yet: an outline only (a dashed border takes one width all round on iOS)
        unanswered && { borderColor: color, borderStyle: "dashed", borderWidth: 1 },
        r === "declined" && { opacity: 0.55 },
        pressed && { opacity: 0.4 },
        style,
      ]}
    >
      {/* the tint, over an opaque chip: one beside or over another never shows the other through */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: unanswered ? "transparent" : tint(color, (r === "tentative" || busy ? 0.12 : r === "declined" ? 0.08 : 0.22) * (past ? 0.6 : 1)) }]} />
      <View style={[styles.bar, { backgroundColor: color }, (unanswered || past) && { opacity: 0.5 }]} />
      {titleStyle ? <Animated.View style={titleStyle}>{name}</Animated.View> : name}
      {lines > 1 && !e.all_day ? (
        <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={styles.time} numberOfLines={1}>
          {time(e.start)}
          {r === "tentative" ? " · Maybe" : unanswered ? " · Not answered" : ""}
          {e.location ? ` · ${e.location}` : ""}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { position: "absolute", overflow: "hidden", backgroundColor: C.bg, borderRadius: 6, paddingLeft: 8, paddingRight: 5, paddingVertical: 3, borderCurve: "continuous" },
  bar: { position: "absolute", left: 0, top: 0, bottom: 0, width: 3 },
  title: { fontSize: 12.5, lineHeight: 15, fontWeight: "600", color: C.label },
  struck: { textDecorationLine: "line-through" },
  time: { fontSize: 11, lineHeight: 14, color: C.secondary, fontVariant: ["tabular-nums"] },
});
