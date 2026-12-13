import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { AccessibilityInfo, LayoutAnimation, View, type FlatList, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { GestureStateManager, useCompetingGestures, usePanGesture, usePinchGesture } from "react-native-gesture-handler";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { densityName, pinchPassed, pinchStep } from "@/lib/density";
import { haptic } from "@/lib/haptics";
import { clampScroll, dragPick, edgeScroll, holding, pinchHolds, refreshAnchor, revealScroll, rowAt, type Frame, type Hold } from "@/lib/select";
import { threadKey, type Thread } from "@/lib/types";
import { useDensity } from "@/lib/useDensity";
import { useUi } from "@/lib/ui";

const PICKING = LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity);
/** Select's circles slide in and out with the rows' text, rather than the rows jumping over. */
export const animatePicking = () => LayoutAnimation.configureNext(PICKING);

/**
 * The list's two-finger gestures, as Mail's and Photos':
 * - two fingers dragged down the rows pick every row they pass (starting Select if it isn't on), or unpick them when
 *   the drag began on a picked row; near the top or bottom the list scrolls on under the fingers;
 * - a pinch steps how much of each mail the rows preview, one line at a time with a tick, keeping the row under the
 *   fingers where it was.
 * Each holds the list still while it runs. The rows' places come from their cells' layouts, by thread.
 * Call it inside the list's own SafeAreaProvider: what the bars cover comes from there (see `viewport`).
 */
export function useListGestures(rows: Thread[], selection: string | null, scope: string) {
  const listRef = useRef<FlatList<Thread>>(null);
  const frames = useRef(new Map<string, Frame>());
  const offset = useRef(0);
  const height = useRef(0);
  const contentHeight = useRef(0);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // each gesture holds the list still while it runs, and lets go of its own hold only: a pick that ends (or fails, as
  // it does once a pinch takes the fingers) never turns scrolling back on under a pinch still going
  const [holds, setHolds] = useState<ReadonlySet<Hold>>(new Set());
  const hold = (h: Hold, on: boolean) => setHolds((was) => holding(was, h, on));
  // What the header (with its large title) and the bars below cover of the list. The scroll events' contentInset
  // can't say: on iOS it is the scroll view's own inset, 0 here, while UIKit keeps the bars' room in its adjusted
  // inset. The list's own safe area is that room, as the list's scroll view sees it.
  const insets = useSafeAreaInsets();
  const bars = useRef(insets);
  bars.current = insets;
  // what of the list shows between the bars, for scrolling on near its edges and for how far it can scroll
  const viewport = () => ({
    top: bars.current.top,
    bottom: height.current - bars.current.bottom,
    height: height.current,
    insetBottom: bars.current.bottom,
  });

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
    height.current = e.nativeEvent.layoutMeasurement.height;
  }, []);

  // how far the list can scroll: its top under the bars to its foot above the toolbar, so a jump the pinch makes for
  // its anchor never leaves the list scrolled past an end once the rows have shrunk. The list takes these as they are
  // (scrollToOverflowEnabled): React Native's own bound knows only the 0 inset, and would pull the foot under the toolbar
  const clamp = (y: number) => clampScroll(y, offset.current, viewport(), contentHeight.current);
  const scrollTo = (y: number) => {
    offset.current = clamp(y);
    listRef.current?.scrollToOffset({ offset: offset.current, animated: false });
  };
  const onContentSizeChange = useCallback((_w: number, h: number) => {
    contentHeight.current = h;
    if (height.current && clamp(offset.current) !== offset.current) scrollTo(offset.current);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const indexAt = (y: number) => rowAt(rowsRef.current.map((t) => frames.current.get(threadKey(t))), y + offset.current);

  // ---- two fingers down the rows: pick them
  const drag = useRef<{ from: number; before: ReadonlySet<string>; last: number; y: number } | null>(null);
  const scroller = useRef<ReturnType<typeof setInterval> | null>(null);
  const pickTo = (y: number) => {
    const d = drag.current;
    if (!d) return;
    d.y = y;
    const i = indexAt(y);
    if (i < 0 || i === d.last) return;
    d.last = i;
    useUi.getState().setPicked(dragPick(d.before, rowsRef.current.map(threadKey), d.from, i));
    haptic.select();
  };
  const stopScroller = () => {
    if (scroller.current) clearInterval(scroller.current);
    scroller.current = null;
  };
  const startScroller = () => {
    stopScroller();
    scroller.current = setInterval(() => {
      const d = drag.current;
      if (!d) return stopScroller();
      const v = viewport();
      const step = edgeScroll(d.y, v.top, v.bottom);
      if (!step) return;
      scrollTo(offset.current + step);
      d.last = -1;
      pickTo(d.y);
    }, 16);
  };

  // ---- a pinch: fewer or more preview lines, the row under the fingers held in place
  const pinchFrom = useRef(1);
  const anchor = useRef<{ key: string; viewY: number; until: number } | null>(null);
  const prior = useRef({ rows, selection, scope });
  useLayoutEffect(() => {
    const last = prior.current;
    prior.current = { rows, selection, scope };
    if (selection !== last.selection || scope !== last.scope) {
      anchor.current = null;
      return;
    }
    if (!selection || last.rows === rows || holds.size) return;
    const frame = frames.current.get(selection);
    if (!frame) return;
    const matches = (row: Thread) => threadKey(row) === selection;
    const viewY = refreshAnchor(frame, offset.current, viewport(), last.rows.findIndex(matches), rows.findIndex(matches));
    if (viewY !== null) anchor.current = { key: selection, viewY, until: Date.now() + 400 };
  }, [rows, selection, scope, holds]);
  const holdAnchor = (focalY: number) => {
    if (!pinchHolds(offset.current, viewport().top)) return void (anchor.current = null);
    const i = indexAt(focalY);
    const t = rowsRef.current[i];
    const f = t && frames.current.get(threadKey(t));
    anchor.current = t && f ? { key: threadKey(t), viewY: f.y - offset.current, until: Date.now() + 400 } : null;
  };

  const onPickStart = (y: number) => {
    const i = indexAt(y);
    if (i < 0) return;
    hold("pick", true);
    const ui = useUi.getState();
    if (!ui.picked) {
      animatePicking();
      ui.startPicking();
    }
    drag.current = { from: i, before: new Set(useUi.getState().picked), last: -1, y };
    pickTo(y);
    startScroller();
  };
  const onPickEnd = () => {
    drag.current = null;
    stopScroller();
    hold("pick", false);
  };

  // Where the touches began, on the UI thread: one finger's start, and two fingers' midpoint and spread
  const touch = useSharedValue({ x: 0, y: 0, two: false, cx: 0, cy: 0, spread: 0 });
  // Two fingers are the pick's as soon as they move up or down together, on the UI thread, before the list could
  // take them for a scroll (the list waits for it to fail); one finger moving, fingers moving apart (a pinch) or
  // sideways (a swipe) fail it at once, so a scroll starts as it always has
  const pick = usePanGesture({
    manualActivation: true,
    maxPointers: 2,
    onTouchesDown: (e) => {
      "worklet";
      const [a, b] = e.allTouches;
      if (e.numberOfTouches === 1 && a) touch.value = { x: a.x, y: a.y, two: false, cx: 0, cy: 0, spread: 0 };
      else if (a && b) touch.value = { ...touch.value, two: true, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
    },
    onTouchesMove: (e) => {
      "worklet";
      const [a, b] = e.allTouches;
      const t = touch.value;
      if (!a) return;
      if (!b || !t.two) {
        if (Math.hypot(a.x - t.x, a.y - t.y) > 6) GestureStateManager.fail(e.handlerTag);
        return;
      }
      const dy = (a.y + b.y) / 2 - t.cy;
      const dx = (a.x + b.x) / 2 - t.cx;
      const apart = Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - t.spread);
      if (apart > 14 && apart > Math.abs(dy)) GestureStateManager.fail(e.handlerTag);
      else if (Math.abs(dx) > 20 && Math.abs(dx) > Math.abs(dy)) GestureStateManager.fail(e.handlerTag);
      else if (Math.abs(dy) > 6) GestureStateManager.activate(e.handlerTag);
    },
    onActivate: (e) => {
      "worklet";
      scheduleOnRN(onPickStart, e.y);
    },
    onUpdate: (e) => {
      "worklet";
      scheduleOnRN(pickTo, e.y);
    },
    onFinalize: () => {
      "worklet";
      scheduleOnRN(onPickEnd);
    },
  });
  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      pinchFrom.current = 1;
      hold("pinch", true);
    },
    onUpdate: (e) => {
      const scale = e.scale / pinchFrom.current;
      if (!pinchPassed(scale)) return;
      pinchFrom.current = e.scale;
      const { lines, set } = useDensity.getState();
      const next = pinchStep(lines, scale);
      if (next === lines) return;
      holdAnchor(e.focalY);
      set(next);
      haptic.select();
      AccessibilityInfo.announceForAccessibility(densityName(next));
    },
    onFinalize: () => hold("pinch", false),
  });
  const gesture = useCompetingGestures(pinch, pick);

  // the cells say where they are; the one the pinch held keeps its place on the screen as the rows around it change
  const Cell = useMemo(() => {
    function Cell({ onLayout, ...props }: ComponentProps<typeof View> & { item: Thread; index: number }) {
      const key = threadKey(props.item);
      useEffect(() => () => void frames.current.delete(key), [key]);
      return (
        <View
          {...props}
          onLayout={(e: LayoutChangeEvent) => {
            onLayout?.(e);
            const { y, height } = e.nativeEvent.layout;
            frames.current.set(key, { y, height });
            const a = anchor.current;
            if (a?.key !== key) return;
            if (Date.now() > a.until) return void (anchor.current = null);
            scrollTo(y - a.viewY);
          }}
        />
      );
    }
    return Cell;
  }, []);

  useEffect(() => stopScroller, []);

  // back to the list's top under the bars, at once: another list's rows start at their first (lib/lists startsAtTop)
  const toTop = useCallback(() => {
    offset.current = -bars.current.top;
    listRef.current?.scrollToOffset({ offset: offset.current, animated: false });
  }, []);
  // a row brought into view, as little as it takes, if it's laid out and not already whole between the bars
  const reveal = useCallback((key: string) => {
    const f = frames.current.get(key);
    if (!f || !height.current) return;
    const v = viewport();
    const y = revealScroll(f, offset.current, v);
    if (y === null) return;
    offset.current = clamp(y);
    listRef.current?.scrollToOffset({ offset: offset.current, animated: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const releaseAnchor = useCallback(() => { anchor.current = null; }, []);
  return { gesture, pick, listRef, scrollEnabled: holds.size === 0, onScroll, onContentSizeChange, Cell, toTop, reveal, releaseAnchor };
}
