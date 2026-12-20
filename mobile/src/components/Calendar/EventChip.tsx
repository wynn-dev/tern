import { memo, type ComponentProps } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type Insets, type LayoutChangeEvent, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import { busyOnly, colorOf, fitsLine, RESPONSE_WORD, tint, title, titleFit } from "@/lib/calendar";
import type { CalEvent, Calendar } from "@/lib/types";
import { C } from "../theme";
import { fastTime, fastWhenText, opaqueTint } from "./format";

/**
 * How far the grid's text follows a larger text size: its hours, days and chips sit in boxes of fixed points, so past
 * this they'd clip rather than read better (Calendar's grid grows as little). Lists (the agenda, the sheet) scale fully.
 */
export const GRID_TEXT_MAX = 1.3;

type Props = {
  e: CalEvent;
  cal?: Calendar;
  past: boolean;
  style: ViewStyle;
  onPress: () => void;
  /** Lines of text it has room for. */
  lines: number;
  /**
   * Moves the text along the chip: an all-day bar's title keeps to the days on screen as they scroll, and a timed
   * event's text to the top of the view while its start is scrolled above it. `onTextLayout` gives the text's height.
   */
  titleStyle?: ComponentProps<typeof Animated.View>["style"];
  onTextLayout?: (ev: LayoutChangeEvent) => void;
  /** Its width, when it's narrow enough that a word might not fit a line (lib/calendar.ts titleFit). */
  width?: number;
  /** Taps a little above and below it count: a short event still answers a finger (lib/calendar.ts chipSlop). */
  hitSlop?: Insets;
  /** Left out of what VoiceOver reads: drawn off screen. */
  hidden?: boolean;
  /** VoiceOver's actions rotor: moving and resizing it without a drag (lib/a11y). */
  actions?: { name: string; label: string }[];
  onAction?: (name: string) => void;
  /** Passed from DayGrid so hundreds of chips don't each subscribe to Dimensions. */
  fontScale?: number;
  /** Passed from DayGrid so chips can pre-blend an opaque tint without an extra child View. */
  dark?: boolean;
};

/**
 * An event on the grid: its calendar's colour as a tint and a bar down its side, the title first and then the time
 * (and where) when there's room. One that's over keeps its text readable, in grey on a paler tint. Your answer shows
 * in it: an outline only while you haven't answered, fainter for a maybe, struck through for a no.
 */
export const EventChip = memo(function EventChip(props: Props) {
  if (props.fontScale === undefined) return <EventChipWithWindow {...props} />;
  return <EventChipInner {...props} fontScale={props.fontScale} />;
});

function EventChipWithWindow(props: Props) {
  const { fontScale } = useWindowDimensions();
  return <EventChipInner {...props} fontScale={fontScale} />;
}

function EventChipInner({ e, cal, past, style, onPress, lines, titleStyle, onTextLayout, width, hitSlop, hidden, actions, onAction, fontScale, dark }: Props & { fontScale: number }) {
  const color = colorOf(e, cal);
  const r = e.self_response;
  const busy = busyOnly(e, cal);
  const unanswered = r === "needsAction";
  const tintAlpha = (r === "tentative" || busy ? 0.12 : r === "declined" ? 0.08 : 0.22) * (past ? 0.6 : 1);
  const opaqueBg = !unanswered && dark !== undefined ? opaqueTint(color, tintAlpha, dark) : undefined;
  // the chip's room for a line: its width less its padding
  const room = width ? width - 13 : 0;
  const scale = Math.min(fontScale, GRID_TEXT_MAX);
  const startLabel = lines > 1 && !e.all_day ? fastTime(e.start) : "";
  // the start time under the title, when there's a line for it and it fits whole: "20:…" says nothing, and the title
  // has that line instead
  const timed = !!startLabel && (!width || fitsLine(startLabel, room, styles.time.fontSize, scale));
  const titleLines = Math.max(1, lines - (timed ? 1 : 0));
  const heading = title(e);
  const fit = width ? titleFit(heading, room, styles.title.fontSize, scale, titleLines) : null;
  const titleText = [styles.title, past && { color: C.secondary }, r === "declined" && styles.struck, fit && fit.size !== styles.title.fontSize && { fontSize: fit.size, lineHeight: fit.size + 2.5 }];
  const name = fit?.lines ? (
    // too narrow for a word: whole words a line at a time, each cut short where it must be
    <View>
      {fit.lines.map((l, i) => (
        <Text key={i} maxFontSizeMultiplier={GRID_TEXT_MAX} style={titleText} numberOfLines={1} ellipsizeMode="tail">
          {l}
        </Text>
      ))}
    </View>
  ) : (
    <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={titleText} numberOfLines={titleLines}>
      {heading}
    </Text>
  );
  const when = timed ? (
    <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={styles.time} numberOfLines={1}>
      {startLabel}
      {r === "tentative" ? " · Maybe" : unanswered ? " · Not answered" : ""}
      {e.location ? ` · ${e.location}` : ""}
    </Text>
  ) : null;
  const a11yLabel = [heading, fastWhenText(e, true), r && r !== "accepted" ? RESPONSE_WORD[r] : null, e.location, cal?.name].filter(Boolean).join(", ");
  return (
    <Pressable
      onPress={onPress}
      hitSlop={hitSlop}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityActions={actions?.length ? actions : undefined}
      onAccessibilityAction={onAction ? (ev) => onAction(ev.nativeEvent.actionName) : undefined}
      style={({ pressed }) => [
        styles.chip,
        opaqueBg !== undefined && { backgroundColor: opaqueBg },
        // not answered yet: an outline only (a dashed border takes one width all round on iOS)
        unanswered && { borderColor: color, borderStyle: "dashed", borderWidth: 1 },
        r === "declined" && { opacity: 0.55 },
        pressed && { opacity: 0.4 },
        style,
      ]}
    >
      {/* when dark mode is known, the tint is pre-blended onto the opaque chip container to save 1 UIView + alpha blend per chip */}
      {!unanswered && opaqueBg === undefined ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: tint(color, tintAlpha) }]} />
      ) : null}
      <View style={[styles.bar, { backgroundColor: color }, (unanswered || past) && { opacity: 0.5 }]} />
      {titleStyle ? (
        <Animated.View style={titleStyle} onLayout={onTextLayout}>
          {name}
          {when}
        </Animated.View>
      ) : (
        <>
          {name}
          {when}
        </>
      )}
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
