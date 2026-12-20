import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View, type ViewInstance } from "react-native";
import { GestureDetector, usePanGesture, usePinchGesture } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import {
  addDays, allDayAt, atClock, calendarOf, edgeSpeed, chipAt, clockHours, colorOf, dayAt, dayIndex, dragged, eventKey, layoutAllDay, layoutDay,
  hoursScrollMax, letGoAt, allDaySpan, tapSlops, fitsLine, focusHour, onScreen, pinchedColumns, pinchedFirst, pinchedHour, pinchedScrollY, rowsShown, scrollYFor, slotAt, stripMoves, stripWindow, startOfDay, title, useCal, daySpan, type DragKind, type Placed, type More,
} from "@/lib/calendar";
import { stepDays, stepped } from "@/lib/a11y";
import { haptic } from "@/lib/haptics";
import type { CalEvent, Calendar } from "@/lib/types";
import { C } from "../theme";
import { bucketWindowEvents, clampRenderRange, sameEventList, stepRenderRange, type RenderRange } from "./buckets";
import { EventChip, GRID_TEXT_MAX } from "./EventChip";
import { cachedEventSteps, fastDayLabel, fastHourLabels, fastLongDay, fastStripStatus, fastTime } from "./format";
import { ScrollStatus } from "../../../modules/tern-scroll-status";

const GUTTER = 50;
const HEAD = 40;
const ALL_DAY_ROW = 24;
const HAIRLINE = StyleSheet.hairlineWidth;
/** A column narrower than this is too narrow to read a title in: a busier hour becomes a "+N". */
const MIN_COLUMN = 62;
/** Minimum chip height in points where a sticky title has meaningful vertical travel (>= 1h at default hour height). */
const MIN_STICKY_HEIGHT = 48;
/** Immutable constant transform objects so Reanimated's shallowEqual skips native updateProps when shift is 0. */
const ZERO_Y = { transform: [{ translateY: 0 }] };
const ZERO_X = { transform: [{ translateX: 0 }] };
/** The grid is one long strip of days, this many either side of where it started; past them it starts again round the day. */
const SPAN = 730;
const TOTAL = SPAN * 2 + 1;
const HOURS_1_23 = Array.from({ length: 23 }, (_, i) => i + 1);
const EMPTY_EVENTS: CalEvent[] = [];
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
export const DayGrid = memo(function DayGrid(p: Props) {
  const { columns, hour: HOUR, anchor, events, cals, now, onEvent, onMore, bottomInset = 0, kept } = p;
  const { fontScale } = useWindowDimensions();
  const dark = useColorScheme() === "dark";
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { width, height } = size;
  const colW = width ? (width - GUTTER) / columns : 0;
  const multi = columns > 1;

  // ---------- the strip of days ----------
  // Everything that moves sideways (the days' names, the all-day row and the days themselves) is on the one native
  // scroll view, so it all moves with the finger in the same frame. A copy of where it is scrolled to (scrollX) drives
  // only what slides within it: a multi-day all-day title kept on screen.
  const [origin, setOrigin] = useState(() => addDays(startOfDay(anchor), -SPAN));
  const anchorI = dayIndex(origin, anchor);
  // the first day on screen once the strip comes to rest: the all-day row's height, and which days VoiceOver reaches, go by it
  const [first, setFirst] = useState(anchorI);
  // the day the days drawn are centred on: it moves a screenful at a time while the strip scrolls (stripMoves)
  const [centre, setCentre] = useState(anchorI);
  // incremental off-screen buffer mounting: frame 1 paints visible days + 1 neighbor each side, then expands
  // outward a few columns per animation frame until [lo, hi) is full — avoiding single-frame mount stalls on open,
  // Agenda->Grid, and post-swipe buffer shifts while keeping already-mounted columns untouched.
  const [shownRange, setShownRange] = useState<RenderRange | null>(null);

  const live = useRef({ origin, colW, columns, HOUR, p });
  live.current = { origin, colW, columns, HOUR, p };
  // a jump far off the strip starts it again round the day
  useLayoutEffect(() => {
    if (anchorI >= columns * 2 && anchorI <= TOTAL - columns * 3) return;
    const o = addDays(startOfDay(anchor), -SPAN);
    setOrigin(o);
    setFirst(dayIndex(o, anchor));
    setCentre(dayIndex(o, anchor));
    setShownRange(null);
  }, [anchorI, anchor, columns]);

  const { lo, hi } = stripWindow(centre, columns, TOTAL);
  const days = useMemo(() => range(lo, hi).map((i) => addDays(origin, i)), [lo, hi, origin]);
  const statuses = useMemo(() => days.map((d) => fastStripStatus(d, columns)), [days, columns]);
  useEffect(() => p.onWindow(days[0], addDays(days[days.length - 1], 1)), [days, p.onWindow]);

  const activeRange = useMemo(() => clampRenderRange(shownRange, lo, hi, first, columns), [shownRange, lo, hi, first, columns]);
  const renderLo = activeRange.lo;
  const renderHi = activeRange.hi;
  const renderOffset = renderLo - lo;
  const renderCount = Math.max(0, renderHi - renderLo);
  const renderedDays = useMemo(
    () => (renderOffset === 0 && renderCount === days.length ? days : days.slice(renderOffset, renderOffset + renderCount)),
    [days, renderOffset, renderCount],
  );
  useEffect(() => {
    if (!colW || !height) return;
    if (renderLo === lo && renderHi === hi) {
      if (!shownRange || shownRange.lo !== lo || shownRange.hi !== hi) setShownRange(activeRange);
      return;
    }
    const id = requestAnimationFrame(() => setShownRange(stepRenderRange(activeRange, lo, hi, 1)));
    return () => cancelAnimationFrame(id);
  }, [colW, height, activeRange, renderLo, renderHi, lo, hi, shownRange]);

  const today = startOfDay(now);
  const todayI = dayIndex(origin, today);
  const showsToday = todayI >= first && todayI < first + columns;

  const hScroll = useAnimatedRef<Animated.ScrollView>();
  const scrollX = useSharedValue(anchorI * colW);
  const centreI = useSharedValue(anchorI);
  // suppresses stale scroll events emitted across a colW resize or far jump until scrollTo lands near target
  const ignoreScrollUntilX = useSharedValue(-1);
  const pendingScrollX = useRef<{ x: number; expectedW: number } | null>(null);
  const settledI = useRef<number | null>(null);
  // comes to rest: counted, so the all-day row takes the height of the days it rests on even when that's the same day
  const [rests, setRests] = useState(0);
  // a finger has the strip, or it's still gliding from one
  const moving = useRef(false);
  const grab = useCallback(() => {
    moving.current = true;
    pendingScrollX.current = null;
  }, []);
  // the days drawn, centred on a day the strip has gone to by other means than a swipe (or after a swipe settles)
  const centreOn = useCallback((i: number) => {
    centreI.value = i;
    setCentre(i);
  }, [centreI]);
  const settle = useCallback((i: number) => {
    moving.current = false;
    settledI.current = i;
    if (stripMoves(i, centreI.value, live.current.columns)) centreOn(i);
    setFirst(i);
    setRests((n) => n + 1);
    live.current.p.onFirst(addDays(live.current.origin, i));
  }, [centreI, centreOn]);
  // mid-glide emergency buffer threshold (buf - 1): normal swipes stay 100% on the UI thread with zero React commits
  // and re-centre cleanly on settle; only a fast multi-screen fling approaching the mounted edge shifts mid-glide.
  const emergencyDist = Math.max(columns, 3) + columns - 1;
  // no dependency list: on iOS Reanimated ignores one (and warns), and builds the handler again whenever what it
  // closes over (colW, columns, emergencyDist) changes
  const onScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      ignoreScrollUntilX.value = -1;
      scheduleOnRN(grab);
    },
    onScroll: (e) => {
      const x = e.contentOffset.x;
      const guard = ignoreScrollUntilX.value;
      if (guard >= 0) {
        if (Math.abs(x - guard) > Math.max(1, colW * 0.5)) return;
        ignoreScrollUntilX.value = -1;
      }
      scrollX.value = x;
      if (colW <= 0) return;
      const i = Math.round(x / colW);
      if (Math.abs(i - centreI.value) >= emergencyDist) {
        centreI.value = i;
        scheduleOnRN(setCentre, i);
      }
    },
    onMomentumEnd: (e) => {
      const x = e.contentOffset.x;
      const guard = ignoreScrollUntilX.value;
      if (guard >= 0 && Math.abs(x - guard) > Math.max(1, colW * 0.5)) return;
      if (colW > 0) scheduleOnRN(settle, Math.round(x / colW));
    },
    onEndDrag: (e) => {
      const x = e.contentOffset.x;
      const guard = ignoreScrollUntilX.value;
      if (guard >= 0 && Math.abs(x - guard) > Math.max(1, colW * 0.5)) return;
      // let go without a glide to follow (no flick, or one iOS sends back to the day it's on): no glide's end settles it
      const i = letGoAt(x, e.targetContentOffset, e.velocity?.x ?? 0, colW, columns === 1);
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
  // initial mount offset only; subsequent width/anchor changes reposition in place without remounting the ScrollView
  const initialStartX = useRef<{ x: number; y: number } | null>(null);
  if (colW && !initialStartX.current) initialStartX.current = { x: anchorI * colW, y: 0 };

  // a new first day from outside (Today, the week strip, an arrow, an event added), or a new width (a fold, a pinch):
  // the strip goes there in place without unmounting/remounting, sliding if near, instant if far or resized
  const laidFor = useRef(0);
  const originFor = useRef(origin);
  useLayoutEffect(() => {
    if (!colW) return;
    const i = dayIndex(origin, anchor);
    const firstLayout = laidFor.current === 0;
    const relaid = laidFor.current !== colW;
    const originChanged = originFor.current !== origin;
    laidFor.current = colW;
    originFor.current = origin;
    if (!relaid && !originChanged && settledI.current === i) return;
    const target = i * colW;
    const moved = Math.abs(scrollX.value - target) >= 1;
    const far = originChanged || Math.abs(scrollX.value - target) > colW * 14;
    if (firstLayout) {
      scrollX.value = target;
      ignoreScrollUntilX.value = -1;
      pendingScrollX.current = null;
    } else if (relaid) {
      ignoreScrollUntilX.value = moved ? target : -1;
      scrollX.value = target;
      pendingScrollX.current = { x: target, expectedW: GUTTER + TOTAL * colW };
      hScroll.current?.scrollTo({ x: target, animated: false });
    } else if (far) {
      ignoreScrollUntilX.value = moved ? target : -1;
      scrollX.value = target;
      pendingScrollX.current = null;
      if (moved) hScroll.current?.scrollTo({ x: target, animated: false });
    } else {
      ignoreScrollUntilX.value = -1;
      pendingScrollX.current = null;
      hScroll.current?.scrollTo({ x: target, animated: true });
    }
    settledI.current = i;
    centreOn(i);
    setFirst(i);
    moving.current = false;
    setRests((n) => n + 1);
  }, [anchor, colW, origin]);

  // ---------- the hours ----------
  const scroll = useAnimatedRef<Animated.ScrollView>();
  // opens on now when today's on screen, else on the morning; from then on it keeps the hour you scrolled to
  const [startY] = useState(() => kept.current ?? (showsToday ? scrollYFor(now, HOUR) : 7.5 * HOUR));
  const initialHoursAt = useRef({ x: 0, y: startY });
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
  const syncY = useCallback((v: number) => {
    live.current.p.kept.current = v;
    y.current = v;
    setRestH(focusHour(v, live.current.HOUR));
  }, []);
  // save exact vertical scroll position if the screen unmounts mid-glide
  useEffect(() => () => {
    kept.current = scrollY.value;
  }, []);
  // zero JS bridge calls per vertical scroll frame: sync to JS only when a drag/glide settles
  const onHoursScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
    onMomentumEnd: (e) => scheduleOnRN(syncY, e.contentOffset.y),
    onEndDrag: (e) => {
      if (Math.abs(e.velocity?.y ?? 0) < 0.01) scheduleOnRN(syncY, e.contentOffset.y);
    },
  });
  const contentHeight = 24 * HOUR + 24 + bottomInset;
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

  // ---------- pinching ----------
  const [pinchAxis, setPinchAxis] = useState<"x" | "y" | null>(null);
  const settledHourRef = useRef(HOUR);
  if (pinchAxis !== "y") settledHourRef.current = HOUR;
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

  // ---------- what's on the days ----------
  // an all-day event being dragged to other days (below), or a new one pressed out: e is the event lifted, or none
  const [dayDrag, setDayDrag] = useState<{ e: CalEvent | null; col0: number; days: number } | null>(null);
  const maxCols = Math.max(2, Math.floor(colW / MIN_COLUMN));
  const fullFrom = days[0];
  const fullTo = addDays(days[days.length - 1], 1);

  // single-pass O(events) bucketing for the entire window: avoids scanning all window events for every single day
  const bucketed = useMemo(() => bucketWindowEvents(events, fullFrom, fullTo), [events, fullFrom, fullTo]);
  const prevAllDayRef = useRef<CalEvent[]>(EMPTY_EVENTS);
  const stableAllDayEvents = useMemo(() => {
    if (sameEventList(prevAllDayRef.current, bucketed.allDay)) return prevAllDayRef.current;
    prevAllDayRef.current = bucketed.allDay;
    return bucketed.allDay;
  }, [bucketed.allDay]);

  // persistent per-day layout cache: when a new week arrives or one day's events change, untouched days keep their
  // exact DayLayout reference so memo(DayColumn) skips re-rendering them completely. During an active vertical pinch,
  // off-screen buffer columns defer re-layout until the pinch finishes.
  const layoutCacheRef = useRef(new Map<number, { events: CalEvent[]; maxCols: number; hour: number; layout: DayLayout }>());
  const placed = useMemo(() => {
    const cache = layoutCacheRef.current;
    const pinchingY = pinchAxis === "y";
    const offHour = settledHourRef.current;
    const out = new Array<DayLayout>(renderedDays.length);
    for (let k = 0; k < renderedDays.length; k++) {
      const d = renderedDays[k];
      const idx = renderLo + k;
      const off = !onScreen(idx, first, columns);
      const colHour = pinchingY && off ? offHour : HOUR;
      const dayEvents = bucketed.byDay.get(d) ?? EMPTY_EVENTS;
      const cached = cache.get(d);
      if (cached && cached.maxCols === maxCols && cached.hour === colHour && sameEventList(cached.events, dayEvents)) {
        out[k] = cached.layout;
        continue;
      }
      const x = layoutDay(d, dayEvents, { hour: colHour, minHeight: 26, maxCols });
      const keys = new Set<string>();
      const dayEnd = addDays(d, 1);
      let crossesMidnight = false;
      for (let j = 0; j < x.placed.length; j++) {
        const e = x.placed[j].e;
        keys.add(eventKey(e));
        if (e.end > dayEnd) crossesMidnight = true;
      }
      const layout: DayLayout = { ...x, slop: tapSlops([...x.placed, ...x.more]), keys, crossesMidnight, hour: colHour };
      cache.set(d, { events: dayEvents, maxCols, hour: colHour, layout });
      out[k] = layout;
    }
    if (cache.size > 90) {
      const keepLo = addDays(fullFrom, -14);
      const keepHi = addDays(fullTo, 14);
      for (const key of cache.keys()) {
        if (key < keepLo || key > keepHi) cache.delete(key);
      }
    }
    return out;
  }, [renderedDays, renderLo, first, columns, pinchAxis, HOUR, maxCols, bucketed.byDay, fullFrom, fullTo]);

  const allDay = useMemo(() => layoutAllDay(days, stableAllDayEvents, multi ? 3 : 4), [days, stableAllDayEvents, multi]);
  // as tall as the days on screen need when the strip comes to rest: a bar on a day drawn off to the side leaves no
  // empty row. It holds still while the strip scrolls, as Calendar's does, and eases to its new height once it rests:
  // shrunk mid-swipe, as the last all-day bar went by, it pulled the hours up under the finger
  const allDayRows = Math.max(rowsShown(allDay, first - lo, first - lo + columns), dayDrag && !dayDrag.e ? 1 : 0);
  const allDayH = allDayRows ? allDayRows * ALL_DAY_ROW + 6 : 0;
  const top = (multi ? HEAD : 0) + allDayH;
  const allDayHeight = useSharedValue(allDayH);
  const appliedAllDayH = useRef(allDayH);
  useEffect(() => {
    // what the days bring in mid-swipe (a bar of theirs takes another row) waits for the strip to rest
    if (moving.current || appliedAllDayH.current === allDayH) return;
    appliedAllDayH.current = allDayH;
    allDayHeight.value = withTiming(allDayH, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [allDayH, rests]);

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
      const curY = scrollY.value;
      track(curY);
      const x = Math.max(0, e.focalX - GUTTER);
      const day = l.colW ? (scrollX.value + x) / l.colW : 0;
      Object.assign(pinch.current, { columns: l.columns, hour: l.HOUR, y: curY, focal: e.focalY - top, shown: l.columns, at: l.HOUR, day, x, origin: l.origin });
      setPinchAxis(pinch.current.axis ?? "x");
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
      setPinchAxis(null);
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
  const placedRef = useRef({ placed, lo: renderLo });
  placedRef.current = { placed, lo: renderLo };
  // where the finger is on screen, and how that maps onto the days (which scroll under it near the edges)
  const rootRef = useRef<ViewInstance>(null);
  const finger = useRef({ absX: 0, absY: 0, offX: 0, offY: 0 });
  const frame = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const steppedAt = useRef(0);
  const follow = (d: Drag) => {
    const { colW: w, HOUR: h } = live.current;
    const f = finger.current;
    const x = f.absX + f.offX + scrollX.value;
    const yy = f.absY + f.offY + y.current;
    const daysDelta = d.kind === "move" ? Math.floor(x / w) - d.col0 : 0;
    const at = dragged(d.kind === "create" ? "end" : d.kind, d.from, daysDelta, ((yy - d.y0) / h) * 60);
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
      const nowMs = Date.now();
      if (side && nowMs - steppedAt.current > 550) {
        steppedAt.current = nowMs;
        const i = Math.round(scrollX.value / w) + Math.sign(side);
        hScroll.current?.scrollTo({ x: i * w, animated: false });
        scrollX.value = i * w;
        if (stripMoves(i, centreI.value, n)) centreOn(i);
        settle(i);
        moved = true;
      } else if (!side) steppedAt.current = n > 1 ? nowMs - 250 : nowMs;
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
      const curY = scrollY.value;
      track(curY);
      finger.current = { absX: e.absoluteX, absY: e.absoluteY, offX: e.x - e.absoluteX - scrollX.value, offY: e.y - e.absoluteY - curY };
      rootRef.current?.measureInWindow((x, yy, fw, fh) => (frame.current = { x, y: yy, w: fw, h: fh }));
      steppedAt.current = Date.now();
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
      const daysDelta = Math.floor(e.x / w) - d.col0;
      if (daysDelta === d.days) return;
      haptic.select();
      setDayDragBoth({ ...d, days: daysDelta });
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
  const liftedAllDayKey = dayDrag?.e ? eventKey(dayDrag.e) : null;
  const lifted = liftedAllDayKey ? allDay.bars.find((x) => eventKey(x.e) === liftedAllDayKey) : undefined;
  // a new all-day event being pressed out: its days, as indexes on the strip
  const newDays = dayDrag && !dayDrag.e ? { a: Math.min(dayDrag.col0, dayDrag.col0 + dayDrag.days), b: Math.max(dayDrag.col0, dayDrag.col0 + dayDrag.days) + 1 } : null;

  const still = !!pinchAxis || !!drag || !!dayDrag;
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
      onMoveDays: (e, daysDelta) => live.current.p.onMoveDays(e, daysDelta),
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

  const hScrollContentStyle = useMemo(
    () => ({ width: GUTTER + TOTAL * colW, height, flexDirection: "column" as const, paddingLeft: GUTTER }),
    [colW, height],
  );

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
            horizontal
            style={styles.strip}
            contentOffset={initialStartX.current ?? undefined}
            // the days start a gutter's width in: a day's offset on the strip is still its index times the day width
            contentContainerStyle={hScrollContentStyle}
            onContentSizeChange={(contentW) => {
              const pending = pendingScrollX.current;
              if (pending && Math.abs(contentW - pending.expectedW) < 4) {
                pendingScrollX.current = null;
                hScroll.current?.scrollTo({ x: pending.x, animated: false });
              }
            }}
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
                  <DayHeaders days={renderedDays} lo={renderLo} colW={colW} today={today} first={first} columns={columns} stacked={stacked} />
                ) : null}
                <Animated.View style={[styles.allDay, { width: TOTAL * colW }, allDayStyle]} collapsable={false}>
                  {allDay.bars.map(({ e, a, b, row }) => {
                    const key = eventKey(e);
                    return (
                      <AllDayBar
                        key={key}
                        off={lo + b <= first || lo + a >= first + columns}
                        e={e}
                        cal={calendarOf(cals, e)}
                        past={daySpan(e)[1] <= today}
                        left={(lo + a) * colW}
                        width={(b - a) * colW}
                        top={row * ALL_DAY_ROW}
                        colW={colW}
                        scrollX={scrollX}
                        faded={liftedAllDayKey === key}
                        fontScale={fontScale}
                        dark={dark}
                        act={act}
                      />
                    );
                  })}
                  {allDay.more.map((m) => (
                    <AllDayMore
                      key={m.day}
                      day={m.day}
                      count={m.count}
                      events={m.events}
                      left={(lo + m.index) * colW + 2}
                      top={3 + (allDay.rows - 1) * ALL_DAY_ROW}
                      colW={colW}
                      hidden={!onScreen(lo + m.index, first, columns)}
                      onMore={act.onMore}
                    />
                  ))}
                  {dayDrag && lifted ? (
                    // lifted: over the days it would move to, with a shadow under it
                    <View pointerEvents="none" style={[styles.ghost, { position: "absolute", left: 0, top: 0, width: TOTAL * colW, height: allDayH }]}>
                      <AllDayBar
                        e={lifted.e}
                        cal={calendarOf(cals, lifted.e)}
                        past={false}
                        left={(lo + lifted.a + dayDrag.days) * colW}
                        width={(lifted.b - lifted.a) * colW}
                        top={lifted.row * ALL_DAY_ROW}
                        colW={colW}
                        scrollX={scrollX}
                        fontScale={fontScale}
                        dark={dark}
                        act={NOOP_ACT}
                      />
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
              contentOffset={initialHoursAt.current}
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
                  <HourRules lo={lo} hi={hi} colW={colW} HOUR={HOUR} />
                  {renderedDays.map((d, k) => {
                    const idx = renderLo + k;
                    const layout = placed[k];
                    const off = !onScreen(idx, first, columns);
                    const isToday = d === today;
                    // isolate minute ticks: only today (or a column with a midnight-spanning event) receives live `now`
                    const dayNow = isToday || (d < today && layout.crossesMidnight) ? now : d < today ? Number.POSITIVE_INFINITY : 0;
                    const dayLifted = liftedKey && layout.keys.has(liftedKey) ? liftedKey : null;
                    return (
                      <DayColumn
                        key={d}
                        d={d}
                        i={idx}
                        colW={colW}
                        HOUR={layout.hour}
                        layout={layout}
                        cals={cals}
                        dayNow={dayNow}
                        isToday={isToday}
                        off={off}
                        restH={off ? 0 : restH}
                        liftedKey={dayLifted}
                        fontScale={fontScale}
                        dark={dark}
                        scrollY={scrollY}
                        act={act}
                      />
                    );
                  })}
                  {drag && ghost ? (
                    <View pointerEvents="none" style={[styles.ghost, { left: ghost.i * colW + 2, width: colW - 4, top: ghost.top + 1, height: ghost.height - 2 }]}>
                      {drag.e ? (
                        <EventChip e={drag.e} cal={calendarOf(cals, drag.e)} past={false} lines={Math.max(1, Math.floor((ghost.height - 6) / 14.5))} onPress={NOOP} fontScale={fontScale} dark={dark} style={StyleSheet.absoluteFill} />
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
            <HourGutter HOUR={HOUR} showsToday={showsToday} now={now} today={today} />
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
});

const NOOP = () => {};

type ColumnActs = {
  onEvent: (e: CalEvent) => void;
  onMore: (all: CalEvent[]) => void;
  onEmpty: (at: number) => void;
  canDrag: (e: CalEvent) => boolean;
  onMove: (e: CalEvent, start: number, end: number) => void;
  onMoveDays: (e: CalEvent, days: number) => void;
};

const NOOP_ACT: ColumnActs = {
  onEvent: NOOP,
  onMore: NOOP,
  onEmpty: NOOP,
  canDrag: () => false,
  onMove: NOOP,
  onMoveDays: NOOP,
};

const DayHeader = memo(function DayHeader({ d, left, colW, isToday, isPast, off, stacked }: {
  d: number; left: number; colW: number; isToday: boolean; isPast: boolean; off: boolean; stacked: boolean;
}) {
  return (
    <View
      style={[styles.head, { left, width: colW }, stacked && styles.headStacked]}
      accessible={!off}
      accessibilityElementsHidden={off}
      importantForAccessibility={off ? "no-hide-descendants" : "yes"}
      accessibilityRole="header"
      accessibilityLabel={fastLongDay(d)}
    >
      <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.headDay, stacked && styles.headDayStacked]} numberOfLines={1}>
        {fastDayLabel(d, stacked ? "narrow" : "weekdayShort")}
      </Text>
      <View style={[styles.headNum, stacked && styles.headNumStacked, isToday && { backgroundColor: C.red }]}>
        <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.headNumText, stacked && styles.headNumTextStacked, isToday && { color: "white" }, isPast && { color: C.secondary }]}>
          {new Date(d).getDate()}
        </Text>
      </View>
    </View>
  );
});

const DayHeaders = memo(function DayHeaders({ days, lo, colW, today, first, columns, stacked }: {
  days: number[]; lo: number; colW: number; today: number; first: number; columns: number; stacked: boolean;
}) {
  return (
    // as wide as the days: with no width, iOS left the day names out of what VoiceOver reads
    <View style={[styles.headRow, { width: TOTAL * colW }]}>
      {days.map((d, k) => (
        <DayHeader
          key={d}
          d={d}
          left={(lo + k) * colW}
          colW={colW}
          isToday={d === today}
          isPast={d < today}
          off={!onScreen(lo + k, first, columns)}
          stacked={stacked}
        />
      ))}
    </View>
  );
});

const HourRules = memo(function HourRules({ lo, hi, colW, HOUR }: { lo: number; hi: number; colW: number; HOUR: number }) {
  return (
    <View pointerEvents="none" style={[styles.rules, { left: lo * colW, width: (hi - lo) * colW }]}>
      {HOURS_1_23.map((h) => (
        <View key={h} style={[styles.rule, { top: h * HOUR }]} />
      ))}
    </View>
  );
});

const HourGutter = memo(function HourGutter({ HOUR, showsToday, now, today }: { HOUR: number; showsToday: boolean; now: number; today: number }) {
  const labels = fastHourLabels();
  const nowHours = showsToday ? clockHours(now, today) : -10;
  return (
    <>
      {HOURS_1_23.map((h) => (
        <Text key={h} maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.hourLabel, { top: h * HOUR - 7 }, showsToday && Math.abs(nowHours - h) < 0.3 && { opacity: 0 }]}>
          {labels[h]}
        </Text>
      ))}
      {showsToday ? (
        <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.nowText, { top: nowHours * HOUR - 7 }]}>
          {fastTime(now)}
        </Text>
      ) : null}
    </>
  );
});

/** Empty half-hour tap target, isolated from DayEvents so vertical scroll rest (`restH`) never re-renders event chips. */
const DayEmptySlot = memo(function DayEmptySlot({ d, HOUR, restH, act }: { d: number; HOUR: number; restH: number; act: ColumnActs }) {
  return (
    <Pressable
      style={StyleSheet.absoluteFill}
      onPress={(ev) => act.onEmpty(atClock(d, Math.min(47, Math.floor(ev.nativeEvent.locationY / (HOUR / 2))) * 30))}
      accessibilityRole="button"
      accessibilityLabel={`New event on ${fastLongDay(d)}, ${fastTime(atClock(d, restH * 60))}`}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={(ev) => ev.nativeEvent.actionName === "activate" && act.onEmpty(atClock(d, restH * 60))}
    />
  );
});

const AllDayMore = memo(function AllDayMore({ day, count, events, left, top, colW, hidden, onMore }: {
  day: number; count: number; events: CalEvent[]; left: number; top: number; colW: number; hidden: boolean; onMore: (all: CalEvent[]) => void;
}) {
  return (
    <Pressable
      accessibilityElementsHidden={hidden}
      onPress={() => onMore(events)}
      accessibilityRole="button"
      accessibilityLabel={`${count} more all-day on ${fastDayLabel(day, "weekdayLong")}`}
      style={({ pressed }) => [styles.more, { top, height: ALL_DAY_ROW - 3, left, width: colW - 4 }, pressed && { opacity: 0.5 }]}
    >
      <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={styles.moreText} numberOfLines={1}>
        +{count}{colW > 70 ? " more" : ""}
      </Text>
    </Pressable>
  );
});

const DayEvents = memo(function DayEvents({ layout, colW, cals, dayNow, liftedKey, fontScale, dark, scrollY, act }: {
  layout: DayLayout; colW: number; cals: Map<string, Calendar>; dayNow: number; liftedKey: string | null; fontScale: number; dark: boolean; scrollY: SharedValue<number>; act: ColumnActs;
}) {
  return (
    <>
      {layout.placed.map((pl, k) => {
        const key = eventKey(pl.e);
        return (
          <Chip
            key={key}
            pl={pl}
            slop={layout.slop[k]}
            colW={colW}
            cal={calendarOf(cals, pl.e)}
            past={pl.e.end <= dayNow}
            lifted={liftedKey === key}
            fontScale={fontScale}
            dark={dark}
            scrollY={scrollY}
            act={act}
          />
        );
      })}
      {layout.more.map((m, k) => (
        <MoreTimed key={`more-${m.top}`} m={m} slop={layout.slop[layout.placed.length + k]} colW={colW} cals={cals} scrollY={scrollY} onMore={act.onMore} />
      ))}
    </>
  );
});

/**
 * One day's column on the strip: its events, its "+N"s and the now line. Drawn again only when something of its own
 * changes, not when the strip draws days again round a new centre or when unrelated weeks arrive.
 */
const DayColumn = memo(function DayColumn({ d, i, colW, HOUR, layout, cals, dayNow, isToday, off, restH, liftedKey, fontScale, dark, scrollY, act }: {
  d: number; i: number; colW: number; HOUR: number; layout: DayLayout; cals: Map<string, Calendar>; dayNow: number; isToday: boolean; off: boolean;
  /** The first whole hour on screen, once the hours rest. */
  restH: number;
  /** The event lifted to be dragged, if it's one of this day's. */
  liftedKey: string | null;
  fontScale: number;
  dark: boolean;
  scrollY: SharedValue<number>;
  act: ColumnActs;
}) {
  return (
    <View
      style={[styles.column, { left: i * colW, width: colW, height: 24 * HOUR }, i > 0 && styles.columnSep]}
      accessibilityElementsHidden={off}
      importantForAccessibility={off ? "no-hide-descendants" : "auto"}
    >
      {/* an empty half hour: quick add from there; VoiceOver's double-tap, which taps the middle of the day (noon), starts
          at the first hour on screen instead, and says so */}
      <DayEmptySlot d={d} HOUR={HOUR} restH={restH} act={act} />
      <DayEvents layout={layout} colW={colW} cals={cals} dayNow={dayNow} liftedKey={liftedKey} fontScale={fontScale} dark={dark} scrollY={scrollY} act={act} />
      {isToday ? (
        <View pointerEvents="none" style={[styles.now, { top: clockHours(dayNow, d) * HOUR }]}>
          <View style={styles.nowDot} />
        </View>
      ) : null}
    </View>
  );
});

type AllDayBarProps = {
  e: CalEvent;
  cal?: Calendar;
  past: boolean;
  left: number;
  width: number;
  top: number;
  colW: number;
  scrollX: SharedValue<number>;
  faded?: boolean;
  /** On days drawn off to either side only: VoiceOver leaves it out. */
  off?: boolean;
  fontScale: number;
  dark: boolean;
  act: ColumnActs;
};

/**
 * A bar in the all-day row. Single-day bars have width === colW (titleShift is identically 0), so they render
 * statically without mounting a Reanimated useAnimatedStyle worklet on scrollX. Multi-day bars slide their title
 * along the bar as the days scroll, returning immutable idle/end styles so Reanimated's shallowEqual skips native
 * updateProps whenever the bar is not actively straddling the left viewport edge.
 */
const AllDayBar = memo(function AllDayBar(props: AllDayBarProps) {
  if (props.width > props.colW + 0.5) {
    const scale = Math.min(props.fontScale, GRID_TEXT_MAX);
    // when the title already fits inside a single day column, shrinking Yoga width during horizontal scroll never
    // triggers an ellipsis — use a pure GPU translateX transform with zero Yoga relayout on every frame.
    if (fitsLine(title(props.e), props.colW - 17, 12.5, scale)) return <MultiDayTransformBar {...props} />;
    return <MultiDayWidthBar {...props} />;
  }
  const { e, cal, past, left, width, top, faded, off, fontScale, dark, act } = props;
  const actions = act.canDrag(e) ? cachedEventSteps(e, true) : undefined;
  return (
    <EventChip
      e={e}
      cal={cal}
      past={past}
      lines={1}
      onPress={() => act.onEvent(e)}
      actions={actions}
      onAction={(name) => {
        const daysDelta = stepDays(name);
        if (daysDelta) act.onMoveDays(e, daysDelta);
      }}
      hidden={off}
      fontScale={fontScale}
      dark={dark}
      style={{ top: 3 + top, height: ALL_DAY_ROW - 3, left: left + 2, width: width - 4, paddingVertical: 2, paddingLeft: 8, ...(faded && { opacity: 0.3 }) }}
    />
  );
});

function MultiDayTransformBar({ e, cal, past, left, width, top, colW, scrollX, faded, off, fontScale, dark, act }: AllDayBarProps) {
  const maxBy = Math.max(0, width - colW);
  const endX = useMemo(() => ({ transform: [{ translateX: maxBy }] }), [maxBy]);
  const titleStyle = useAnimatedStyle(() => {
    const raw = scrollX.value - left;
    if (raw <= 0 || maxBy <= 0) return ZERO_X;
    if (raw >= maxBy) return endX;
    return { transform: [{ translateX: raw }] };
  });
  const actions = act.canDrag(e) ? cachedEventSteps(e, true) : undefined;
  return (
    <EventChip
      e={e}
      cal={cal}
      past={past}
      lines={1}
      onPress={() => act.onEvent(e)}
      titleStyle={titleStyle}
      actions={actions}
      onAction={(name) => {
        const daysDelta = stepDays(name);
        if (daysDelta) act.onMoveDays(e, daysDelta);
      }}
      hidden={off}
      fontScale={fontScale}
      dark={dark}
      style={{ top: 3 + top, height: ALL_DAY_ROW - 3, left: left + 2, width: width - 4, paddingVertical: 2, paddingLeft: 8, ...(faded && { opacity: 0.3 }) }}
    />
  );
}

function MultiDayWidthBar({ e, cal, past, left, width, top, colW, scrollX, faded, off, fontScale, dark, act }: AllDayBarProps) {
  // the chip's room for text: its width less its padding and the gap either side
  const room = Math.max(0, width - 4 - 13);
  const maxBy = Math.max(0, width - colW);
  const idleStyle = useMemo(() => ({ transform: [{ translateX: 0 }], width: room }), [room]);
  const endStyle = useMemo(() => ({ transform: [{ translateX: maxBy }], width: Math.max(0, room - maxBy) }), [room, maxBy]);
  const titleStyle = useAnimatedStyle(() => {
    const raw = scrollX.value - left;
    if (raw <= 0 || maxBy <= 0) return idleStyle;
    if (raw >= maxBy) return endStyle;
    return { transform: [{ translateX: raw }], width: Math.max(0, room - raw) };
  });
  const actions = act.canDrag(e) ? cachedEventSteps(e, true) : undefined;
  return (
    <EventChip
      e={e}
      cal={cal}
      past={past}
      lines={1}
      onPress={() => act.onEvent(e)}
      titleStyle={titleStyle}
      actions={actions}
      onAction={(name) => {
        const daysDelta = stepDays(name);
        if (daysDelta) act.onMoveDays(e, daysDelta);
      }}
      hidden={off}
      fontScale={fontScale}
      dark={dark}
      style={{ top: 3 + top, height: ALL_DAY_ROW - 3, left: left + 2, width: width - 4, paddingVertical: 2, paddingLeft: 8, ...(faded && { opacity: 0.3 }) }}
    />
  );
}

/** A chip's tap slop above and below it (lib/calendar.ts tapSlops). */
type Slop = { top: number; bottom: number };
/** A day's timed events laid out (lib/calendar.ts layoutDay), with each one's tap slop and quick lookup metadata. */
type DayLayout = ReturnType<typeof layoutDay> & { slop: Slop[]; keys: Set<string>; crossesMidnight: boolean; hour: number };

type MoreTimedProps = {
  m: More;
  slop: Slop;
  colW: number;
  cals: Map<string, Calendar>;
  onMore: (all: CalEvent[]) => void;
  scrollY: SharedValue<number>;
};

/** Events too many for their time, as one block: the count and as many titles as it has room for, kept on screen as a long chip's are. */
const MoreTimed = memo(function MoreTimed(props: MoreTimedProps) {
  const height = props.m.height - 2;
  if (height >= MIN_STICKY_HEIGHT) return <StickyMoreTimed {...props} />;
  return <MoreTimedBody {...props} stickyStyle={undefined} onContentLayout={undefined} />;
});

function StickyMoreTimed(props: MoreTimedProps) {
  const { scrollY, m } = props;
  const top = m.top + 1;
  const height = m.height - 2;
  const initMax = Math.max(0, height - Math.min(height, 21));
  const maxShift = useSharedValue(initMax);
  const maxStyle = useSharedValue({ transform: [{ translateY: initMax }] });
  const layoutRef = useRef({ height, textH: null as number | null, max: initMax });
  useEffect(() => {
    layoutRef.current.height = height;
    const textH = layoutRef.current.textH ?? Math.min(height, 21);
    const next = Math.max(0, height - textH);
    if (Math.abs(next - layoutRef.current.max) >= 0.5) {
      layoutRef.current.max = next;
      maxShift.value = next;
      maxStyle.value = { transform: [{ translateY: next }] };
    }
  }, [height, maxShift, maxStyle]);
  const onContentLayout = useCallback((h: number) => {
    const textH = h + 6;
    layoutRef.current.textH = textH;
    const next = Math.max(0, layoutRef.current.height - textH);
    if (Math.abs(next - layoutRef.current.max) >= 0.5) {
      layoutRef.current.max = next;
      maxShift.value = next;
      maxStyle.value = { transform: [{ translateY: next }] };
    }
  }, [maxShift, maxStyle]);
  // destructured primitives + SharedValues only (never `props`), returning immutable ZERO_Y / maxStyle.value so
  // Reanimated's shallowEqual skips native Fabric updateProps for all non-straddling blocks on every scroll frame.
  const sticky = useAnimatedStyle(() => {
    const raw = scrollY.value - top;
    if (raw <= 0) return ZERO_Y;
    const max = maxShift.value;
    if (max <= 0) return ZERO_Y;
    if (raw >= max) return maxStyle.value;
    return { transform: [{ translateY: raw }] };
  });
  return <MoreTimedBody {...props} stickyStyle={sticky} onContentLayout={onContentLayout} />;
}

function MoreTimedBody({ m, slop, colW, cals, onMore, stickyStyle, onContentLayout }: MoreTimedProps & {
  stickyStyle?: ReturnType<typeof useAnimatedStyle>;
  onContentLayout?: (height: number) => void;
}) {
  const w = colW - 4;
  const top = m.top + 1;
  const height = m.height - 2;
  const width = m.w * w - 1;
  // a sliver of a week's column has room for the count alone, centred, rather than "+.." over dots cut in half
  const slim = !fitsLine("● Lunch", width - 12, 12);
  // as many of the titles as the time they take has room for, under the count
  const fit = slim ? 0 : Math.max(0, Math.floor((m.height - 6 - 15) / 14.5));
  const inner = (
    <>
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
    </>
  );
  return (
    <Pressable
      onPress={() => onMore(m.all)}
      accessibilityRole="button"
      accessibilityLabel={`${m.events.length} more: ${m.events.map(title).join(", ")}`}
      hitSlop={slop}
      style={({ pressed }) => [styles.moreTimed, { top, height, left: 2 + m.x * w + 1, width }, slim && styles.moreSlim, pressed && { opacity: 0.4 }]}
    >
      {stickyStyle ? (
        <Animated.View style={stickyStyle} onLayout={(ev) => onContentLayout?.(ev.nativeEvent.layout.height)}>
          {inner}
        </Animated.View>
      ) : (
        inner
      )}
    </Pressable>
  );
}

type ChipProps = {
  pl: Placed;
  slop: Slop;
  colW: number;
  cal?: Calendar;
  past: boolean;
  lifted: boolean;
  fontScale: number;
  dark: boolean;
  /** How far the hours are scrolled: a long event's text stays at the top of the view while its start is scrolled above it. */
  scrollY: SharedValue<number>;
  act: ColumnActs;
};

/**
 * Timed event chip. Short chips (< MIN_STICKY_HEIGHT) render statically without mounting a Reanimated worklet;
 * tall chips keep a stable StickyChip wrapper across horizontal swipes so settling never unmounts/remounts EventChips.
 */
const Chip = memo(function Chip(props: ChipProps) {
  const height = props.pl.height - 2;
  if (height >= MIN_STICKY_HEIGHT) return <StickyChip {...props} />;
  return <ChipBody {...props} titleStyle={undefined} onTextLayout={undefined} />;
});

function StickyChip(props: ChipProps) {
  const { scrollY, pl } = props;
  const top = pl.top + 1;
  const height = pl.height - 2;
  const lines = Math.max(1, Math.floor((pl.height - 6) / 14.5));
  const estTextH = Math.min(height, lines > 1 ? 35 : 21);
  const initMax = Math.max(0, height - estTextH);
  const maxShift = useSharedValue(initMax);
  const maxStyle = useSharedValue({ transform: [{ translateY: initMax }] });
  const layoutRef = useRef({ height, textH: null as number | null, max: initMax });
  useEffect(() => {
    layoutRef.current.height = height;
    const textH = layoutRef.current.textH ?? Math.min(height, lines > 1 ? 35 : 21);
    const next = Math.max(0, height - textH);
    if (Math.abs(next - layoutRef.current.max) >= 0.5) {
      layoutRef.current.max = next;
      maxShift.value = next;
      maxStyle.value = { transform: [{ translateY: next }] };
    }
  }, [height, lines, maxShift, maxStyle]);
  const onTextLayout = useCallback((ev: { nativeEvent: { layout: { height: number } } }) => {
    const textH = ev.nativeEvent.layout.height + 6;
    layoutRef.current.textH = textH;
    const next = Math.max(0, layoutRef.current.height - textH);
    if (Math.abs(next - layoutRef.current.max) >= 0.5) {
      layoutRef.current.max = next;
      maxShift.value = next;
      maxStyle.value = { transform: [{ translateY: next }] };
    }
  }, [maxShift, maxStyle]);
  // destructured primitives + SharedValues only (never `props`), returning immutable ZERO_Y / maxStyle.value so
  // Reanimated's shallowEqual skips native Fabric updateProps for 95%+ of chips on every vertical scroll frame.
  const sticky = useAnimatedStyle(() => {
    const raw = scrollY.value - top;
    if (raw <= 0) return ZERO_Y;
    const max = maxShift.value;
    if (max <= 0) return ZERO_Y;
    if (raw >= max) return maxStyle.value;
    return { transform: [{ translateY: raw }] };
  });
  return <ChipBody {...props} titleStyle={sticky} onTextLayout={onTextLayout} />;
}

function ChipBody({ pl, slop, colW, cal, past, lifted, fontScale, dark, act, titleStyle, onTextLayout }: ChipProps & {
  titleStyle?: ReturnType<typeof useAnimatedStyle>;
  onTextLayout?: (ev: { nativeEvent: { layout: { height: number } } }) => void;
}) {
  const w = colW - 4;
  const width = pl.w * w - (pl.col ? 1 : 0) - (pl.col + pl.span < pl.cols ? 1 : 0);
  const height = pl.height - 2;
  const top = pl.top + 1;
  const lines = Math.max(1, Math.floor((pl.height - 6) / 14.5));
  // what a drag does, for VoiceOver: one that can be dragged can be stepped from the actions rotor
  const steps = cachedEventSteps(pl.e, act.canDrag(pl.e));
  return (
    <EventChip
      e={pl.e}
      cal={cal}
      past={past}
      lines={lines}
      onPress={() => act.onEvent(pl.e)}
      width={width}
      // a short event answers a finger's height of taps, and looks no taller
      hitSlop={slop}
      titleStyle={titleStyle}
      onTextLayout={onTextLayout}
      actions={steps}
      onAction={(name) => {
        const to = stepped(pl.e, name);
        if (to) act.onMove(pl.e, to.start, to.end);
      }}
      fontScale={fontScale}
      dark={dark}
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
