import { SymbolView, type SFSymbol } from "expo-symbols";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type ColorValue, type ViewInstance } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { Extrapolation, interpolate, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { act } from "@/lib/client";
import { deleteDraftRows } from "@/lib/draftRows";
import { haptic } from "@/lib/haptics";
import { marked } from "@/lib/highlight";
import { listDate, participantsLine, subjectOf } from "@/lib/format";
import type { PreviewLines } from "@/lib/density";
import { draftTo, fullSwipeAt, preview, rowActions, rowExit, rowLabel, stacksDate, swiped } from "@/lib/row";
import { rotorActing } from "@/lib/rowFocus";
import { threadKey, type Action, type Thread } from "@/lib/types";
import { useUi } from "@/lib/ui";
import type { Shape } from "@/lib/accountMark";
import { AccountDot } from "./AccountDot";
import { RowMenu, runRowItem } from "./RowMenu";
import { SwipeHaptic } from "./SwipeHaptic";
import { C } from "./theme";

type Props = {
  thread: Thread;
  selected: boolean;
  /** The account's colour and address, shown (and read) when the list mixes accounts. */
  accountColor: string | null;
  accountEmail?: string;
  /** The account's shape, drawn with Differentiate Without Color on (lib/accountMark). */
  accountShape?: Shape;
  me?: string;
  /** Where a search result lives (Inbox, Archived, a label) and its icon: only a search through all mail shows it. */
  place?: string;
  placeIcon?: SFSymbol;
  /** Does opening it push a screen (folded)? Then the row ends in a chevron, as in Mail; beside the reader it doesn't. */
  pushes: boolean;
  /** The text size setting's scale, to keep the unread dot level with the sender's name at every size. */
  fontScale: number;
  onPress: (t: Thread) => void;
  /** How many lines of each mail's preview the list shows (pinched on the list). */
  lines: PreviewLines;
  /** Your addresses, for the long-press preview's To line and its Reply All. */
  mine: string[];
  /** Picking threads to act on at once (Select): a tap picks the row, and the swipes and the long press rest. */
  picking: boolean;
  picked: boolean;
  /** The start of today (lib/useToday): its date says "Yesterday" once the day turns over, not last night's time. */
  today: number;
  /** A search's words (lib/highlight), marked in the result's sender, subject and preview, as in Mail's results. */
  terms?: readonly string[];
};

/** The sender line's height at the default text size (17 pt San Francisco), which the unread dot centres on. */
const FIRST_LINE = 20.3;
const DOT = 10;
/** Select's circle, as Mail's, centred on the sender line like the dot. */
const CHECK = 22;

const ACTION_W = 78;
/**
 * A swipe button's word grows with Dynamic Type only as far as the largest standard size, as Mail's: past it,
 * "Archive" was wider than its 78 pt button and broke mid-word.
 */
const ACTION_TEXT = { maxFontSizeMultiplier: 1.4, numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.8 } as const;
/** How far the row moves right before letting go toggles read. */
const LEFT_THRESHOLD = 70;
const RIGHT = ACTION_W * 3;

function SwipeAction({ icon, label, color, progress, index, count, onPress }: { icon: SFSymbol; label: string; color: ColorValue; progress: SharedValue<number>; index: number; count: number; onPress: () => void }) {
  // the buttons slide out from under the row, the outermost travelling furthest, as in Mail. Shut, the row hides
  // them, and they're hidden too, so a row fading in or out of the list never shows them through it.
  const style = useAnimatedStyle(() => ({
    opacity: progress.value > 0 ? 1 : 0,
    transform: [{ translateX: interpolate(progress.value, [0, 1], [((count - index) * ACTION_W) / (count + 1), 0], Extrapolation.CLAMP) }],
  }));
  return (
    <Animated.View style={[styles.action, { backgroundColor: color }, style]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.actionHit}>
        <SymbolView name={icon} tintColor="white" size={22} weight="medium" />
        <Text style={styles.actionText} {...ACTION_TEXT}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

/**
 * The three buttons a swipe to the left shows, and the full swipe past them: once the row is well on its way off
 * the screen, the last button (Archive, or Inbox) takes the whole width, with a tick, and letting go does it, as in
 * Mail. Short of that, the room the row leaves past the buttons is the first button's colour, so nothing shows through.
 */
function RightActions({ t, progress, translation, rowWidth, onArm, run, leave }: {
  t: Thread; progress: SharedValue<number>; translation: SharedValue<number>; rowWidth: SharedValue<number>;
  onArm: (armed: boolean) => void; run: (a: Action) => void; leave: (a: Action) => boolean;
}) {
  const armed = useSharedValue(0);
  // the button that takes the row's whole width as it goes: the last one for a full swipe, or the one tapped
  const [cover, setCover] = useState<"trash" | "primary">("primary");
  // a tapped button sending the row off: its way past the full swipe's line doesn't arm (or tick) a full swipe too
  const leaving = useSharedValue(false);
  // shut again (a row that stays listed slides back): the next swipe starts afresh
  useAnimatedReaction(
    () => translation.value === 0,
    (shut) => {
      if (!shut || !leaving.value) return;
      leaving.value = false;
      armed.value = 0;
      scheduleOnRN(setCover, "primary");
    },
  );
  useAnimatedReaction(
    () => !leaving.value && rowWidth.value > 0 && -translation.value > fullSwipeAt(rowWidth.value, RIGHT),
    (now, was) => {
      if (was === null || now === was) return;
      armed.value = withTiming(now ? 1 : 0, { duration: 160 });
      scheduleOnRN(onArm, now);
    },
  );
  // both layers sit at the row's right edge and reach as far left as the row has gone
  const gap = useAnimatedStyle(() => ({ opacity: translation.value < 0 ? 1 : 0, width: Math.max(RIGHT, -translation.value) }));
  // it grows from the button's own place at the right to wherever the row has got to
  const from = cover === "trash" ? 2 * ACTION_W : ACTION_W;
  const full = useAnimatedStyle(() => ({
    opacity: armed.value > 0 ? 1 : 0,
    width: interpolate(armed.value, [0, 1], [from, Math.max(RIGHT, -translation.value)]),
  }));
  const primary = t.in_inbox
    ? { icon: "archivebox.fill" as const, label: "Archive", action: "archive" as const, color: C.purple }
    : { icon: "tray.and.arrow.down.fill" as const, label: "Inbox", action: "inbox" as const, color: C.purple };
  const trash = { icon: "trash.fill" as const, label: "Trash", action: "trash" as const, color: C.red };
  const covering = cover === "trash" ? trash : primary;
  // a tap on a button that takes the thread out of the list sends the row off the edge under that button, as a full
  // swipe does, rather than closing the row back over it as it fades out
  const go = (b: typeof trash | typeof primary) => {
    // already going (a second tap, on this button or the other): it goes as the first tap said
    if (!leave(b.action)) return;
    setCover(b === trash ? "trash" : "primary");
    leaving.value = true;
    armed.value = withTiming(1, { duration: 160 });
  };
  return (
    <View style={{ width: RIGHT, flexDirection: "row" }}>
      <Animated.View style={[styles.layer, { backgroundColor: C.orange }, gap]} pointerEvents="none" />
      <SwipeAction icon={t.starred ? "star.slash.fill" : "star.fill"} label={t.starred ? "Unstar" : "Star"} color={C.orange} progress={progress} index={0} count={3} onPress={() => run(t.starred ? "unstar" : "star")} />
      <SwipeAction icon={trash.icon} label={trash.label} color={trash.color} progress={progress} index={1} count={3} onPress={() => go(trash)} />
      <SwipeAction icon={primary.icon} label={primary.label} color={primary.color} progress={progress} index={2} count={3} onPress={() => go(primary)} />
      <Animated.View style={[styles.layer, { backgroundColor: covering.color }, full]} pointerEvents="none">
        <View style={styles.actionHit}>
          <SymbolView name={covering.icon} tintColor="white" size={22} weight="medium" />
          <Text style={styles.actionText} {...ACTION_TEXT}>{covering.label}</Text>
        </View>
      </Animated.View>
    </View>
  );
}

/** Each listed row's own view, for VoiceOver's focus to land on (lib/rowFocus). */
const rowViews = new Map<string, ViewInstance>();

/** Moves VoiceOver to a listed row, as after the rotor took the row it was on away. */
export function focusRow(key: string) {
  const v = rowViews.get(key);
  if (v) AccessibilityInfo.sendAccessibilityEvent(v, "focus");
}

/**
 * A draft's swipe, as in Mail's Drafts: one Delete, which takes the draft and leaves the conversation it answers
 * (lib/draftRows). Swiped well past it, the button takes the row's whole width, with a tick, and letting go deletes it.
 */
function DraftActions({ progress, translation, rowWidth, onArm, leave }: {
  progress: SharedValue<number>; translation: SharedValue<number>; rowWidth: SharedValue<number>;
  onArm: (armed: boolean) => void; leave: () => boolean;
}) {
  const armed = useSharedValue(0);
  const leaving = useSharedValue(false);
  useAnimatedReaction(
    () => translation.value === 0,
    (shut) => {
      if (!shut || !leaving.value) return;
      leaving.value = false;
      armed.value = 0;
    },
  );
  useAnimatedReaction(
    () => !leaving.value && rowWidth.value > 0 && -translation.value > fullSwipeAt(rowWidth.value, ACTION_W),
    (now, was) => {
      if (was === null || now === was) return;
      armed.value = withTiming(now ? 1 : 0, { duration: 160 });
      scheduleOnRN(onArm, now);
    },
  );
  // the red reaches as far left as the row has gone, so nothing shows through past the button
  const gap = useAnimatedStyle(() => ({ opacity: translation.value < 0 ? 1 : 0, width: Math.max(ACTION_W, -translation.value) }));
  const full = useAnimatedStyle(() => ({ opacity: armed.value > 0 ? 1 : 0, width: interpolate(armed.value, [0, 1], [ACTION_W, Math.max(ACTION_W, -translation.value)]) }));
  const go = () => {
    if (!leave()) return;
    leaving.value = true;
    armed.value = withTiming(1, { duration: 160 });
  };
  return (
    <View style={{ width: ACTION_W, flexDirection: "row" }}>
      <Animated.View style={[styles.layer, { backgroundColor: C.red }, gap]} pointerEvents="none" />
      <SwipeAction icon="trash.fill" label="Delete" color={C.red} progress={progress} index={0} count={1} onPress={go} />
      <Animated.View style={[styles.layer, { backgroundColor: C.red }, full]} pointerEvents="none">
        <View style={styles.actionHit}>
          <SymbolView name="trash.fill" tintColor="white" size={22} weight="medium" />
          <Text style={styles.actionText} {...ACTION_TEXT}>Delete</Text>
        </View>
      </Animated.View>
    </View>
  );
}

/** Text with a search's words marked, inside a row's Text. */
function Marked({ text, terms }: { text: string; terms?: readonly string[] }) {
  if (!terms?.length) return text;
  return marked(text, terms).map((r, i) => (r.hit ? <Text key={i} style={styles.hit}>{r.text}</Text> : r.text));
}

function ThreadRowImpl({ thread: t, selected, accountColor, accountEmail, accountShape, me, place, placeIcon, pushes, fontScale, onPress, lines, mine, picking, picked, today, terms }: Props) {
  const ref = useRef<SwipeableMethods>(null);
  // the row as the list's one-open-row knows it: the same one for the row's life, so it can forget it as it goes
  const [self] = useState(() => ({ close: () => ref.current?.close() }));
  // a row that goes with its buttons out (a search, another mailbox) never says it shut: the list's next tap is a
  // tap, not one that closes a row that's gone
  useEffect(() => () => swiped.closed(self), [self]);
  const draft = t.draft;
  const unread = t.unread > 0;
  // a draft's row is about the draft, not whether the conversation's been read
  const marked = unread && !draft;
  const stacked = stacksDate(fontScale);
  const shut = () => {
    swiped.closed(self);
    ref.current?.close();
  };
  const run = (action: Action) => {
    shut();
    void act(t.account_id, t.thread_id, action);
  };

  // the full swipe: armed past the line, with a tick; done on letting go
  const rowWidth = useSharedValue(0);
  const width = useRef(0);
  const armed = useRef(false);
  const translation = useRef<SharedValue<number> | null>(null);
  const onArm = (on: boolean) => {
    armed.current = on;
    if (on) haptic.threshold();
    else haptic.released();
  };
  // a full swipe, or a tap on Trash or Archive (a draft's Delete): the row carries on off the edge, then goes; one
  // that stays listed (All Mail keeps what's archived) slides back
  const [exit] = useState(rowExit);
  const leave = (action: Action | "deleteDraft") => {
    if (!exit.start()) return false;
    armed.current = false;
    swiped.closed(self);
    if (translation.current) translation.current.value = withTiming(-width.current, { duration: 160 });
    setTimeout(() => {
      if (action === "deleteDraft") deleteDraftRows([t]);
      else void act(t.account_id, t.thread_id, action);
      setTimeout(() => {
        ref.current?.close();
        exit.back();
      }, 250);
    }, 160);
    return true;
  };

  // the swipes and the long-press menu, for VoiceOver's actions rotor
  const actions = rowActions(t);
  const key = threadKey(t);
  const view = useCallback(
    (v: ViewInstance | null) => {
      if (v) rowViews.set(key, v);
      else if (rowViews.get(key)) rowViews.delete(key);
    },
    [key],
  );

  // The swipe buttons are most of a row's native views, and a list scrolls past hundreds of rows it never swipes: they
  // mount at the row's first touch, not with it. Their room is there from the start, so a swipe that begins before
  // they've mounted still opens as far (the swipe measures it as it starts), and they fill it a frame later.
  const [touched, setTouched] = useState(false);

  const press = () => {
    // the row sliding off the edge: a tap on it doesn't open the thread that's going
    if (exit.going) return;
    // a row's swipe buttons showing (this one's or another's): the tap puts them away, and opens nothing, as in Mail
    if (swiped.closeOpen()) return;
    if (!picking) return onPress(t);
    haptic.select();
    useUi.getState().togglePicked(key);
  };

  const row = (
    <Pressable
      ref={view}
      onPress={press}
      onTouchStart={touched || picking ? undefined : () => setTouched(true)}
      onLayout={(e) => {
        width.current = e.nativeEvent.layout.width;
        rowWidth.value = width.current;
      }}
      style={({ pressed }) => [styles.row, lines === 0 && styles.rowDense, (selected || pressed || picked) && { backgroundColor: C.selected }]}
      accessibilityRole="button"
      accessibilityLabel={rowLabel(t, { me, account: accountColor ? accountEmail : undefined, place, now: new Date(today), terms })}
      // picking, VoiceOver says whether it's picked, and a double tap picks it, as Mail's Select does
      accessibilityState={picking ? { selected: picked } : undefined}
      accessibilityHint={picking ? (picked ? "Double tap to deselect" : "Double tap to select") : undefined}
      accessibilityActions={picking ? undefined : actions}
      onAccessibilityAction={(e) => {
        const a = actions.find((x) => x.name === e.nativeEvent.actionName);
        if (!a) return;
        // one that takes the row away (Archive, Trash) moves VoiceOver to the row taking its place
        rotorActing(key);
        runRowItem(t, a.item);
      }}
    >
      {picking ? (
        <View style={[styles.check, { paddingTop: Math.max(0, Math.round(FIRST_LINE * fontScale - CHECK)) / 2 }]}>
          <SymbolView name={picked ? "checkmark.circle.fill" : "circle"} size={CHECK} weight="regular" tintColor={picked ? C.tint : C.tertiary} />
        </View>
      ) : null}
      <View style={[styles.gutter, { paddingTop: Math.max(0, Math.round(FIRST_LINE * fontScale - DOT)) / 2 }]}>
        {marked ? <View style={[styles.dot, { backgroundColor: C.blue }]} /> : null}
        {t.starred ? <SymbolView name="star.fill" size={11} tintColor={C.orange} style={{ marginTop: marked ? 6 : 0 }} /> : null}
      </View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={[styles.from, marked && styles.fromUnread]} numberOfLines={stacked ? 2 : 1}>
            {draft ? (
              // a draft reads as Gmail's do: who it's going to, under its marker
              <>
                <Text style={{ color: C.red }}>Draft</Text>
                <Text style={styles.to}> to </Text>
                {draftTo(draft)}
              </>
            ) : (
              <Marked text={participantsLine(t, me)} terms={terms} />
            )}
            {t.count > 1 ? <Text style={styles.count}>{`  ${t.count}`}</Text> : null}
          </Text>
          {stacked ? null : <Meta t={t} accountColor={accountColor} accountShape={accountShape} today={today} />}
          {pushes && !picking ? <SymbolView name="chevron.right" size={11} weight="semibold" tintColor={C.tertiary} style={{ marginLeft: 5 }} /> : null}
        </View>
        {/* at the largest text sizes the date has a line of its own, so the sender's name isn't cut to a few letters */}
        {stacked ? (
          <View style={styles.top}>
            <Meta t={t} accountColor={accountColor} accountShape={accountShape} today={today} />
          </View>
        ) : null}
        {/* regular whether read or not, as in Mail: the dot and the sender's weight say unread, and a search's words,
            heavier, still stand out against it */}
        <Text style={styles.subject} numberOfLines={1}>
          <Marked text={subjectOf(t.subject)} terms={terms} />
        </Text>
        {/* pinched all the way in, the list is sender and subject alone, as Mail's with no preview lines */}
        {lines ? (
          <Text style={styles.snippet} numberOfLines={lines}>
            {draft ? draft.snippet || "Nothing written yet" : <Marked text={preview(t, terms)} terms={terms} />}
          </Text>
        ) : null}
        {place ? (
          <View style={styles.place}>
            {placeIcon ? <SymbolView name={placeIcon} size={Math.round(12 * Math.min(fontScale, 2))} tintColor={C.secondary} /> : null}
            <Text style={styles.placeText} numberOfLines={1}>
              {place}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );

  return (
    <Swipeable
      ref={ref}
      enabled={!picking}
      // the row follows the finger, as in Mail, so a full swipe is a swipe across, not further than the screen
      friction={1}
      leftThreshold={LEFT_THRESHOLD}
      rightThreshold={50}
      overshootLeft={false}
      onSwipeableClose={() => swiped.closed(self)}
      onSwipeableWillOpen={(dir) => {
        swiped.opened(self);
        if (dir === "left" && armed.current) return void leave(draft ? "deleteDraft" : t.in_inbox ? "archive" : "inbox");
        // a swipe to the right (the row moving right, opening the left action) toggles read at once, as in Mail;
        // the library names the direction the row moves, not the side that opens
        if (dir === "right" && !draft) run(unread ? "read" : "unread");
      }}
      // a draft is yours: there's nothing to mark read
      renderLeftActions={draft ? undefined : (progress) => (
        <View style={{ width: ACTION_W, flexDirection: "row" }}>
          {touched ? (
            <>
              <SwipeHaptic progress={progress} at={LEFT_THRESHOLD / ACTION_W} />
              <SwipeAction icon={unread ? "envelope.open.fill" : "envelope.badge.fill"} label={unread ? "Read" : "Unread"} color={C.blue} progress={progress} index={0} count={1} onPress={() => run(unread ? "read" : "unread")} />
            </>
          ) : null}
        </View>
      )}
      renderRightActions={(progress, tr) => {
        translation.current = tr;
        if (!touched) return <View style={{ width: draft ? ACTION_W : RIGHT }} />;
        if (draft) return <DraftActions progress={progress} translation={tr} rowWidth={rowWidth} onArm={onArm} leave={() => leave("deleteDraft")} />;
        return <RightActions t={t} progress={progress} translation={tr} rowWidth={rowWidth} onArm={onArm} run={run} leave={leave} />;
      }}
    >
      {/* a draft opens in the composer: it has no thread to preview or answer */}
      {picking || draft ? row : (
        <RowMenu thread={t} mine={mine} onOpen={onPress}>
          {row}
        </RowMenu>
      )}
    </Swipeable>
  );
}

/** The marks by the date: the account's colour in a mixed list, an attachment, and the date (a draft's own). */
function Meta({ t, accountColor, accountShape, today }: { t: Thread; accountColor: string | null; accountShape?: Shape; today: number }) {
  return (
    <>
      {accountColor ? <AccountDot color={accountColor} shape={accountShape ?? "circle"} size={8} style={styles.account} /> : null}
      {t.has_attachments ? <SymbolView name="paperclip" size={12} tintColor={C.secondary} style={{ marginRight: 4 }} /> : null}
      <Text style={styles.date}>{listDate(t.draft?.date ?? t.last_date, new Date(today))}</Text>
    </>
  );
}

export const ThreadRow = memo(ThreadRowImpl);

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingVertical: 10, paddingRight: 16, backgroundColor: C.bg },
  rowDense: { paddingVertical: 8 },
  check: { width: 36, alignItems: "flex-end" },
  gutter: { width: 28, alignItems: "center" },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  body: { flex: 1, minWidth: 0 },
  top: { flexDirection: "row", alignItems: "center", marginBottom: 1 },
  from: { flex: 1, fontSize: 17, fontWeight: "500", color: C.label, letterSpacing: -0.4 },
  fromUnread: { fontWeight: "600" },
  to: { fontWeight: "400", color: C.secondary },
  count: { fontSize: 15, fontWeight: "400", color: C.secondary },
  account: { marginRight: 6 },
  date: { fontSize: 15, color: C.secondary, fontVariant: ["tabular-nums"] },
  subject: { fontSize: 15, color: C.label, letterSpacing: -0.2 },
  snippet: { fontSize: 15, lineHeight: 20, color: C.secondary, letterSpacing: -0.2, marginTop: 1 },
  place: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 4 },
  placeText: { flexShrink: 1, fontSize: 13, color: C.secondary },
  // a search's words: the text's own colour, heavier, as Mail's results mark them
  hit: { color: C.label, fontWeight: "600" },
  action: { width: ACTION_W, height: "100%" },
  actionHit: { width: ACTION_W, flex: 1, alignItems: "center", justifyContent: "center", gap: 4 },
  actionText: { color: "white", fontSize: 13, fontWeight: "500" },
  // the full swipe's layers: from the row's right edge to wherever the row has got to
  layer: { position: "absolute", right: 0, top: 0, bottom: 0 },
});
