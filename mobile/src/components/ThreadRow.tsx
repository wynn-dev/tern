import { SymbolView, type SFSymbol } from "expo-symbols";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type ColorValue, type ViewInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { Easing, Extrapolation, interpolate, useAnimatedReaction, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { act } from "@/lib/client";
import { deleteDraftRows } from "@/lib/draftRows";
import { haptic } from "@/lib/haptics";
import { marked } from "@/lib/highlight";
import { listDate, participantsLine, subjectOf } from "@/lib/format";
import type { PreviewLines } from "@/lib/density";
import { draftTo, fullSwipeAt, PILL, pillHeight, pillOffset, pillsRoom, pillWidth, preview, rowActions, rowExit, rowLabel, stacksDate, swiped, swipeRelease, leadingRuns } from "@/lib/row";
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
  /** The text size setting's scale, to keep the unread dot level with the sender's name at every size. */
  fontScale: number;
  onPress: (t: Thread) => void;
  /** How many lines of each mail's preview the list shows (pinched on the list). */
  lines: PreviewLines;
  /** Your addresses, for the long-press preview's To line and its Reply All. */
  mine: string[];
  /** Lowercased set of `mine`, hoisted by ThreadList to avoid per-row allocations while scrolling. */
  mineSet?: ReadonlySet<string>;
  /** Long-press preview card size, hoisted by ThreadList so closed rows skip useWindowDimensions(). */
  previewCardSize?: { width: number; height: number };
  /** Picking threads to act on at once (Select): a tap picks the row, and the swipes and the long press rest. */
  picking: boolean;
  picked: boolean;
  /** The start of today (lib/useToday): its date says "Yesterday" once the day turns over, not last night's time. */
  today: number;
  /** Pre-allocated `new Date(today)` from ThreadList to avoid allocating two Dates per row on every render. */
  todayDate?: Date;
  /** A search's words (lib/highlight), marked in the result's sender, subject and preview, as in Mail's results. */
  terms?: readonly string[];
};

/** The sender line's height at the default text size (17 pt San Francisco), which the unread dot centres on. */
const FIRST_LINE = 20.3;
const DOT = 8;
/** Select's circle, as Mail's, centred on the sender line like the dot. */
const CHECK = 22;

/**
 * A swipe button's word grows with Dynamic Type only as far as the largest standard size, as Mail's: past it,
 * "Archive" was wider than its button and broke mid-word.
 */
const ACTION_TEXT = { maxFontSizeMultiplier: 1.4, numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.8 } as const;
/** How far the row moves right before letting go toggles read. */
const LEFT_THRESHOLD = 70;
/** How far the row moves to show its buttons: Read to the right; three, or a draft's Delete, to the left. */
const LEFT = pillsRoom(1);
const RIGHT = pillsRoom(3);
const DRAFT = pillsRoom(1);
/** A button's word shows when the buttons are this tall; in a row pinched down to two lines, the symbol says it alone. */
const LABELLED = 58;
/** Past its buttons the row still follows the finger, a little slower, so a full swipe has some give before it. */
const OVERSHOOT_FRICTION = 1.3;
/**
 * Let go, the row settles where it's going on a spring that starts at the finger's speed: quick, with no bounce, as
 * a row in iOS does.
 */
const SETTLE = { mass: 1, stiffness: 420, damping: 40 } as const;
/** A button growing to take the whole swipe, or giving it back when the finger does: a spring with a little life in it. */
const MORPH = { mass: 1, stiffness: 380, damping: 30 } as const;
/** The full swipe (or a tapped Trash or Archive) carries the row off the edge, keeping the finger's pace. */
const EXIT = { duration: 160, easing: Easing.out(Easing.cubic) };

type PillAction = { icon: SFSymbol; label: string; color: ColorValue; onPress: () => void };

/** A symbol's small bounce as a swipe crosses the line where letting go acts, with the haptic tick. */
function popped(pop: SharedValue<number>) {
  "worklet";
  pop.value = withSequence(withTiming(1.16, { duration: 90 }), withSpring(1, MORPH));
}

/**
 * One swipe button, shaped as Messages' are and moved by the row: it swells from a dot under the finger into its
 * rounded shape, and stretches on past it. The one a full swipe (or a tap) runs grows over the rest to fill what the
 * row uncovers, its symbol staying by the row as it goes. Shut, it's hidden, so a row fading in or out of the list
 * never shows it through.
 */
function Pill({ a, side, i, n, translation, rowHeight, armed, cover, pop, labelled }: {
  a: PillAction; side: "left" | "right"; i: number; n: number; translation: SharedValue<number>; rowHeight: SharedValue<number>;
  /** 0 to 1 as the covering button takes the whole swipe; the others fade under it. */
  armed: SharedValue<number>; cover: boolean; pop: SharedValue<number>; labelled: boolean;
}) {
  const right = side === "right";
  // each style reads the shared values itself (a style updates only for the ones it reads), and this works out the rest
  const frame = (x: number, on: number) => {
    "worklet";
    const r = Math.max(0, right ? -x : x);
    const w = pillWidth(r, n);
    const k = cover ? on : 0;
    return { w, k, width: w + (Math.max(0, r - PILL.edge - PILL.gap) - w) * k, off: pillOffset(r, n, i) };
  };
  const shape = useAnimatedStyle(() => {
    const { w, k, width, off } = frame(translation.value, armed.value);
    const h = pillHeight(w, rowHeight.value);
    const height = h + (pillHeight(Infinity, rowHeight.value) - h) * Math.min(1, k);
    const under = cover ? 0 : Math.min(1, Math.max(0, armed.value));
    const at = off + (PILL.edge - off) * k;
    return {
      width,
      height,
      top: (rowHeight.value - height) / 2,
      ...(right ? { right: at } : { left: at }),
      borderRadius: Math.max(0, Math.min(PILL.radius, width / 2, height / 2)),
      opacity: interpolate(w, [0, 8], [0, 1], Extrapolation.CLAMP) * (1 - under),
      transform: [{ scale: 1 - 0.2 * under }],
    };
  });
  const content = useAnimatedStyle(() => {
    const { w, k, width } = frame(translation.value, armed.value);
    // centred while the button is no wider than its room; stretched, the symbol keeps to the row's side when it's
    // the one that runs (the only one, or the full swipe's)
    const centred = (width - PILL.width) / 2;
    const byRow = right ? 0 : width - PILL.width;
    const keep = n === 1 ? 1 : Math.min(1, k);
    const grown = Math.max(Math.min(1, k), interpolate(w, [18, PILL.width], [0, 1], Extrapolation.CLAMP));
    return {
      left: width <= PILL.width ? centred : centred + (byRow - centred) * keep,
      opacity: Math.max(Math.min(1, k), interpolate(w, [30, 52], [0, 1], Extrapolation.CLAMP)),
      transform: [{ scale: 0.55 + 0.45 * grown }],
    };
  });
  const symbol = useAnimatedStyle(() => ({ transform: [{ scale: cover ? pop.value : 1 }] }));
  return (
    <Animated.View style={[styles.pill, { backgroundColor: a.color, zIndex: cover ? 1 : 0 }, shape]}>
      <Pressable accessibilityRole="button" accessibilityLabel={a.label} onPress={a.onPress} style={StyleSheet.absoluteFill}>
        <Animated.View style={[styles.pillContent, content]}>
          <Animated.View style={symbol}>
            <SymbolView name={a.icon} tintColor="white" size={labelled ? 21 : 20} weight="semibold" />
          </Animated.View>
          {labelled ? <Text style={styles.actionText} {...ACTION_TEXT}>{a.label}</Text> : null}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Read or Unread, which a swipe to the right shows; letting go past its line runs it, and the row springs back. A drag
 * that began with the other side's buttons open can only shut the row: past the line on its way, the button doesn't
 * pop or tick as if letting go would run it.
 */
function LeadingAction({ a, progress, translation, rowHeight, labelled, live }: {
  a: PillAction; progress: SharedValue<number>; translation: SharedValue<number>; rowHeight: SharedValue<number>; labelled: boolean;
  live: SharedValue<boolean>;
}) {
  const still = useSharedValue(0);
  const pop = useSharedValue(1);
  useAnimatedReaction(
    () => live.value && translation.value >= LEFT_THRESHOLD,
    (past, was) => {
      if (was !== null && past && !was) popped(pop);
    },
  );
  return (
    <View style={{ width: LEFT }}>
      <SwipeHaptic progress={progress} at={LEFT_THRESHOLD / LEFT} live={live} />
      <Pill a={a} side="left" i={0} n={1} translation={translation} rowHeight={rowHeight} armed={still} cover pop={pop} labelled={labelled} />
    </View>
  );
}

/** A button the row's trailing swipe shows. One that takes the thread out of the list says so, and goes as it says. */
type Trailing = Omit<PillAction, "onPress"> & ({ onPress: () => void; leave?: never } | { leave: () => boolean; onPress?: never });

/**
 * The buttons a swipe to the left shows, and the full swipe past them: once the row is well on its way off the
 * screen, the outermost button (Archive or Inbox, a draft's Delete) grows over the others to fill the swipe, with a
 * tick, and letting go runs it, as in Mail. Dragged back, it gives the room back. A tap on a button that takes the
 * thread out of the list sends the row off the edge under that button, the same way.
 */
function TrailingActions({ buttons, translation, rowWidth, rowHeight, labelled, onArm }: {
  buttons: Trailing[]; translation: SharedValue<number>; rowWidth: SharedValue<number>; rowHeight: SharedValue<number>;
  labelled: boolean; onArm: (armed: boolean) => void;
}) {
  const n = buttons.length;
  const room = pillsRoom(n);
  const armed = useSharedValue(0);
  const pop = useSharedValue(1);
  // the button that takes the swipe as the row goes: the outermost for a full swipe, or the one tapped
  const [cover, setCover] = useState(n - 1);
  // a tapped button sending the row off: its way past the full swipe's line doesn't arm (or tick) a full swipe too
  const leaving = useSharedValue(false);
  // shut again (a row that stays listed slides back): the next swipe starts afresh
  useAnimatedReaction(
    () => translation.value === 0,
    (shut) => {
      if (!shut || !leaving.value) return;
      leaving.value = false;
      armed.value = 0;
      scheduleOnRN(setCover, n - 1);
    },
  );
  useAnimatedReaction(
    () => !leaving.value && rowWidth.value > 0 && -translation.value > fullSwipeAt(rowWidth.value, room),
    (now, was) => {
      if (was === null || now === was) return;
      armed.value = withSpring(now ? 1 : 0, MORPH);
      if (now) popped(pop);
      scheduleOnRN(onArm, now);
    },
  );
  const go = (i: number, leave: () => boolean) => {
    // already going (a second tap, on this button or another): it goes as the first tap said
    if (!leave()) return;
    setCover(i);
    leaving.value = true;
    armed.value = withSpring(1, MORPH);
  };
  return (
    <View style={{ width: room }}>
      {buttons.map((b, i) => (
        <Pill
          key={b.label}
          a={{ ...b, onPress: b.leave ? () => go(i, b.leave!) : b.onPress! }}
          side="right"
          i={i}
          n={n}
          translation={translation}
          rowHeight={rowHeight}
          armed={armed}
          cover={i === cover}
          pop={pop}
          labelled={labelled}
        />
      ))}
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

/** Text with a search's words marked, inside a row's Text. */
function Marked({ text, terms }: { text: string; terms?: readonly string[] }) {
  if (!terms?.length) return text;
  return marked(text, terms).map((r, i) => (r.hit ? <Text key={i} style={styles.hit}>{r.text}</Text> : r.text));
}

function ThreadRowImpl({ thread: t, selected, accountColor, accountEmail, accountShape, me, place, placeIcon, fontScale, onPress, lines, mine, mineSet, previewCardSize, picking, picked, today, todayDate, terms }: Props) {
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
  const nowDate = todayDate ?? new Date(today);
  const others = t.participants.length
    ? t.participants.filter((p) => (mineSet ? !mineSet.has(p.email.toLowerCase()) : !mine.some((m) => m.toLowerCase() === p.email.toLowerCase())))
    : t.participants;
  const people = participantsLine(others.length ? { participants: others } : t, me);
  const shut = () => {
    swiped.closed(self);
    ref.current?.close();
  };
  const run = (action: Action) => {
    shut();
    void act(t.account_id, t.thread_id, action);
  };
  // What the swipe's buttons say (Read or Unread, Star or Unstar, Archive or Inbox), and do: held from the swipe's
  // start until the row is shut again, so the one just done doesn't turn into its opposite as the row settles over it.
  // The mail changes at once; the next swipe shows what's next.
  const live = { unread, starred: !!t.starred, inbox: !!t.in_inbox };
  const now = useRef(live);
  now.current = live;
  const [held, setHeld] = useState<typeof live | null>(null);
  const face = held ?? live;
  // Whether letting go can run Read or Unread: not on a drag that began with the trailing buttons open, which the
  // swipe only ever shuts (or leaves open).
  const leadingLive = useSharedValue(true);
  // A pan iOS cancels (a call, Control Center, the long-press menu taking the touch) isn't a letting go, but the swipe
  // settles it as one and says it will open. What that would run waits for this pan, alongside the swipe's, to say how
  // the touch ended: let go, it runs; cancelled, it doesn't, and Read's side shuts. It wraps the whole swipe, not the
  // row inside it, which an open swipe stops from taking touches.
  const [release] = useState(swipeRelease);
  const touch = usePanGesture({
    runOnJS: true,
    enabled: !picking,
    activeOffsetX: [-10, 10],
    onBegin: () => release.began(),
    onFinalize: (e) => release.ended(e.canceled),
  });

  // the full swipe: armed past the line, with a tick; done on letting go
  const rowWidth = useSharedValue(0);
  const rowHeight = useSharedValue(0);
  const width = useRef(0);
  const height = useRef(0);
  // the buttons' words, when the row is tall enough for them under their symbols
  const [labelled, setLabelled] = useState(true);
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
    if (translation.current) translation.current.value = withTiming(-width.current, EXIT);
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
  const actions = useMemo(() => rowActions(t), [t.unread, t.starred, t.in_inbox, t.in_trash, t.in_spam, t.draft]);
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
  const touchedRef = useRef(false);
  const armSwipe = useCallback(() => {
    if (touchedRef.current) return;
    touchedRef.current = true;
    rowWidth.value = width.current;
    rowHeight.value = height.current;
    if (height.current > 0) {
      const next = height.current - 2 * PILL.inset >= LABELLED;
      if (!next) setLabelled(false);
    }
    setTouched(true);
  }, [rowWidth, rowHeight]);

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
      onTouchStart={touched || picking ? undefined : armSwipe}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        const h = e.nativeEvent.layout.height;
        width.current = w;
        height.current = h;
        // Skip Reanimated shared-value writes and setState while scrolling past untouched rows.
        if (touchedRef.current) {
          rowWidth.value = w;
          rowHeight.value = h;
          const next = h - 2 * PILL.inset >= LABELLED;
          setLabelled((was) => (was === next ? was : next));
        }
      }}
      style={({ pressed }) => [styles.row, lines === 0 && styles.rowDense, (selected || pressed || picked) && styles.selected]}
      accessibilityRole="button"
      accessibilityLabel={rowLabel(t, { me, account: accountColor ? accountEmail : undefined, place, now: nowDate, terms })}
      // picking, VoiceOver says whether it's picked, and a double tap picks it, as Mail's Select does
      accessibilityState={{ selected: picking ? picked : selected }}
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
        {marked ? <View style={[styles.dot, { backgroundColor: C.label }]} /> : null}
        {t.starred ? <SymbolView name="star.fill" size={11} tintColor={C.orange} style={{ marginTop: marked ? 6 : 0 }} /> : null}
      </View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={styles.subject} numberOfLines={stacked ? 2 : 1}>
            <Marked text={subjectOf(t.subject)} terms={terms} />
          </Text>
          {stacked ? null : <Meta t={t} accountColor={accountColor} accountShape={accountShape} nowDate={nowDate} />}
        </View>
        {/* at the largest text sizes the date has a line of its own, so the subject isn't cut to a few letters */}
        {stacked ? (
          <View style={styles.top}>
            <Meta t={t} accountColor={accountColor} accountShape={accountShape} nowDate={nowDate} />
          </View>
        ) : null}
        <Text style={styles.from} numberOfLines={stacked ? 2 : 1}>
          {draft ? (
            <>
              <Text style={{ color: C.red }}>Draft</Text>
              <Text style={styles.to}> to </Text>
              {draftTo(draft)}
            </>
          ) : <Marked text={people} terms={terms} />}
          {t.count > 1 ? <Text style={styles.count}>{`  ${t.count}`}</Text> : null}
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
    <GestureDetector gesture={touch}>
      <View collapsable={false}>
        <Swipeable
          ref={ref}
          enabled={!picking}
          // the row follows the finger, as in Mail, so a full swipe is a swipe across, not further than the screen; past
          // its buttons it gives a little, and let go it settles on a spring from the finger's own speed
          friction={1}
          overshootFriction={OVERSHOOT_FRICTION}
          animationOptions={SETTLE}
          leftThreshold={LEFT_THRESHOLD}
          rightThreshold={50}
          simultaneousWith={touch}
          onSwipeableOpenStartDrag={() => {
            release.dragged();
            leadingLive.value = leadingRuns("shut");
            setHeld(now.current);
          }}
          onSwipeableCloseStartDrag={(dir) => {
            release.dragged();
            leadingLive.value = leadingRuns(dir);
          }}
          onSwipeableClose={() => {
            swiped.closed(self);
            setHeld(null);
          }}
          onSwipeableWillOpen={(dir) => {
            swiped.opened(self);
            if (dir === "left" && armed.current) {
              const action = draft ? "deleteDraft" : face.inbox ? "archive" : "inbox";
              // cancelled, it settles with its buttons open, as letting go short of the line does
              return release.settle(() => void leave(action), () => {});
            }
            // a swipe to the right (the row moving right, opening the left action) toggles read at once, as in Mail;
            // the library names the direction the row moves, not the side that opens
            if (dir === "right" && !draft) {
              const action = face.unread ? "read" : "unread";
              release.settle(() => run(action), shut);
            }
          }}
          // a draft is yours: there's nothing to mark read
          renderLeftActions={draft ? undefined : (progress, tr) =>
            touched ? (
              <LeadingAction
                a={{ icon: face.unread ? "envelope.open.fill" : "envelope.badge.fill", label: face.unread ? "Read" : "Unread", color: C.blue, onPress: () => run(face.unread ? "read" : "unread") }}
                progress={progress}
                translation={tr}
                rowHeight={rowHeight}
                labelled={labelled}
                live={leadingLive}
              />
            ) : <View style={{ width: LEFT }} />
          }
          renderRightActions={(_, tr) => {
            translation.current = tr;
            if (!touched) return <View style={{ width: draft ? DRAFT : RIGHT }} />;
            const buttons: Trailing[] = draft
              ? [{ icon: "trash.fill", label: "Delete", color: C.red, leave: () => leave("deleteDraft") }]
              : [
                  { icon: face.starred ? "star.slash.fill" : "star.fill", label: face.starred ? "Unstar" : "Star", color: C.orange, onPress: () => run(face.starred ? "unstar" : "star") },
                  { icon: "trash.fill", label: "Trash", color: C.red, leave: () => leave("trash") },
                  face.inbox
                    ? { icon: "archivebox.fill", label: "Archive", color: C.purple, leave: () => leave("archive") }
                    : { icon: "tray.and.arrow.down.fill", label: "Inbox", color: C.purple, leave: () => leave("inbox") },
                ];
            return <TrailingActions buttons={buttons} translation={tr} rowWidth={rowWidth} rowHeight={rowHeight} labelled={labelled} onArm={onArm} />;
          }}
        >
          {/* a draft opens in the composer: it has no thread to preview or answer */}
          {picking || draft ? row : (
            <RowMenu thread={t} mine={mine} mineSet={mineSet} size={previewCardSize} onOpen={onPress}>
              {row}
            </RowMenu>
          )}
        </Swipeable>
      </View>
    </GestureDetector>
  );
}

/** The marks by the date: the account's colour in a mixed list, an attachment, and the date (a draft's own). */
function Meta({ t, accountColor, accountShape, nowDate }: { t: Thread; accountColor: string | null; accountShape?: Shape; nowDate: Date }) {
  return (
    <>
      {accountColor ? <AccountDot color={accountColor} shape={accountShape ?? "circle"} size={6} style={styles.account} /> : null}
      {t.has_attachments ? <SymbolView name="paperclip" size={12} tintColor={C.secondary} style={{ marginRight: 4 }} /> : null}
      <Text style={styles.date}>{listDate(t.draft?.date ?? t.last_date, nowDate)}</Text>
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
  from: { fontSize: 15, fontWeight: "400", color: C.label, letterSpacing: -0.2 },
  selected: { backgroundColor: C.selected, borderRadius: 12, borderCurve: "continuous" },
  to: { fontWeight: "400", color: C.secondary },
  count: { fontSize: 13, fontWeight: "400", color: C.secondary },
  account: { marginRight: 6 },
  date: { fontSize: 13, color: C.secondary, fontVariant: ["tabular-nums"] },
  subject: { flex: 1, fontSize: 17, fontWeight: "600", color: C.label, letterSpacing: -0.4, marginRight: 6 },
  snippet: { fontSize: 15, lineHeight: 19, color: C.secondary, letterSpacing: -0.2, marginTop: 1 },
  place: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 4 },
  placeText: { flexShrink: 1, fontSize: 13, color: C.secondary },
  // a search's words: the text's own colour, heavier, as Mail's results mark them
  hit: { color: C.label, fontWeight: "700" },
  pill: { position: "absolute", overflow: "hidden", borderCurve: "continuous" },
  pillContent: { position: "absolute", top: 0, bottom: 0, width: PILL.width, alignItems: "center", justifyContent: "center", gap: 3 },
  actionText: { color: "white", fontSize: 12, fontWeight: "600", letterSpacing: -0.1 },
});
