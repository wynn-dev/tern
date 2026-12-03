import { SymbolView, type SFSymbol } from "expo-symbols";
import { memo, useRef } from "react";
import { Pressable, StyleSheet, Text, View, type ColorValue } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { act } from "@/lib/client";
import { listDate, participantsLine, subjectOf } from "@/lib/format";
import { rowActions, rowLabel } from "@/lib/row";
import type { Action, Thread } from "@/lib/types";
import { SwipeHaptic } from "./SwipeHaptic";
import { C } from "./theme";

type Props = {
  thread: Thread;
  selected: boolean;
  /** The account's colour and address, shown (and read) when the list mixes accounts. */
  accountColor: string | null;
  accountEmail?: string;
  me?: string;
  /** Does opening it push a screen (folded)? Then the row ends in a chevron, as in Mail; beside the reader it doesn't. */
  pushes: boolean;
  /** The text size setting's scale, to keep the unread dot level with the sender's name at every size. */
  fontScale: number;
  onPress: (t: Thread) => void;
};

/** The sender line's height at the default text size (17 pt San Francisco), which the unread dot centres on. */
const FIRST_LINE = 20.3;
const DOT = 10;

const ACTION_W = 78;
/** How far the row moves right before letting go toggles read. */
const LEFT_THRESHOLD = 70;

/** The row whose actions are showing: opening another closes it, as in Mail. */
let openRow: SwipeableMethods | null = null;

function SwipeAction({ icon, label, color, progress, index, count, onPress }: { icon: SFSymbol; label: string; color: ColorValue; progress: SharedValue<number>; index: number; count: number; onPress: () => void }) {
  // the buttons slide out from under the row, the outermost travelling furthest, as in Mail. Shut, the row hides
  // them, and they're hidden too, so a row fading in or out of the list never shows them through it.
  const style = useAnimatedStyle(() => ({
    opacity: progress.value > 0 ? 1 : 0,
    transform: [{ translateX: interpolate(progress.value, [0, 1], [((count - index) * ACTION_W) / (count + 1), 0]) }],
  }));
  return (
    <Animated.View style={[styles.action, { backgroundColor: color }, style]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.actionHit}>
        <SymbolView name={icon} tintColor="white" size={22} weight="medium" />
        <Text style={styles.actionText}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

function ThreadRowImpl({ thread: t, selected, accountColor, accountEmail, me, pushes, fontScale, onPress }: Props) {
  const ref = useRef<SwipeableMethods>(null);
  const unread = t.unread > 0;
  const run = (action: Parameters<typeof act>[2]) => {
    ref.current?.close();
    void act(t.account_id, t.thread_id, action);
  };

  return (
    <Swipeable
      ref={ref}
      friction={1.6}
      leftThreshold={LEFT_THRESHOLD}
      rightThreshold={50}
      overshootLeft={false}
      onSwipeableClose={() => {
        if (openRow === ref.current) openRow = null;
      }}
      onSwipeableWillOpen={(dir) => {
        if (openRow && openRow !== ref.current) openRow.close();
        openRow = ref.current;
        // a swipe to the right (the row moving right, opening the left action) toggles read at once, as in Mail;
        // the library names the direction the row moves, not the side that opens
        if (dir === "right") run(unread ? "read" : "unread");
      }}
      renderLeftActions={(progress) => (
        <View style={{ width: ACTION_W, flexDirection: "row" }}>
          <SwipeHaptic progress={progress} at={LEFT_THRESHOLD / ACTION_W} />
          <SwipeAction icon={unread ? "envelope.open.fill" : "envelope.badge.fill"} label={unread ? "Read" : "Unread"} color={C.blue} progress={progress} index={0} count={1} onPress={() => run(unread ? "read" : "unread")} />
        </View>
      )}
      renderRightActions={(progress) => (
        <View style={{ width: ACTION_W * 3, flexDirection: "row" }}>
          <SwipeAction icon={t.starred ? "star.slash.fill" : "star.fill"} label={t.starred ? "Unstar" : "Star"} color={C.orange} progress={progress} index={0} count={3} onPress={() => run(t.starred ? "unstar" : "star")} />
          <SwipeAction icon="trash.fill" label="Trash" color={C.red} progress={progress} index={1} count={3} onPress={() => run("trash")} />
          {t.in_inbox ? (
            <SwipeAction icon="archivebox.fill" label="Archive" color={C.purple} progress={progress} index={2} count={3} onPress={() => run("archive")} />
          ) : (
            <SwipeAction icon="tray.and.arrow.down.fill" label="Inbox" color={C.purple} progress={progress} index={2} count={3} onPress={() => run("inbox")} />
          )}
        </View>
      )}
    >
      <Pressable
        onPress={() => onPress(t)}
        style={({ pressed }) => [styles.row, (selected || pressed) && { backgroundColor: C.selected }]}
        accessibilityRole="button"
        accessibilityLabel={rowLabel(t, me, accountColor ? accountEmail : undefined)}
        accessibilityActions={rowActions(t)}
        onAccessibilityAction={(e) => run(e.nativeEvent.actionName as Action)}
      >
        <View style={[styles.gutter, { paddingTop: Math.max(0, Math.round(FIRST_LINE * fontScale - DOT)) / 2 }]}>
          {unread ? <View style={[styles.dot, { backgroundColor: C.blue }]} /> : null}
          {t.starred ? <SymbolView name="star.fill" size={11} tintColor={C.orange} style={{ marginTop: unread ? 6 : 0 }} /> : null}
        </View>
        <View style={styles.body}>
          <View style={styles.top}>
            <Text style={[styles.from, unread && styles.fromUnread]} numberOfLines={1}>
              {participantsLine(t, me)}
              {t.count > 1 ? <Text style={styles.count}>{`  ${t.count}`}</Text> : null}
            </Text>
            {accountColor ? <View style={[styles.account, { backgroundColor: accountColor }]} /> : null}
            {t.has_attachments ? <SymbolView name="paperclip" size={12} tintColor={C.secondary} style={{ marginRight: 4 }} /> : null}
            <Text style={styles.date}>{listDate(t.last_date)}</Text>
            {pushes ? <SymbolView name="chevron.right" size={11} weight="semibold" tintColor={C.tertiary} style={{ marginLeft: 5 }} /> : null}
          </View>
          <Text style={[styles.subject, unread && styles.subjectUnread]} numberOfLines={1}>
            {subjectOf(t.subject)}
          </Text>
          <Text style={styles.snippet} numberOfLines={2}>
            {t.summary || t.snippet}
          </Text>
        </View>
      </Pressable>
    </Swipeable>
  );
}

export const ThreadRow = memo(ThreadRowImpl);

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingVertical: 10, paddingRight: 16, backgroundColor: C.bg },
  gutter: { width: 28, alignItems: "center" },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  body: { flex: 1, minWidth: 0 },
  top: { flexDirection: "row", alignItems: "center", marginBottom: 1 },
  from: { flex: 1, fontSize: 17, fontWeight: "500", color: C.label, letterSpacing: -0.4 },
  fromUnread: { fontWeight: "600" },
  count: { fontSize: 15, fontWeight: "400", color: C.secondary },
  account: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  date: { fontSize: 15, color: C.secondary, fontVariant: ["tabular-nums"] },
  subject: { fontSize: 15, color: C.label, letterSpacing: -0.2 },
  subjectUnread: { fontWeight: "500" },
  snippet: { fontSize: 15, lineHeight: 20, color: C.secondary, letterSpacing: -0.2, marginTop: 1 },
  action: { width: ACTION_W, height: "100%" },
  actionHit: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4 },
  actionText: { color: "white", fontSize: 13, fontWeight: "500" },
});
