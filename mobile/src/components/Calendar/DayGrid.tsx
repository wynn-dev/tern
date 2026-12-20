import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewInstance } from "react-native";
import { GestureDetector, usePanGesture, usePinchGesture } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import {
  addDays, allDayAt, atClock, calendarOf, edgeSpeed, chipAt, clockHours, colorOf, dayAt, dayIndex, dragged, eventKey, layoutAllDay, layoutDay,
  hoursScrollMax, letGoAt, allDaySpan, tapSlops, fitsLine, focusHour, onScreen, stickyShift, pinchedColumns, pinchedFirst, pinchedHour, pinchedScrollY, rowsShown, scrollYFor, slotAt, stripMoves, stripWindow, startOfDay, title, useCal, daySpan, titleShift, type DragKind, type Placed, type More,
} from "@/lib/calendar";
import { stepDays, stepped } from "@/lib/a11y";
import { haptic } from "@/lib/haptics";
import type { CalEvent, Calendar } from "@/lib/types";
import { C } from "../theme";
import { bucketWindowEvents } from "./buckets";
import { EventChip, GRID_TEXT_MAX } from "./EventChip";
import { cachedEventSteps, fastDayLabel, fastHourLabels, fastStripStatus, fastTime } from "./format";
import { ScrollStatus } from "../../../modules/tern-scroll-status";

const GUTTER = 50;
const HEAD = 40;
const ALL_DAY_ROW = 24;
const HAIRLINE = StyleSheet.hairlineWidth;
/** A column narrower than this is too narrow to read a title in: a busier hour becomes a "+N". */
const MIN_COLUMN = 62;
/** The grid is one long strip of days, this many either side of where it started; past them it starts again round the day. */
const SPAN = 730;
const TOTAL = SPAN * 2 + 1;
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);

type Drag = { kind: DragKind; e: CalEvent | null; from: { start: number; end: number }; at: { start: number; end: number }; x0: number; y0: number; col0: number };

type Props = {
  /** How many days are on screen, and an hour's height. */
  columns: number;
  hour: number;
  /** The first day on screen. */
  anchor: number;
  events: CalEvent[];
  cals: Map<string, Calendar>;
  now: number;
  onEvent: (e: CalEvent) => void;
  /** A "+N": every event at that time. */
  onMore: (events: CalEvent[]) => void;
  /** A tap on an empty half hour: quick add from there. */
  onEmpty: (start: number) => void;
  /** Scrolled to a new first day. */
  onFirst: (day: number) => void;
  /** The days drawn (those on screen and some either side), to fetch their events. */
  onWindow: (from: number, to: number) => void;
  /** A pinch sideways reached a new number of days, and the first day that keeps the one under the fingers in place. */
  onColumns: (n: number, first: number) => void;
  /** Up and down, a new hour's height. */
  onHour: (h: number) => void;
  /** Whether an event can be dragged: one on a calendar you can write to, that you organize. */
  canDrag: (e: CalEvent) => boolean;
  /** A long press on an empty slot, dragged to a length: a new event for that time. */
  onCreate: (start: number, end: number) => void;
  /** A long press on the all-day row or a day's name, dragged over more days: a new all-day event on them. */
  onCreateAllDay: (start: number, end: number) => void;
  /** An event dragged to new times. */
  onMove: (e: CalEvent, start: number, end: number) => void;
  /** An all-day event dragged so many days on. */
  onMoveDays: (e: CalEvent, days: number) => void;
  /** Room under the last hour for a toolbar floating over the grid. */
  bottomInset?: number;
  /** The hour scrolled to, kept by the calendar screen while it's open. */
  kept: { current: number | null };
};

/**
 * Days side by side on an hour grid, as many as you pick (1–7, folded and unfolded each their own), on one strip that
 * scrolls sideways a day at a time, snapping to a day's edge. The hours stay put on the left; the day names and the
 * all-day row move with the days. Pinch sideways for more or fewer days, up and down for taller or shorter hours. A
 * long press lifts an event to drag it (its top or bottom edge to change its length), or on an empty slot, a new one.
 * The hour you'd scrolled to stays put through other days, a fold, and the agenda and back.
 */
export function DayGrid(p: Props) {
  const { columns, hour: HOUR, anchor, events, cals, now, onEvent, onMore, bottomInset = 0, kept } = p;
  const { fontScale } = useWindowDimensions();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { width, height } = size;
  const colW = width ? (width - GUTTER) / columns : 0;
  const multi = columns > 1;

  // ---------- the strip of days ----------
  // Everything that moves sideways (the days' names, the all-day row and the days themselves) is on the one native
  // scroll view, so it all moves with the finger in the same frame. A copy of where it is scrolled to (scrollX) drives
  // only what slides within it: an all-day title kept on screen.
  const [origin, setOrigin] = useState(() => addDays(startOfDay(anchor), -SPAN));
  const anchorI = dayIndex(origin, anchor);
  // the first day on screen once the strip comes to rest: the all-day row's height, and which days VoiceOver reaches, go by it
  const [first, setFirst] = useState(anchorI);
  // the day the days drawn are centred on: it moves a screenful at a time while the strip scrolls (stripMoves)
  const [centre, setCentre] = useState(anchorI);
  const live = useRef({ origin, colW, columns, HOUR, p });
  live.current = { origin, colW, columns, HOUR, p };
  // a jump far off the strip starts it again round the day
  useLayoutEffect(() => {
    if (anchorI >= columns * 2 && anchorI <= TOTAL - columns * 3) return;
    const o = addDays(startOfDay(anchor), -SPAN);
    setOrigin(o);
    setFirst(dayIndex(o, anchor));
    setCentre(dayIndex(o, anchor));
  }, [anchorI, anchor, columns]);
  const { lo, hi } = stripWindow(centre, columns, TOTAL);
  const days = useMemo(() => range(lo, hi).map((i) => addDays(origin, i)), [lo, hi, origin]);
  const statuses = useMemo(() => days.map((d) => fastStripStatus(d, columns)), [days, columns]);
  useEffect(() => p.onWindow(days[0], addDays(days[days.length - 1], 1)), [days]);

  const today = startOfDay(now);
  const todayI = dayIndex(origin, today);
  const showsToday = todayI >= first && todayI < first + columns;

  const hScroll = useAnimatedRef<Animated.ScrollView>();
  const scrollX = useSharedValue(anchorI * colW);
  const centreI = useSharedValue(anchorI);
  const settledI = useRef<number | null>(null);
  // comes to rest: counted, so the all-day row takes the height of the days it rests on even when that's the same day
  const [rests, setRests] = useState(0);
  // a finger has the strip, or it's still gliding from one
  const moving = useRef(false);
  const grab = () => (moving.current = true);
  const settle = (i: number) => {
    moving.current = false;
    settledI.current = i;
    setFirst(i);
    setRests((n) => n + 1);
    live.current.p.onFirst(addDays(live.current.origin, i));
  };
  // no dependency list: on iOS Reanimated ignores one (and warns), and builds the handler again whenever what it
  // closes over (colW, columns) changes
  const onScroll = useAnimatedScrollHandler({
    onBeginDrag: () => scheduleOnRN(grab),
    onScroll: (e) => {
      scrollX.value = e.contentOffset.x;
      if (colW <= 0) return;
      // nothing of React's per frame, nor per day crossed: the days drawn move on only a screenful from where they were
      const i = Math.round(e.contentOffset.x / colW);
      if (stripMoves(i, centreI.value, columns)) {
        centreI.value = i;
        scheduleOnRN(setCentre, i);
      }
    },
    onMomentumEnd: (e) => {
      if (colW > 0) scheduleOnRN(settle, Math.round(e.contentOffset.x / colW));
    },
    onEndDrag: (e) => {
      // let go without a glide to follow (no flick, or one iOS sends back to the day it's on): no glide's end settles it
      const i = letGoAt(e.contentOffset.x, e.targetContentOffset, e.velocity?.x ?? 0, colW, columns === 1);
      if (i !== null) scheduleOnRN(settle, i);
    },
  });
  // a pinch took the strip from a finger mid-swipe, and iOS sends no end for that drag: it goes on to the nearest day
  // and settles there, or the all-day row would keep the height it had when the finger first took it
  const letGo = () => {
    const w = live.current.colW;
    if (!moving.current || w <= 0) return;
    const at = dayAt(scrollX.value, w);
    if (at !== null) settle(at);
    else hScroll.current?.scrollTo({ x: Math.round(scrollX.value / w) * w, animated: true });
  };
  // the days drawn, centred on a day the strip has gone to by other means than a swipe
  const centreOn = (i: number) => {
    centreI.value = i;
    setCentre(i);
  };
  // a new first day from outside (Today, the week strip, an arrow, an event added), or a new width (a fold, a pinch):
  // the strip goes there, sliding if it's near, at once if it's far or the days changed width
  const laidFor = useRef(0);
  useLayoutEffect(() => {
    if (!colW) return;
    const i = dayIndex(origin, anchor);
    const relaid = laidFor.current !== colW;
    laidFor.current = colW;
    if (!relaid && settledI.current === i) return;
    const target = i * colW;
    const far = Math.abs(scrollX.value - target) > colW * 14;
    hScroll.current?.scrollTo({ x: target, animated: !relaid && !far });
    if (relaid || far) scrollX.value = target;
    settledI.current = i;
    centreOn(i);
    setFirst(i);
    // whatever a finger was doing with the strip is over: a new width is a new strip, whose old one sends no end, and
    // a jump takes it to where it rests; the all-day row takes that day's height
    moving.current = false;
    setRests((n) => n + 1);
  }, [anchor, colW, origin]);
  // where a new strip (one per day width) opens: set once as it mounts, never again, or a render that came in late
  // would put the strip back where it was while a finger has it somewhere else
  const startX = useMemo(() => ({ x: anchorI * colW, y: 0 }), [colW]);

  // ---------- the hours ----------
  const scroll = useAnimatedRef<Animated.ScrollView>();
  // opens on now when today's on screen, else on the morning; from then on it keeps the hour you scrolled to
  const [startY] = useState(() => kept.current ?? (showsToday ? scrollYFor(now, HOUR) : 7.5 * HOUR));
  // where the hours are scrolled to, from the start: the opening offset sends no scroll event, so a pinch before any
  // scroll would otherwise anchor on midnight
  const y = useRef(startY);
  // the same, on the UI thread: a long event's title keeps to the top of the view as the hours scroll under it
  const scrollY = useSharedValue(startY);
  // the first whole hour on screen, once the hours come to rest: where VoiceOver's double-tap on an empty day starts
  const [restH, setRestH] = useState(() => focusHour(startY, HOUR));
  // where the hours are, on this thread
  const track = (v: number) => {
    kept.current = v;
    y.current = v;
  };
  // the hours moved from here: the UI thread's copy too
  const keep = (v: number) => {
    track(v);
    scrollY.value = v;
  };
  const rest = () => setRestH(focusHour(y.current, live.current.HOUR));
  const onHoursScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
      // this thread's copy only: written back from here, a few frames late, it would pull the hours' gutter and the
      // titles that follow them back to where the hours were
      scheduleOnRN(track, e.contentOffset.y);
    },
    onMomentumEnd: () => scheduleOnRN(rest),
    onEndDrag: (e) => {
      if (Math.abs(e.velocity?.y ?? 0) < 0.01) scheduleOnRN(rest);
    },
  });
  const contentHeight = 24 * HOUR + 24 + bottomInset;
  // where the hours open in a new strip (one per day width): where they were
  const hoursAt = useMemo(() => ({ x: 0, y: y.current }), [colW]);
  const viewHeight = useRef(0);
  const reveal = useCal((s) => s.reveal);
  const revealed = useRef(reveal?.n);
  useEffect(() => {
    if (!reveal || reveal.n === revealed.current) return;
    revealed.current = reveal.n;
    // no further than the last hour at the bottom: iOS would leave a gap under it until the next drag
    const to = Math.min(scrollYFor(reveal.at, HOUR), hoursScrollMax(HOUR, bottomInset, viewHeight.current));
    scroll.current?.scrollTo({ y: to, animated: true });
    // the scroll's own events bring the UI thread's copy along with it: set at once, the gutter would jump ahead
    track(to);
    setRestH(focusHour(to, HOUR));
  }, [reveal]);

  // ---------- what's on the days ----------
  // an all-day event being dragged to other days (below), or a new one pressed out: e is the event lifted, or none
  const [dayDrag, setDayDrag] = useState<{ e: CalEvent | null; col0: number; days: number } | null>(null);
  const maxCols = Math.max(2, Math.floor(colW / MIN_COLUMN));
  const buckets = useMemo(() => bucketWindowEvents(events, days[0], addDays(days[days.length - 1], 1)), [events, days]);
  // each day laid out once for the events it has: days drawn again round a new centre keep theirs, and their columns
  // (memo) aren't drawn again
  const laidOut = useMemo(() => new Map<number, DayLayout>(), [events, maxCols, HOUR]);
  const placed = useMemo(
    () =>
      days.map((d) => {
        let l = laidOut.get(d);
        if (!l) {
          const x = layoutDay(d, buckets.byDay.get(d) ?? [], { hour: HOUR, minHeight: 26, maxCols });
          // each chip's tap slop, the events then the "+N"s, short of the chips over and under it
          l = { ...x, slop: tapSlops([...x.placed, ...x.more]) };
          laidOut.set(d, l);
        }
        return l;
      }),
    [days, buckets, laidOut],
  );
  const allDay = useMemo(() => layoutAllDay(days, buckets.allDay, multi ? 3 : 4), [days, buckets, multi]);
  // as tall as the days on screen need when the strip comes to rest: a bar on a day drawn off to the side leaves no
  // empty row. It holds still while the strip scrolls, as Calendar's does, and eases to its new height once it rests:
  // shrunk mid-swipe, as the last all-day bar went by, it pulled the hours up under the finger
  const allDayRows = Math.max(rowsShown(allDay, first - lo, first - lo + columns), dayDrag && !dayDrag.e ? 1 : 0);
  const allDayH = allDayRows ? allDayRows * ALL_DAY_ROW + 6 : 0;
  const top = (multi ? HEAD : 0) + allDayH;
  const allDayHeight = useSharedValue(allDayH);
  useEffect(() => {
    // what the days bring in mid-swipe (a bar of theirs takes another row) waits for the strip to rest
    if (moving.current) return;
    allDayHeight.value = withTiming(allDayH, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [allDayH, rests]);

  // ---------- pinching ----------
  const [pinching, setPinching] = useState(false);
  // x: the strip (in days) and the grid's edge (in points) under the fingers when the pinch began
  const pinch = useRef({ axis: null as "x" | "y" | null, columns, hour: HOUR, y: 0, focal: 0, shown: columns, at: HOUR, day: 0, x: 0, origin: 0 });
  const pendingY = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pendingY.current === null) return;
    scroll.current?.scrollTo({ y: pendingY.current, animated: false });
    keep(pendingY.current);
    setRestH(focusHour(pendingY.current, HOUR));
    pendingY.current = null;
  }, [HOUR]);
  const pinchGesture = usePinchGesture({
    runOnJS: true,
    onTouchesDown: (e) => {
      if (e.allTouches.length !== 2) return;
      // which way the fingers lie says what the pinch changes: side by side, the days; one above the other, the hours
      const [a, b] = e.allTouches;
      pinch.current.axis = Math.abs(a.x - b.x) >= Math.abs(a.y - b.y) ? "x" : "y";
    },
    onActivate: (e) => {
      const l = live.current;
      const x = Math.max(0, e.focalX - GUTTER);
      const day = l.colW ? (scrollX.value + x) / l.colW : 0;
      Object.assign(pinch.current, { columns: l.columns, hour: l.HOUR, y: y.current, focal: e.focalY - top, shown: l.columns, at: l.HOUR, day, x, origin: l.origin });
      setPinching(true);
    },
    onUpdate: (e) => {
      const s = pinch.current;
      if (s.axis === "x") {
        const n = pinchedColumns(s.columns, e.scale);
        if (n === s.shown) return;
        s.shown = n;
        haptic.select();
        // the day under the fingers stays under them, as the hour does up and down
        const l = live.current;
        l.p.onColumns(n, pinchedFirst(s.origin, s.day, s.x, l.colW * l.columns, n));
      } else if (s.axis === "y") {
        const h = pinchedHour(s.hour, e.scale);
        if (h === s.at) return;
        s.at = h;
        // the time under the fingers stays under them, and the last hour's foot no higher than the view's bottom
        pendingY.current = pinchedScrollY(s, h, hoursScrollMax(h, bottomInset, viewHeight.current));
        live.current.p.onHour(h);
      }
    },
    onFinalize: () => {
      pinch.current.axis = null;
      setPinching(false);
      letGo();
    },
  });

  // ---------- dragging ----------
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDragBoth = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };
  const placedRef = useRef({ placed, lo });
  placedRef.current = { placed, lo };
  // where the finger is on screen, and how that maps onto the days (which scroll under it near the edges)
  const rootRef = useRef<ViewInstance>(null);
  const finger = useRef({ absX: 0, absY: 0, offX: 0, offY: 0 });
  const frame = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const stepped = useRef(0);
  const follow = (d: Drag) => {
    const { colW: w, HOUR: h } = live.current;
    const f = finger.current;
    const x = f.absX + f.offX + scrollX.value;
    const yy = f.absY + f.offY + y.current;
    const days = d.kind === "move" ? Math.floor(x / w) - d.col0 : 0;
    const at = dragged(d.kind === "create" ? "end" : d.kind, d.from, days, ((yy - d.y0) / h) * 60);
    if (at.start === d.at.start && at.end === d.at.end) return;
    haptic.select();
    setDragBoth({ ...d, at });
  };
  // held near an edge, the grid scrolls on under the finger, as Calendar's does: up or down through the hours, the
  // faster the nearer the edge, and a day at a time sideways
  useEffect(() => {
    if (!drag) return;
    const t = setInterval(() => {
      const d = dragRef.current;
      const { colW: w, HOUR: h, columns: n, p: props } = live.current;
      if (!d || !w) return;
      const f = finger.current, fr = frame.current;
      const vTop = fr.y + top, vBottom = fr.y + fr.h - (props.bottomInset ?? 0);
      const v = edgeSpeed(f.absY, vTop, vBottom);
      let moved = false;
      if (v) {
        const max = hoursScrollMax(h, props.bottomInset ?? 0, viewHeight.current);
        const to = Math.min(max, Math.max(0, y.current + v));
        if (to !== y.current) {
          scroll.current?.scrollTo({ y: to, animated: false });
          keep(to);
          moved = true;
        }
      }
      const side = d.kind === "move" ? edgeSpeed(f.absX, fr.x + GUTTER, fr.x + fr.w, 28) : 0;
      const now = Date.now();
      if (side && now - stepped.current > 550) {
        stepped.current = now;
        const i = Math.round(scrollX.value / w) + Math.sign(side);
        hScroll.current?.scrollTo({ x: i * w, animated: false });
        scrollX.value = i * w;
        if (stripMoves(i, centreI.value, n)) centreOn(i);
        settle(i);
        moved = true;
      } else if (!side) stepped.current = n > 1 ? now - 250 : now;
      if (moved) follow(d);
    }, 16);
    return () => clearInterval(t);
  }, [!!drag]);
  const dragGesture = usePanGesture({
    runOnJS: true,
    activateAfterLongPress: 300,
    maxPointers: 1,
    onActivate: (e) => {
      const { colW: w, origin: o, HOUR: h, p: props } = live.current;
      if (!w) return;
      finger.current = { absX: e.absoluteX, absY: e.absoluteY, offX: e.x - e.absoluteX - scrollX.value, offY: e.y - e.absoluteY - y.current };
      rootRef.current?.measureInWindow((x, yy, fw, fh) => (frame.current = { x, y: yy, w: fw, h: fh }));
      stepped.current = Date.now();
      const col = Math.floor(e.x / w);
      const day = addDays(o, col);
      const inDay = placedRef.current.placed[col - placedRef.current.lo];
      const hit = inDay ? chipAt(inDay.placed, e.x - col * w - 2, e.y, w - 4) : null;
      if (hit) {
        if (!props.canDrag(hit.p.e)) {
          haptic.warning();
          return;
        }
        const span = { start: hit.p.e.start, end: hit.p.e.end };
        setDragBoth({ kind: hit.kind, e: hit.p.e, from: span, at: span, x0: e.x, y0: e.y, col0: col });
      } else {
        // over a "+N", or an empty slot: a new event there, an hour long until dragged
        if (inDay?.more.some((m) => e.y >= m.top && e.y <= m.top + m.height && e.x - col * w >= 2 + m.x * (w - 4))) return;
        const start = slotAt(day, e.y, h);
        const span = { start, end: start + 3600_000 };
        setDragBoth({ kind: "create", e: null, from: span, at: span, x0: e.x, y0: e.y, col0: col });
      }
      haptic.lifted();
    },
    onUpdate: (e) => {
      Object.assign(finger.current, { absX: e.absoluteX, absY: e.absoluteY });
      const d = dragRef.current;
      if (d) follow(d);
    },
    onDeactivate: (e) => {
      const d = dragRef.current;
      setDragBoth(null);
      if (!d || e.canceled) return;
      const props = live.current.p;
      if (d.kind === "create") props.onCreate(d.at.start, d.at.end);
      else if (d.e && (d.at.start !== d.from.start || d.at.end !== d.from.end)) props.onMove(d.e, d.at.start, d.at.end);
    },
    onFinalize: () => {
      if (dragRef.current) setDragBoth(null);
    },
  });

  // ---------- dragging an all-day event to other days, or a new one out over them ----------
  const dayDragRef = useRef<typeof dayDrag>(null);
  const setDayDragBoth = (d: typeof dayDrag) => {
    dayDragRef.current = d;
    setDayDrag(d);
  };
  const allDayRef = useRef({ allDay, lo });
  allDayRef.current = { allDay, lo };
  const dayDragGesture = usePanGesture({
    runOnJS: true,
    activateAfterLongPress: 300,
    maxPointers: 1,
    onActivate: (e) => {
      const { colW: w, p: props, columns: n } = live.current;
      if (!w) return;
      // the row is on the strip with the days: where the press is is a day
      const col = Math.floor(e.x / w);
      const { allDay: l, lo: from } = allDayRef.current;
      const inRow = e.y - (n > 1 ? HEAD : 0);
      const hit = inRow >= 0 ? allDayAt(l.bars, col - from, Math.floor((inRow - 3) / ALL_DAY_ROW)) : null;
      if (!hit) {
        // over a "+N": that's a list, not a free day
        if (inRow >= 0 && l.more.some((m) => m.index === col - from && Math.floor((inRow - 3) / ALL_DAY_ROW) === l.rows - 1)) return;
        setDayDragBoth({ e: null, col0: col, days: 0 });
        haptic.lifted();
        return;
      }
      if (!props.canDrag(hit.e)) {
        haptic.warning();
        return;
      }
      setDayDragBoth({ e: hit.e, col0: col, days: 0 });
      haptic.lifted();
    },
    onUpdate: (e) => {
      const d = dayDragRef.current;
      const w = live.current.colW;
      if (!d || !w) return;
      const days = Math.floor(e.x / w) - d.col0;
      if (days === d.days) return;
      haptic.select();
      setDayDragBoth({ ...d, days });
    },
    onDeactivate: (e) => {
      const d = dayDragRef.current;
      setDayDragBoth(null);
      if (!d || e.canceled) return;
      if (!d.e) {
        const { start, end } = allDaySpan(addDays(live.current.origin, d.col0), d.days);
        live.current.p.onCreateAllDay(start, end);
      } else if (d.days) live.current.p.onMoveDays(d.e, d.days);
    },
    onFinalize: () => {
      if (dayDragRef.current) setDayDragBoth(null);
    },
  });
  const lifted = dayDrag?.e ? allDay.bars.find((x) => eventKey(x.e) === eventKey(dayDrag.e!)) : undefined;
  // a new all-day event being pressed out: its days, as indexes on the strip
  const newDays = dayDrag && !dayDrag.e ? { a: Math.min(dayDrag.col0, dayDrag.col0 + dayDrag.days), b: Math.max(dayDrag.col0, dayDrag.col0 + dayDrag.days) + 1 } : null;

  const still = pinching || !!drag || !!dayDrag;
  // too narrow for "Thu 3" on one line (a week folded): the letter over the date, as Calendar's week has it
  const stacked = colW < 64;

  // where a drag would put it: its day's column, its new times
  const ghost = drag && colW ? (() => {
    const day = startOfDay(drag.at.start);
    const i = dayIndex(origin, day);
    const startH = clockHours(drag.at.start, day);
    const endH = drag.at.end >= addDays(day, 1) ? 24 : clockHours(drag.at.end, day);
    return { i, top: startH * HOUR, height: Math.max(22, (endH - startH) * HOUR) };
  })() : null;

  // what a column does with a tap or a drag: the same functions from render to render, so a column drawn already isn't
  // drawn again for them
  const act = useMemo<ColumnActs>(
    () => ({
      onEvent: (e) => live.current.p.onEvent(e),
      onMore: (all) => live.current.p.onMore(all),
      onEmpty: (at) => live.current.p.onEmpty(at),
      canDrag: (e) => live.current.p.canDrag(e),
      onMove: (e, start, end) => live.current.p.onMove(e, start, end),
    }),
    [],
  );
  const liftedKey = drag?.e ? eventKey(drag.e) : null;

  // the all-day row's height, as it eases to a new one once the strip rests; the hours' gutter starts under it
  const headH = multi ? HEAD : 0;
  const allDayStyle = useAnimatedStyle(() => ({ height: allDayHeight.value, borderBottomWidth: allDayHeight.value > 0.5 ? HAIRLINE : 0 }));
  const gutterTop = useAnimatedStyle(() => ({ top: headH + allDayHeight.value }));
  // the hour labels go up and down with the hours: the one thing that follows a scroll from outside it, on the UI thread
  const gutterFollow = useAnimatedStyle(() => ({ transform: [{ translateY: -scrollY.value }] }));
  // the strip runs on under the hours' gutter, so a drag there scrolls the hours as on the days: this keeps the gutter's
  // column of the strip, wherever it has scrolled to, from passing a tap or a long press to a day hidden under it
  const gutterShield = useAnimatedStyle(() => ({ transform: [{ translateX: scrollX.value - GUTTER }] }));

  return (
    <GestureDetector gesture={pinchGesture}>
      <View
        ref={rootRef}
        style={styles.root}
        onLayout={(ev) => {
          const { width: w, height: h } = ev.nativeEvent.layout;
          setSize((was) => (was.width === w && was.height === h ? was : { width: w, height: h }));
        }}
        collapsable={false}
      >
        {colW && height ? (
          // the days' names, the all-day row and the days, all on the one strip: a swipe moves them in step
          <Animated.ScrollView
            ref={hScroll}
            // a new day width (a fold, a pinch) is a new strip, opening on the day kept: moved in place, the scroll
            // events of the old width set the days drawn far from the ones shown, and the grid went blank
            key={colW}
            horizontal
            style={styles.strip}
            contentOffset={startX}
            // the days start a gutter's width in: a day's offset on the strip is still its index times the day width
            contentContainerStyle={{ width: GUTTER + TOTAL * colW, height, flexDirection: "column", paddingLeft: GUTTER }}
            snapToInterval={colW}
            decelerationRate="fast"
            // one day on screen: a swipe is a day, as paging is
            disableIntervalMomentum={columns === 1}
            scrollEnabled={!still}
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={onScroll}
          >
            {/* what VoiceOver says the strip shows as it scrolls, not UIKit's "page 245 of 487": in the sideways strip's
                own content, outside the hours' scroll view, so it answers for the strip. One status for each day the
                strip can rest on among those drawn; the native view picks by where the strip is when VoiceOver asks */}
            <ScrollStatus statuses={statuses} from={lo} step={colW} style={styles.status} pointerEvents="none" />
            {/* a long press on the days' names or the all-day row: a new all-day event, or the bar under it lifted */}
            <GestureDetector gesture={dayDragGesture}>
              <View collapsable={false}>
                {multi ? (
                  // as wide as the days: with no width, iOS left the day names out of what VoiceOver reads
                  <View style={[styles.headRow, { width: TOTAL * colW }]}>
                    {days.map((d, k) => {
                      const isToday = d === today;
                      // VoiceOver reads the days on screen, not those drawn off to either side
                      const off = !onScreen(lo + k, first, columns);
                      return (
                        <View
                          key={d}
                          style={[styles.head, { left: (lo + k) * colW, width: colW }, stacked && styles.headStacked]}
                          accessible={!off}
                          accessibilityElementsHidden={off}
                          importantForAccessibility={off ? "no-hide-descendants" : "yes"}
                          accessibilityRole="header"
                          accessibilityLabel={fastDayLabel(d, "long")}
                        >
                          <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.headDay, stacked && styles.headDayStacked]} numberOfLines={1}>{fastDayLabel(d, stacked ? "narrow" : "weekdayShort")}</Text>
                          <View style={[styles.headNum, stacked && styles.headNumStacked, isToday && { backgroundColor: C.red }]}>
                            <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.headNumText, stacked && styles.headNumTextStacked, isToday && { color: "white" }, d < today && { color: C.secondary }]}>{new Date(d).getDate()}</Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
                <Animated.View style={[styles.allDay, { width: TOTAL * colW }, allDayStyle]} collapsable={false}>
                  {allDay.bars.map(({ e, a, b, row }) => (
                    <AllDayBar
                      key={eventKey(e)}
                      off={lo + b <= first || lo + a >= first + columns}
                      e={e}
                      cals={cals}
                      past={daySpan(e)[1] <= today}
                      onPress={() => onEvent(e)}
                      left={(lo + a) * colW}
                      width={(b - a) * colW}
                      top={row * ALL_DAY_ROW}
                      colW={colW}
                      scrollX={scrollX}
                      faded={!!dayDrag?.e && eventKey(dayDrag.e) === eventKey(e)}
                      canDrag={p.canDrag}
                      onMoveDays={p.onMoveDays}
                      fontScale={fontScale}
                    />
                  ))}
                  {allDay.more.map((m) => (
                    <Pressable
                      key={m.day}
                      accessibilityElementsHidden={!onScreen(lo + m.index, first, columns)}
                      onPress={() => onMore(m.events)}
                      accessibilityRole="button"
                      accessibilityLabel={`${m.count} more all-day on ${fastDayLabel(m.day, "weekdayLong")}`}
                      style={({ pressed }) => [styles.more, { top: 3 + (allDay.rows - 1) * ALL_DAY_ROW, height: ALL_DAY_ROW - 3, left: (lo + m.index) * colW + 2, width: colW - 4 }, pressed && { opacity: 0.5 }]}
                    >
                      <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={styles.moreText} numberOfLines={1}>
                        +{m.count}{colW > 70 ? " more" : ""}
                      </Text>
                    </Pressable>
                  ))}
                  {dayDrag && lifted ? (
                    // lifted: over the days it would move to, with a shadow under it
                    <View pointerEvents="none" style={[styles.ghost, { position: "absolute", left: 0, top: 0, width: TOTAL * colW, height: allDayH }]}>
                      <AllDayBar e={lifted.e} cals={cals} past={false} onPress={() => {}} left={(lo + lifted.a + dayDrag.days) * colW} width={(lifted.b - lifted.a) * colW} top={lifted.row * ALL_DAY_ROW} colW={colW} scrollX={scrollX} fontScale={fontScale} />
                    </View>
                  ) : null}
                  {newDays ? (
                    // a new all-day event, over the days pressed out so far
                    <View pointerEvents="none" style={[styles.ghost, styles.newGhost, styles.newAllDay, { left: newDays.a * colW + 2, width: (newDays.b - newDays.a) * colW - 4, top: 3, height: ALL_DAY_ROW - 3 }]}>
                      <Text style={styles.newGhostTitle} numberOfLines={1}>New Event</Text>
                    </View>
                  ) : null}
                </Animated.View>
              </View>
            </GestureDetector>
            <Animated.ScrollView
              ref={scroll}
              style={{ flex: 1, width: TOTAL * colW }}
              scrollEnabled={!still}
              contentOffset={hoursAt}
              onLayout={(ev) => {
                viewHeight.current = ev.nativeEvent.layout.height;
                // late in the evening, now sits under the last hour's bottom: rest at the bottom instead
                const max = hoursScrollMax(HOUR, bottomInset, viewHeight.current);
                if ((kept.current ?? startY) > max) {
                  scroll.current?.scrollTo({ y: max, animated: false });
                  keep(max);
                }
              }}
              contentContainerStyle={{ height: contentHeight }}
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={16}
              onScroll={onHoursScroll}
            >
              <GestureDetector gesture={dragGesture}>
                <View style={{ width: TOTAL * colW, height: 24 * HOUR }} collapsable={false}>
                  <View pointerEvents="none" style={[styles.rules, { left: lo * colW, width: (hi - lo) * colW }]}>
                    {range(1, 24).map((h) => (
                      <View key={h} style={[styles.rule, { top: h * HOUR }]} />
                    ))}
                  </View>
                  {days.map((d, k) => (
                    <DayColumn
                      key={d}
                      d={d}
                      i={lo + k}
                      colW={colW}
                      HOUR={HOUR}
                      layout={placed[k]}
                      cals={cals}
                      now={now}
                      isToday={d === today}
                      // VoiceOver reads the days on screen, not those drawn off to either side
                      off={!onScreen(lo + k, first, columns)}
                      restH={restH}
                      liftedKey={liftedKey}
                      scrollY={scrollY}
                      act={act}
                      fontScale={fontScale}
                    />
                  ))}
                  {drag && ghost ? (
                    <View pointerEvents="none" style={[styles.ghost, { left: ghost.i * colW + 2, width: colW - 4, top: ghost.top + 1, height: ghost.height - 2 }]}>
                      {drag.e ? (
                        <EventChip e={drag.e} cal={calendarOf(cals, drag.e)} past={false} lines={Math.max(1, Math.floor((ghost.height - 6) / 14.5))} onPress={() => {}} fontScale={fontScale} style={StyleSheet.absoluteFill} />
                      ) : (
                        <View style={[StyleSheet.absoluteFill, styles.newGhost]}>
                          <Text style={styles.newGhostTitle} numberOfLines={1}>New Event</Text>
                        </View>
                      )}
                      <View style={styles.ghostTime}>
                        <Text style={styles.ghostTimeText} numberOfLines={1}>
                          {fastTime(drag.at.start)} – {fastTime(drag.at.end)}
                        </Text>
                      </View>
                    </View>
                  ) : null}
                </View>
              </GestureDetector>
              <Animated.View style={[styles.gutterShield, { height: contentHeight }, gutterShield]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            </Animated.ScrollView>
          </Animated.ScrollView>
        ) : null}
        {/* the hours are the grid's ruler: VoiceOver reads each event's own times instead, as Calendar's does */}
        <Animated.View pointerEvents="none" style={[styles.gutterClip, gutterTop]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Animated.View style={[styles.gutter, { height: 24 * HOUR }, gutterFollow]}>
            {range(1, 24).map((h) => (
              <Text key={h} maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.hourLabel, { top: h * HOUR - 7 }, showsToday && Math.abs(clockHours(now, today) - h) < 0.3 && { opacity: 0 }]}>
                {fastHourLabels()[h]}
              </Text>
            ))}
            {showsToday ? (
              <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.nowText, { top: clockHours(now, today) * HOUR - 7 }]}>
                {fastTime(now)}
              </Text>
            ) : null}
          </Animated.View>
        </Animated.View>
        {/* the corner and the all-day label cover the strip's days under them, and take a press there as main did: nowhere */}
        {multi ? <View style={styles.corner} /> : null}
        <Animated.View style={[styles.allDayGutter, { top: headH }, allDayStyle]}>
          <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={styles.allDayLabel} numberOfLines={1} adjustsFontSizeToFit accessibilityElementsHidden>
            all-day
          </Text>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

type ColumnActs = {
  onEvent: (e: CalEvent) => void;
  onMore: (all: CalEvent[]) => void;
  onEmpty: (at: number) => void;
  canDrag: (e: CalEvent) => boolean;
  onMove: (e: CalEvent, start: number, end: number) => void;
};

/**
 * One day's column on the strip: its events, its "+N"s and the now line. Drawn again only when something of its own
 * changes, not when the strip draws days again round a new centre.
 */
const DayColumn = memo(function DayColumn({ d, i, colW, HOUR, layout, cals, now, isToday, off, restH, liftedKey, scrollY, act, fontScale }: {
  d: number; i: number; colW: number; HOUR: number; layout: DayLayout; cals: Map<string, Calendar>; now: number; isToday: boolean; off: boolean;
  /** The first whole hour on screen, once the hours rest. */
  restH: number;
  /** The event lifted to be dragged, if it's one of this day's. */
  liftedKey: string | null;
  scrollY: SharedValue<number>;
  act: ColumnActs;
  fontScale: number;
}) {
  return (
    <View
      style={[styles.column, { left: i * colW, width: colW, height: 24 * HOUR }, i > 0 && styles.columnSep]}
      accessibilityElementsHidden={off}
      importantForAccessibility={off ? "no-hide-descendants" : "auto"}
    >
      {/* an empty half hour: quick add from there; VoiceOver's double-tap, which taps the middle of the day (noon), starts
          at the first hour on screen instead, and says so */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={(ev) => act.onEmpty(atClock(d, Math.min(47, Math.floor(ev.nativeEvent.locationY / (HOUR / 2))) * 30))}
        accessibilityRole="button"
        accessibilityLabel={`New event on ${fastDayLabel(d, "long")}, ${fastTime(atClock(d, restH * 60))}`}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={(ev) => ev.nativeEvent.actionName === "activate" && act.onEmpty(atClock(d, restH * 60))}
      />
      {layout.placed.map((pl, k) => (
        <Chip key={eventKey(pl.e)} pl={pl} slop={layout.slop[k]} colW={colW} cals={cals} now={now} onEvent={act.onEvent} lifted={liftedKey === eventKey(pl.e)} canDrag={act.canDrag} onMove={act.onMove} scrollY={scrollY} fontScale={fontScale} />
      ))}
      {layout.more.map((m, k) => (
        <MoreTimed key={`more-${m.top}`} m={m} slop={layout.slop[layout.placed.length + k]} colW={colW} cals={cals} onMore={act.onMore} scrollY={scrollY} />
      ))}
      {isToday ? (
        <View pointerEvents="none" style={[styles.now, { top: clockHours(now, d) * HOUR }]}>
          <View style={styles.nowDot} />
        </View>
      ) : null}
    </View>
  );
});

/**
 * A bar in the all-day row. Its title keeps to the days on screen: one that began on a day off to the left slides along
 * as the days scroll, as Calendar's does, rather than jumping from day to day.
 */
function AllDayBar({ e, cals, past, onPress, left, width, top, colW, scrollX, faded, off, canDrag, onMoveDays, fontScale }: {
  e: CalEvent; cals: Map<string, Calendar>; past: boolean; onPress: () => void; left: number; width: number; top: number; colW: number; scrollX: SharedValue<number>; faded?: boolean;
  /** On days drawn off to either side only: VoiceOver leaves it out. */
  off?: boolean;
  /** For VoiceOver's actions rotor: a bar that can be dragged moves a day at a time from it. */
  canDrag?: (e: CalEvent) => boolean; onMoveDays?: (e: CalEvent, days: number) => void; fontScale: number;
}) {
  // the chip's room for text: its width less its padding and the gap either side
  const room = width - 4 - 13;
  const titleStyle = useAnimatedStyle(() => {
    const by = titleShift(scrollX.value, left, width, colW);
    return { transform: [{ translateX: by }], width: Math.max(0, room - by) };
  });
  return (
    <EventChip
      e={e}
      cal={calendarOf(cals, e)}
      past={past}
      lines={1}
      onPress={onPress}
      titleStyle={titleStyle}
      actions={onMoveDays && canDrag?.(e) ? cachedEventSteps(e, true) : undefined}
      onAction={(name) => {
        const days = stepDays(name);
        if (days) onMoveDays?.(e, days);
      }}
      hidden={off}
      fontScale={fontScale}
      style={{ top: 3 + top, height: ALL_DAY_ROW - 3, left: left + 2, width: width - 4, paddingVertical: 2, paddingLeft: 8, ...(faded && { opacity: 0.3 }) }}
    />
  );
}

/** A chip's tap slop above and below it (lib/calendar.ts tapSlops). */
type Slop = { top: number; bottom: number };
/** A day's timed events laid out (lib/calendar.ts layoutDay), with each one's tap slop. */
type DayLayout = ReturnType<typeof layoutDay> & { slop: Slop[] };

/** Events too many for their time, as one block: the count and as many titles as it has room for, kept on screen as a long chip's are. */
function MoreTimed({ m, slop, colW, cals, onMore, scrollY }: {
  m: More; slop: Slop; colW: number; cals: Map<string, Calendar>; onMore: (all: CalEvent[]) => void; scrollY: SharedValue<number>;
}) {
  const w = colW - 4;
  const top = m.top + 1;
  const height = m.height - 2;
  const width = m.w * w - 1;
  // a sliver of a week's column has room for the count alone, centred, rather than "+.." over dots cut in half
  const slim = !fitsLine("● Lunch", width - 12, 12);
  // as many of the titles as the time they take has room for, under the count
  const fit = slim ? 0 : Math.max(0, Math.floor((m.height - 6 - 15) / 14.5));
  const content = useSharedValue(height);
  const sticky = useAnimatedStyle(() => ({ transform: [{ translateY: stickyShift(scrollY.value, top, height, content.value) }] }));
  return (
    <Pressable
      onPress={() => onMore(m.all)}
      accessibilityRole="button"
      accessibilityLabel={`${m.events.length} more: ${m.events.map(title).join(", ")}`}
      hitSlop={slop}
      style={({ pressed }) => [styles.moreTimed, { top, height, left: 2 + m.x * w + 1, width }, slim && styles.moreSlim, pressed && { opacity: 0.4 }]}
    >
      <Animated.View style={sticky} onLayout={(ev) => (content.value = ev.nativeEvent.layout.height + 6)}>
        <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.moreTimedText, slim && { textAlign: "center" }]} numberOfLines={1}>
          +{m.events.length}{colW > 70 ? " more" : ""}
        </Text>
        {m.events.slice(0, fit).map((e) => (
          <View key={eventKey(e)} style={styles.moreLine}>
            <View style={[styles.moreDot, { backgroundColor: colorOf(e, calendarOf(cals, e)) }]} />
            <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={styles.moreTitle} numberOfLines={1}>
              {title(e)}
            </Text>
          </View>
        ))}
      </Animated.View>
    </Pressable>
  );
}

function Chip({ pl, slop, colW, cals, now, onEvent, lifted, canDrag, onMove, scrollY, fontScale }: {
  pl: Placed; slop: Slop; colW: number; cals: Map<string, Calendar>; now: number; onEvent: (e: CalEvent) => void; lifted: boolean;
  canDrag: (e: CalEvent) => boolean; onMove: (e: CalEvent, start: number, end: number) => void;
  /** How far the hours are scrolled: a long event's text stays at the top of the view while its start is scrolled above it. */
  scrollY: SharedValue<number>;
  fontScale: number;
}) {
  const w = colW - 4;
  const width = pl.w * w - (pl.col ? 1 : 0) - (pl.col + pl.span < pl.cols ? 1 : 0);
  const height = pl.height - 2;
  // the text's own height, padding included, once it's laid out
  const content = useSharedValue(height);
  const top = pl.top + 1;
  const sticky = useAnimatedStyle(() => ({ transform: [{ translateY: stickyShift(scrollY.value, top, height, content.value) }] }));
  // what a drag does, for VoiceOver: one that can be dragged can be stepped from the actions rotor
  const steps = cachedEventSteps(pl.e, canDrag(pl.e));
  return (
    <EventChip
      e={pl.e}
      cal={calendarOf(cals, pl.e)}
      past={pl.e.end <= now}
      lines={Math.max(1, Math.floor((pl.height - 6) / 14.5))}
      onPress={() => onEvent(pl.e)}
      width={width}
      // a short event answers a finger's height of taps, and looks no taller
      hitSlop={slop}
      titleStyle={sticky}
      onTextLayout={(ev) => (content.value = ev.nativeEvent.layout.height + 6)}
      actions={steps}
      onAction={(name) => {
        const to = stepped(pl.e, name);
        if (to) onMove(pl.e, to.start, to.end);
      }}
      fontScale={fontScale}
      style={{ top, height, left: 2 + pl.x * w + (pl.col ? 1 : 0), width, ...(lifted && { opacity: 0.3 }) }}
    />
  );
}

const styles = StyleSheet.create({
  // VoiceOver's word for where the strip is: nothing to see or touch
  status: { position: "absolute", width: 0, height: 0 },
  root: { flex: 1, backgroundColor: C.bg },
  // the whole grid, top to bottom: the days' names, the all-day row, the days. It runs on under the hours' gutter, which
  // covers it, so a drag that starts on the hour labels scrolls the hours
  strip: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
  headRow: { height: HEAD, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  head: { position: "absolute", top: 0, height: HEAD, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
  headDay: { fontSize: 13, color: C.secondary, fontWeight: "500", flexShrink: 1 },
  headStacked: { flexDirection: "column", gap: 0 },
  headDayStacked: { fontSize: 10.5, lineHeight: 12, fontWeight: "600" },
  headNumStacked: { minWidth: 25, height: 25, borderRadius: 12.5, paddingHorizontal: 2 },
  headNumTextStacked: { fontSize: 15 },
  headNum: { minWidth: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  headNumText: { fontSize: 16, fontWeight: "600", color: C.label, fontVariant: ["tabular-nums"] },
  allDay: { overflow: "hidden", borderBottomColor: C.separator },
  corner: { position: "absolute", left: 0, top: 0, width: GUTTER, height: HEAD, backgroundColor: C.bg },
  allDayGutter: { position: "absolute", left: 0, width: GUTTER, overflow: "hidden", borderBottomColor: C.separator, backgroundColor: C.bg },
  allDayLabel: { position: "absolute", left: 2, width: GUTTER - 8, top: 6, textAlign: "right", fontSize: 10.5, color: C.secondary },
  gutterClip: { position: "absolute", left: 0, width: GUTTER, bottom: 0, overflow: "hidden", backgroundColor: C.bg },
  gutterShield: { position: "absolute", left: 0, top: 0, width: GUTTER },
  gutter: { position: "absolute", left: 0, top: 0, width: GUTTER },
  hourLabel: { position: "absolute", left: 0, width: GUTTER - 6, textAlign: "right", fontSize: 10.5, lineHeight: 14, color: C.secondary, fontVariant: ["tabular-nums"] },
  rules: { position: "absolute", top: 0, bottom: 0 },
  rule: { position: "absolute", left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: C.separator },
  column: { position: "absolute", top: 0 },
  columnSep: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: C.separator },
  now: { position: "absolute", left: 0, right: 0, height: 1.5, backgroundColor: C.red, zIndex: 50 },
  nowDot: { position: "absolute", left: -4, top: -3.25, width: 8, height: 8, borderRadius: 4, backgroundColor: C.red },
  nowText: { position: "absolute", left: 0, width: GUTTER - 4, textAlign: "right", fontSize: 10.5, lineHeight: 14, fontWeight: "600", color: C.red, fontVariant: ["tabular-nums"] },
  more: { position: "absolute", borderRadius: 6, backgroundColor: C.fill, justifyContent: "center", paddingHorizontal: 6 },
  moreText: { fontSize: 12, fontWeight: "600", color: C.secondary },
  // the same shape as an event, in a quiet grey with the count in the tint: a chip like the others that opens a list
  moreTimed: { position: "absolute", overflow: "hidden", borderRadius: 6, backgroundColor: C.fill, paddingLeft: 7, paddingRight: 5, paddingVertical: 3, borderCurve: "continuous" },
  moreSlim: { paddingLeft: 0, paddingRight: 0 },
  moreTimedText: { fontSize: 12.5, lineHeight: 15, fontWeight: "600", color: C.tint },
  moreLine: { flexDirection: "row", alignItems: "center", gap: 4, height: 14.5 },
  moreDot: { width: 6, height: 6, borderRadius: 3 },
  moreTitle: { flex: 1, fontSize: 11, color: C.secondary },
  // lifted off the grid: a shadow under it, its new times on a tag
  ghost: { position: "absolute", zIndex: 100, borderRadius: 6, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  newGhost: { borderRadius: 6, backgroundColor: C.tint, paddingHorizontal: 7, paddingVertical: 3, borderCurve: "continuous" },
  newAllDay: { justifyContent: "center", paddingVertical: 2, paddingLeft: 8 },
  newGhostTitle: { fontSize: 12.5, lineHeight: 15, fontWeight: "600", color: "white" },
  ghostTime: { position: "absolute", left: 0, top: -20, backgroundColor: C.label, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
  ghostTimeText: { fontSize: 11, fontWeight: "600", color: C.bg, fontVariant: ["tabular-nums"] },
});
