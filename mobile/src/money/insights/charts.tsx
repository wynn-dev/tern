import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { support } from "../design";
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderHandlers,
  type LayoutChangeEvent,
  type PressableProps,
} from "react-native";
import Svg, {
  Circle,
  Line,
  Path,
  Rect,
  Text as SvgText,
} from "react-native-svg";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import {
  addDays,
  formatDate,
  formatMoney,
  formatMonthShort,
} from "./format";
import { renewalDayWeight, spendingPaceDomain, type Renewal } from "./logic";
import type { SpendingByDay, Subscriptions } from "./types";
import { useThemeInk } from "./ui";

const compactMoney = (cents: number, currency: string) =>
  formatMoney(cents, currency, { compact: true });

function niceMax(value: number): number {
  if (value <= 0) return 100;
  const pow = 10 ** Math.floor(Math.log10(value));
  const scaled = value / pow;
  if (scaled <= 1.2) return 1.2 * pow;
  if (scaled <= 1.5) return 1.5 * pow;
  if (scaled <= 2) return 2 * pow;
  if (scaled <= 2.5) return 2.5 * pow;
  if (scaled <= 3) return 3 * pow;
  if (scaled <= 4) return 4 * pow;
  if (scaled <= 5) return 5 * pow;
  if (scaled <= 6) return 6 * pow;
  if (scaled <= 8) return 8 * pow;
  return 10 * pow;
}

function polylinePath(points: { x: number; y: number }[]): string {
  if (!points.length) return "";
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
}

function useMeasuredWidth(initial = 320): [number, (e: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(initial);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w > 0) setWidth((prev) => (prev === w ? prev : w));
  }, []);
  return [width, onLayout];
}

function useScrubResponder({
  count,
  padLeft,
  plotWidth,
  onIndex,
  onEnd,
}: {
  count: number;
  padLeft: number;
  plotWidth: number;
  onIndex: (index: number, tap?: boolean) => void;
  onEnd?: () => void;
}) {
  const lastRef = useRef<number | null>(null);
  const paramsRef = useRef({ count, padLeft, plotWidth, onIndex, onEnd });
  paramsRef.current = { count, padLeft, plotWidth, onIndex, onEnd };

  const resolve = useCallback((x: number, force = false, tap = false) => {
    const { count: n, padLeft: left, plotWidth: pw, onIndex: emit } = paramsRef.current;
    if (n <= 0 || pw <= 0) return;
    const ratio = Math.max(0, Math.min(1, (x - left) / pw));
    const idx = n === 1 ? 0 : Math.round(ratio * (n - 1));
    if (force || lastRef.current !== idx) {
      lastRef.current = idx;
      haptic.select();
      emit(idx, tap);
    }
  }, []);

  const responder = useMemo(
    () =>
      PanResponder.create({
        // Never steal touch-down from vertical ScrollView momentum scrolling.
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy) * 1.25,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          lastRef.current = null;
          resolve(e.nativeEvent.locationX);
        },
        onPanResponderMove: (e) => {
          resolve(e.nativeEvent.locationX);
        },
        onPanResponderRelease: () => {
          lastRef.current = null;
          paramsRef.current.onEnd?.();
        },
        onPanResponderTerminate: () => {
          lastRef.current = null;
          paramsRef.current.onEnd?.();
        },
      }),
    [resolve],
  );

  const onPress = useCallback(
    (e: { nativeEvent: { locationX: number } }) => {
      resolve(e.nativeEvent.locationX, true, true);
    },
    [resolve],
  );

  return { panHandlers: responder.panHandlers, onPress };
}

// The drag handlers sit on a View around the Pressable: Pressable puts its own
// responder handlers over any passed to it, and once it holds a touch the
// responder system offers the moves only to its ancestors.
function ScrubArea({
  panHandlers,
  ...rest
}: PressableProps & { panHandlers: GestureResponderHandlers }) {
  return (
    <View {...panHandlers}>
      <Pressable {...rest} />
    </View>
  );
}

// A tap pins a point and a second tap on it clears; a drag scrubs and the
// reading stays where the finger lifts. VoiceOver swipes up and down to step.
function pickIndex(onChange: (index: number | null) => void, active: number | null) {
  return (index: number, tap?: boolean) =>
    onChange(tap && index === active ? null : index);
}

function scrubProps(
  label: string,
  count: number,
  active: number | null,
  onChange: (index: number | null) => void,
  describe: (index: number) => string,
) {
  // A shorter report can arrive with a later point still selected.
  const current = active !== null && active < count ? active : count - 1;
  return {
    accessible: true,
    accessibilityRole: "adjustable" as const,
    accessibilityLabel: label,
    accessibilityValue: { text: count > 0 ? describe(current) : "" },
    accessibilityActions: [{ name: "increment" }, { name: "decrement" }],
    onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
      if (count <= 0) return;
      if (event.nativeEvent.actionName === "increment") onChange(Math.min(count - 1, current + 1));
      if (event.nativeEvent.actionName === "decrement") onChange(Math.max(0, current - 1));
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Spending Pace Chart (Home)
// ---------------------------------------------------------------------------

export function SpendingPaceChart({
  data,
  currency,
  goalAmount,
  activeDay,
  onActiveDayChange,
  height = 172,
}: {
  data: SpendingByDay;
  currency: string;
  goalAmount?: number | null;
  activeDay: number | null;
  onActiveDayChange: (day: number | null) => void;
  height?: number;
}) {
  const ink = useThemeInk();
  const [width, onLayout] = useMeasuredWidth();

  // Full-bleed, no axes or gridlines: the figure above the chart carries the value.
  const padLeft = 2;
  const padRight = 2;
  const padTop = 14;
  const padBottom = 22;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);
  const baseY = padTop + plotH;

  const domain = useMemo(() => spendingPaceDomain(data), [data]);
  const totalDays = domain.monthDays;
  const maxScrubDay = Math.max(1, domain.currentDays.length);

  const { minVal, maxVal, currentPts, priorPts } = useMemo(() => {
    let rawMin = 0;
    let rawMax = goalAmount && goalAmount > 0 ? goalAmount : 0;
    for (const v of domain.currentDays) {
      rawMin = Math.min(rawMin, v);
      rawMax = Math.max(rawMax, v);
    }
    for (const v of domain.previousDays) {
      rawMin = Math.min(rawMin, v);
      rawMax = Math.max(rawMax, v);
    }
    const minV = rawMin < 0 ? rawMin * 1.08 : 0;
    const maxV = rawMax > 0 ? rawMax * 1.04 : rawMin < 0 ? 0 : 100;
    const span = maxV - minV || 100;
    const xAt = (i: number) =>
      totalDays <= 1 ? padLeft : padLeft + (i / (totalDays - 1)) * plotW;
    const yAt = (v: number) => baseY - ((v - minV) / span) * plotH;

    const cPts = domain.currentDays.map((v, i) => ({ x: xAt(i), y: yAt(v), index: i }));
    const pPts = domain.previousDays.map((v, i) => ({ x: xAt(i), y: yAt(v), index: i }));
    return { minVal: minV, maxVal: maxV, currentPts: cPts, priorPts: pPts };
  }, [domain, goalAmount, totalDays, plotW, plotH, baseY]);

  const responder = useScrubResponder({
    count: totalDays,
    padLeft,
    plotWidth: plotW,
    onIndex: (idx) => onActiveDayChange(Math.min(maxScrubDay, idx + 1)),
    // Like Stocks: lifting the finger returns the figure to today.
    onEnd: () => onActiveDayChange(null),
  });

  const span = maxVal - minVal || 100;
  const xAt = (i: number) =>
    totalDays <= 1 ? padLeft : padLeft + (i / (totalDays - 1)) * plotW;
  const yAt = (v: number) => baseY - ((v - minVal) / span) * plotH;
  const zeroY = yAt(0);

  const activeIdx =
    activeDay !== null
      ? Math.max(0, Math.min(maxScrubDay - 1, activeDay - 1))
      : null;
  const activeX = activeIdx !== null ? xAt(activeIdx) : null;
  const activeCurrent = activeIdx !== null ? domain.currentDays[activeIdx] : undefined;
  const activePrevious = activeIdx !== null ? domain.previousDays[activeIdx] : undefined;
  const lastCurrentPt = currentPts[currentPts.length - 1] ?? null;

  // The gap between this month and last, up to the day shown: red where this month is ahead, green where behind.
  // Scrubbing fills it in day by day, so the comparison the sentence above states is drawn as you move.
  const gapTo = Math.min(activeIdx ?? currentPts.length - 1, priorPts.length - 1);
  const gap = useMemo(() => {
    let over = "";
    let under = "";
    for (let i = 0; i < gapTo; i++) {
      const c0 = currentPts[i], c1 = currentPts[i + 1], p0 = priorPts[i], p1 = priorPts[i + 1];
      if (!c0 || !c1 || !p0 || !p1) break;
      const quad = `M${c0.x},${c0.y}L${c1.x},${c1.y}L${p1.x},${p1.y}L${p0.x},${p0.y}Z`;
      // Smaller y is more spending.
      if (c0.y + c1.y < p0.y + p1.y - 0.5) over += quad;
      else if (c0.y + c1.y > p0.y + p1.y + 0.5) under += quad;
    }
    return { over, under };
  }, [currentPts, priorPts, gapTo]);

  const goalY =
    goalAmount && goalAmount > 0 && goalAmount <= maxVal
      ? yAt(goalAmount)
      : null;

  const firstLabel = formatDate(domain.startDate);
  const lastLabel = formatDate(domain.endDate);

  return (
    <ScrubArea
      panHandlers={responder.panHandlers}
      onLayout={onLayout}
      onPress={(e) => {
        // A tap pins a day; a second tap returns to today.
        if (activeDay !== null) onActiveDayChange(null);
        else responder.onPress(e);
      }}
      accessibilityRole="adjustable"
      accessibilityLabel="Spending by day"
      accessibilityValue={{
        text:
          activeCurrent !== undefined && activeIdx !== null
            ? `${formatDate(addDays(domain.startDate, activeIdx))}: ${formatMoney(activeCurrent, currency)}`
            : lastCurrentPt
              ? formatMoney(domain.currentDays[domain.currentDays.length - 1] ?? 0, currency)
              : "",
      }}
      onAccessibilityAction={(event) => {
        const current = activeDay ?? maxScrubDay;
        if (event.nativeEvent.actionName === "increment") onActiveDayChange(Math.min(maxScrubDay, current + 1));
        if (event.nativeEvent.actionName === "decrement") onActiveDayChange(Math.max(1, current - 1));
      }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      style={[styles.chartBox, { height }]}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Line
          x1={padLeft}
          y1={zeroY}
          x2={padLeft + plotW}
          y2={zeroY}
          stroke={ink.separator}
          strokeWidth={1}
        />

        {goalY !== null && goalAmount ? (
          <>
            <Line
              x1={padLeft}
              y1={goalY}
              x2={padLeft + plotW}
              y2={goalY}
              stroke={ink.secondary}
              strokeWidth={1}
              strokeDasharray="2 4"
            />
            <SvgText
              x={padLeft + plotW}
              y={Math.max(padTop - 2, goalY - 5)}
              fontSize={11}
              fontWeight="500"
              textAnchor="end"
              fill={ink.secondary}
            >
              Goal {compactMoney(goalAmount, currency)}
            </SvgText>
          </>
        ) : null}

        {gap.over ? <Path d={gap.over} fill={ink.red} fillOpacity={ink.dark ? 0.24 : 0.14} /> : null}
        {gap.under ? <Path d={gap.under} fill={ink.green} fillOpacity={ink.dark ? 0.24 : 0.14} /> : null}

        {priorPts.length > 1 ? (
          <Path
            d={polylinePath(activeIdx !== null ? priorPts.slice(0, activeIdx + 1) : priorPts)}
            fill="none"
            stroke={ink.prior}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
        {priorPts.length > 1 && activeIdx !== null && activeIdx < priorPts.length - 1 ? (
          <Path
            d={polylinePath(priorPts.slice(activeIdx))}
            fill="none"
            stroke={ink.prior}
            strokeOpacity={0.3}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {currentPts.length > 1 ? (
          <Path
            d={polylinePath(
              activeIdx !== null ? currentPts.slice(0, activeIdx + 1) : currentPts,
            )}
            fill="none"
            stroke={ink.accent}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : currentPts.length === 1 ? (
          <Circle cx={currentPts[0].x} cy={currentPts[0].y} r={3.5} fill={ink.accent} />
        ) : null}
        {currentPts.length > 1 && activeIdx !== null ? (
          <Path
            d={polylinePath(currentPts.slice(activeIdx))}
            fill="none"
            stroke={ink.accent}
            strokeOpacity={0.3}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {activeX !== null ? (
          <>
            <Line
              x1={activeX}
              y1={padTop - 8}
              x2={activeX}
              y2={baseY}
              stroke={ink.tertiary}
              strokeWidth={1}
            />
            {activePrevious !== undefined ? (
              <Circle
                cx={activeX}
                cy={yAt(activePrevious)}
                r={4}
                fill={ink.dark ? "#000000" : "#FFFFFF"}
                stroke={ink.prior}
                strokeWidth={2}
              />
            ) : null}
            {activeCurrent !== undefined ? (
              <>
                <Circle cx={activeX} cy={yAt(activeCurrent)} r={10} fill={ink.accent} opacity={0.14} />
                <Circle cx={activeX} cy={yAt(activeCurrent)} r={4.5} fill={ink.accent} />
              </>
            ) : null}
          </>
        ) : null}

        <SvgText x={padLeft} y={height - 4} fontSize={12} fill={ink.secondary}>
          {firstLabel}
        </SvgText>
        {totalDays > 1 ? (
          <SvgText
            x={padLeft + plotW}
            y={height - 4}
            fontSize={12}
            textAnchor="end"
            fill={ink.secondary}
          >
            {lastLabel}
          </SvgText>
        ) : null}
      </Svg>
    </ScrubArea>
  );
}

// ---------------------------------------------------------------------------
// 2. Net Worth Sparkline (Home)
// ---------------------------------------------------------------------------

export function NetWorthSparkline({
  points,
  positive,
  height = 54,
}: {
  points: { date: string; value: number }[];
  positive: boolean;
  height?: number;
}) {
  const ink = useThemeInk();
  const [width, onLayout] = useMeasuredWidth(160);
  const stroke = positive ? ink.green : ink.red;

  const { line } = useMemo(() => {
    if (points.length < 2) return { line: "" };
    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const padY = 6;
    const plotH = Math.max(8, height - padY * 2);
    const coords = points.map((p, i) => ({
      x: (i / (points.length - 1)) * width,
      y: padY + plotH - ((p.value - min) / span) * plotH,
    }));
    return { line: polylinePath(coords) };
  }, [points, width, height]);

  if (points.length < 2) return null;

  return (
    <View onLayout={onLayout} style={[styles.chartBox, { height }]} accessible={false}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 3. Net Worth Trend Chart (Reports)
// ---------------------------------------------------------------------------

export function NetWorthTrendChart({
  points,
  currency,
  activeIndex,
  onActiveIndexChange,
  height = 180,
}: {
  points: { date: string; value: number }[];
  currency: string;
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
  height?: number;
}) {
  const ink = useThemeInk();
  const [width, onLayout] = useMeasuredWidth();

  // Full-bleed line, no axes: the figure above carries the value.
  const padLeft = 4;
  const padRight = 4;
  const padTop = 10;
  const padBottom = 22;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);
  const baseY = padTop + plotH;

  const coords = useMemo(() => {
    if (!points.length) return [];
    const values = points.map((p) => p.value);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const pad = Math.max(Math.abs(rawMax - rawMin) * 0.08, 100);
    const lo = rawMin - pad;
    const span = rawMax + pad - lo || 1;
    return points.map((p, i) => ({
      x: points.length <= 1 ? padLeft : padLeft + (i / (points.length - 1)) * plotW,
      y: baseY - ((p.value - lo) / span) * plotH,
    }));
  }, [points, plotW, plotH, baseY]);

  const responder = useScrubResponder({
    count: points.length,
    padLeft,
    plotWidth: plotW,
    onIndex: pickIndex(onActiveIndexChange, activeIndex),
  });

  const activePt = activeIndex !== null ? coords[activeIndex] : null;
  const first = points[0];
  const last = points[points.length - 1];

  return (
    <ScrubArea
      panHandlers={responder.panHandlers}
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...scrubProps("Net worth over time", points.length, activeIndex, onActiveIndexChange, (i) =>
        `${formatDate(points[i].date)}: ${formatMoney(points[i].value, currency)}`,
      )}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        {coords.length > 1 ? (
          activePt && activeIndex !== null ? (
            <>
              <Path
                d={polylinePath(coords.slice(activeIndex))}
                fill="none"
                stroke={ink.accent}
                strokeOpacity={0.25}
                strokeWidth={2.25}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Path
                d={polylinePath(coords.slice(0, activeIndex + 1))}
                fill="none"
                stroke={ink.accent}
                strokeWidth={2.25}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : (
            <Path
              d={polylinePath(coords)}
              fill="none"
              stroke={ink.accent}
              strokeWidth={2.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )
        ) : coords.length === 1 ? (
          <Circle cx={coords[0].x} cy={coords[0].y} r={4} fill={ink.accent} />
        ) : null}

        {activePt ? (
          <>
            <Line
              x1={activePt.x}
              y1={padTop}
              x2={activePt.x}
              y2={baseY}
              stroke={ink.tertiary}
              strokeWidth={1}
            />
            <Circle
              cx={activePt.x}
              cy={activePt.y}
              r={4.5}
              fill={ink.accent}
              stroke={ink.surface}
              strokeWidth={2}
            />
          </>
        ) : null}

        {first ? (
          <SvgText x={padLeft} y={height - 4} fontSize={12} fill={ink.secondary}>
            {formatDate(first.date)}
          </SvgText>
        ) : null}
        {last && points.length > 1 ? (
          <SvgText
            x={padLeft + plotW}
            y={height - 4}
            fontSize={12}
            textAnchor="end"
            fill={ink.secondary}
          >
            {formatDate(last.date)}
          </SvgText>
        ) : null}
      </Svg>
    </ScrubArea>
  );
}

// ---------------------------------------------------------------------------
// 4. Horizontal Comparison Bars (Spending Report)
// ---------------------------------------------------------------------------

export type ComparisonBarRow = {
  id: string;
  label: string;
  amount: number;
  prior: number | null;
  subtitle?: string;
  onPress?: () => void;
};

export function ComparisonBars({
  rows,
  currency,
}: {
  rows: ComparisonBarRow[];
  currency: string;
}) {
  const ink = useThemeInk();
  const { maxPos, maxNeg } = useMemo(() => {
    let pos = 0;
    let neg = 0;
    for (const r of rows) {
      if (r.amount > 0) pos = Math.max(pos, r.amount);
      if (r.amount < 0) neg = Math.max(neg, -r.amount);
      if (r.prior !== null && r.prior > 0) pos = Math.max(pos, r.prior);
      if (r.prior !== null && r.prior < 0) neg = Math.max(neg, -r.prior);
    }
    return { maxPos: pos || 1, maxNeg: neg };
  }, [rows]);

  const hasNeg = maxNeg > 0;
  const negShare = hasNeg ? Math.max(0.18, Math.min(0.42, maxNeg / (maxNeg + maxPos))) : 0;
  const posShare = 1 - negShare;

  return (
    <View>
      {rows.map((row, idx) => {
        const isRefund = row.amount < 0;
        const barFraction = isRefund
          ? (-row.amount / (maxNeg || 1)) * negShare
          : (row.amount / maxPos) * posShare;
        const priorPos =
          row.prior !== null
            ? row.prior >= 0
              ? negShare + (row.prior / maxPos) * posShare
              : negShare - (-row.prior / (maxNeg || 1)) * negShare
            : null;

        const body = (
          <View style={styles.barRow}>
            <View style={styles.barTop}>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={styles.barLabel}>
                  {row.label}
                </Text>
                {row.subtitle ? (
                  <Text numberOfLines={1} style={styles.barSub}>
                    {row.subtitle}
                  </Text>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                style={[styles.barAmount, isRefund && { color: ink.green }]}
              >
                {formatMoney(row.amount, currency)}
              </Text>
            </View>
            <View style={[styles.barTrack, { backgroundColor: ink.track }]}>
              {hasNeg ? (
                <View
                  style={[
                    styles.barZero,
                    { left: `${negShare * 100}%`, backgroundColor: ink.tertiary },
                  ]}
                />
              ) : null}
              <View
                style={[
                  styles.barFill,
                  isRefund
                    ? {
                        left: `${(negShare - barFraction) * 100}%`,
                        width: `${Math.max(1.5, barFraction * 100)}%`,
                        backgroundColor: ink.green,
                      }
                    : {
                        left: `${negShare * 100}%`,
                        width: `${Math.max(row.amount === 0 ? 0 : 1.5, barFraction * 100)}%`,
                        backgroundColor: ink.accent,
                      },
                ]}
              />
              {priorPos !== null ? (
                <View
                  style={[
                    styles.barPriorTick,
                    {
                      left: `${Math.max(0.5, Math.min(99.5, priorPos * 100))}%`,
                      backgroundColor: ink.secondary,
                    },
                  ]}
                />
              ) : null}
            </View>
          </View>
        );

        return (
          <View key={row.id}>
            {idx > 0 ? <View style={styles.rowDivider} /> : null}
            {row.onPress ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptic.select();
                  row.onPress?.();
                }}
                style={({ pressed }) => pressed && { backgroundColor: C.selected }}
              >
                {body}
              </Pressable>
            ) : (
              body
            )}
          </View>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 5. Grouped Columns Chart (Income & Expenses)
// ---------------------------------------------------------------------------

export function GroupedColumnsChart({
  months,
  currency,
  activeIndex,
  onActiveIndexChange,
  height = 172,
}: {
  months: { month: string; income: number; expenses: number }[];
  currency: string;
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
  height?: number;
}) {
  const ink = useThemeInk();
  const [width, onLayout] = useMeasuredWidth();

  const padLeft = 4;
  const padRight = 4;
  const padTop = 12;
  const padBottom = 24;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);
  const baseY = padTop + plotH;

  const maxV = useMemo(() => {
    let raw = 0;
    for (const m of months) raw = Math.max(raw, m.income, m.expenses);
    return niceMax(raw);
  }, [months]);

  const responder = useScrubResponder({
    count: months.length,
    padLeft,
    plotWidth: plotW,
    onIndex: pickIndex(onActiveIndexChange, activeIndex),
  });

  const slotW = months.length ? plotW / months.length : plotW;
  const barW = Math.max(4, Math.min(18, slotW * 0.32));
  const gap = Math.max(2, Math.min(4, slotW * 0.08));
  const step = Math.max(1, Math.ceil(months.length / 6));

  return (
    <ScrubArea
      panHandlers={responder.panHandlers}
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...scrubProps("Income and expenses by month", months.length, activeIndex, onActiveIndexChange, (i) =>
        `${formatMonthShort(months[i].month)}: income ${formatMoney(months[i].income, currency)}, expenses ${formatMoney(months[i].expenses, currency)}`,
      )}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Line
          x1={padLeft}
          y1={baseY}
          x2={padLeft + plotW}
          y2={baseY}
          stroke={ink.separator}
          strokeWidth={1}
        />

        {months.map((m, i) => {
          const cx = padLeft + slotW * (i + 0.5);
          const incH = (Math.max(0, m.income) / maxV) * plotH;
          const expH = (Math.max(0, m.expenses) / maxV) * plotH;
          const dimmed = activeIndex !== null && activeIndex !== i;
          return (
            <Fragment key={m.month}>
              {activeIndex === i ? (
                <Rect
                  x={padLeft + slotW * i + 2}
                  y={padTop}
                  width={Math.max(2, slotW - 4)}
                  height={plotH}
                  rx={6}
                  fill={ink.fill}
                />
              ) : null}
              <Rect
                x={cx - gap / 2 - barW}
                y={baseY - incH}
                width={barW}
                height={Math.max(incH > 0 ? 2 : 0, incH)}
                rx={2.5}
                fill={ink.green}
                opacity={dimmed ? 0.3 : 1}
              />
              <Rect
                x={cx + gap / 2}
                y={baseY - expH}
                width={barW}
                height={Math.max(expH > 0 ? 2 : 0, expH)}
                rx={2.5}
                fill={ink.accent}
                opacity={dimmed ? 0.3 : 1}
              />
              {i % step === 0 || i === months.length - 1 ? (
                <SvgText
                  x={cx}
                  y={height - 4}
                  fontSize={12}
                  textAnchor="middle"
                  fill={activeIndex === i ? ink.label : ink.secondary}
                >
                  {formatMonthShort(m.month)}
                </SvgText>
              ) : null}
            </Fragment>
          );
        })}
      </Svg>
    </ScrubArea>
  );
}

// ---------------------------------------------------------------------------
// 6. Diverging Bars Chart (Cash Flow)
// ---------------------------------------------------------------------------

export function DivergingBarsChart({
  months,
  currency,
  activeIndex,
  onActiveIndexChange,
  height = 172,
}: {
  months: { month: string; net: number }[];
  currency: string;
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
  height?: number;
}) {
  const ink = useThemeInk();
  const [width, onLayout] = useMeasuredWidth();

  const padLeft = 4;
  const padRight = 4;
  const padTop = 14;
  const padBottom = 24;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);

  const { maxAbs, zeroY } = useMemo(() => {
    let pos = 0;
    let neg = 0;
    for (const m of months) {
      if (m.net > 0) pos = Math.max(pos, m.net);
      if (m.net < 0) neg = Math.max(neg, -m.net);
    }
    const maxP = niceMax(Math.max(pos, neg, 100));
    const ratio = pos === 0 && neg === 0 ? 0.5 : pos / (pos + neg || 1);
    const clampedRatio = Math.max(0.25, Math.min(0.75, ratio));
    return {
      maxAbs: maxP,
      zeroY: padTop + plotH * clampedRatio,
    };
  }, [months, plotH]);

  const posH = zeroY - padTop;
  const negH = padTop + plotH - zeroY;

  const responder = useScrubResponder({
    count: months.length,
    padLeft,
    plotWidth: plotW,
    onIndex: pickIndex(onActiveIndexChange, activeIndex),
  });

  const slotW = months.length ? plotW / months.length : plotW;
  const barW = Math.max(6, Math.min(24, slotW * 0.56));
  const step = Math.max(1, Math.ceil(months.length / 6));

  return (
    <ScrubArea
      panHandlers={responder.panHandlers}
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...scrubProps("Net cash flow by month", months.length, activeIndex, onActiveIndexChange, (i) =>
        `${formatMonthShort(months[i].month)}: ${formatMoney(months[i].net, currency, { signed: true })}`,
      )}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Line
          x1={padLeft}
          y1={zeroY}
          x2={padLeft + plotW}
          y2={zeroY}
          stroke={ink.separator}
          strokeWidth={1}
        />
        {months.map((m, i) => {
          const cx = padLeft + slotW * (i + 0.5);
          const isPos = m.net >= 0;
          const h = isPos
            ? (m.net / maxAbs) * posH
            : (-m.net / maxAbs) * negH;
          const y = isPos ? zeroY - h : zeroY;
          const dimmed = activeIndex !== null && activeIndex !== i;
          return (
            <Fragment key={m.month}>
              {activeIndex === i ? (
                <Rect
                  x={padLeft + slotW * i + 2}
                  y={padTop}
                  width={Math.max(2, slotW - 4)}
                  height={plotH}
                  rx={6}
                  fill={ink.fill}
                />
              ) : null}
              <Rect
                x={cx - barW / 2}
                y={y}
                width={barW}
                height={Math.max(m.net === 0 ? 0 : 2, h)}
                rx={3}
                fill={isPos ? ink.green : ink.red}
                opacity={dimmed ? 0.3 : 1}
              />
              {i % step === 0 || i === months.length - 1 ? (
                <SvgText
                  x={cx}
                  y={height - 4}
                  fontSize={12}
                  textAnchor="middle"
                  fill={activeIndex === i ? ink.label : ink.secondary}
                >
                  {formatMonthShort(m.month)}
                </SvgText>
              ) : null}
            </Fragment>
          );
        })}
      </Svg>
    </ScrubArea>
  );
}

// ---------------------------------------------------------------------------
// 7. Budget 12-Month History Bars (Budget Inspector)
// ---------------------------------------------------------------------------

export function HistoryBarsChart({
  history,
  currency,
  selectedMonth,
  onSelectMonth,
  height = 148,
}: {
  history: { month: string; spent: number }[];
  currency: string;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  height?: number;
}) {
  const ink = useThemeInk();
  const [width, onLayout] = useMeasuredWidth();

  const padLeft = 4;
  const padRight = 4;
  const padTop = 18;
  const padBottom = 26;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(36, height - padTop - padBottom);

  const { maxPos, maxNeg, zeroY } = useMemo(() => {
    let pos = 0;
    let neg = 0;
    for (const h of history) {
      if (h.spent > 0) pos = Math.max(pos, h.spent);
      if (h.spent < 0) neg = Math.max(neg, -h.spent);
    }
    const maxP = niceMax(Math.max(pos, 100));
    const hasNeg = neg > 0;
    const negRatio = hasNeg ? Math.max(0.2, Math.min(0.35, neg / (pos + neg))) : 0;
    return {
      maxPos: maxP,
      maxNeg: hasNeg ? niceMax(neg) : 0,
      zeroY: padTop + plotH * (1 - negRatio),
    };
  }, [history, plotH]);

  const selectedIndex = history.findIndex((h) => h.month === selectedMonth);
  const posH = zeroY - padTop;
  const negH = padTop + plotH - zeroY;
  const slotW = history.length ? plotW / history.length : plotW;
  const barW = Math.max(6, Math.min(18, slotW * 0.56));

  const responder = useScrubResponder({
    count: history.length,
    padLeft,
    plotWidth: plotW,
    onIndex: (i) => {
      const m = history[i];
      if (m) onSelectMonth(m.month);
    },
  });

  return (
    <ScrubArea
      panHandlers={responder.panHandlers}
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Line
          x1={padLeft}
          y1={zeroY}
          x2={padLeft + plotW}
          y2={zeroY}
          stroke={ink.separator}
          strokeWidth={1}
        />
        {history.map((h, i) => {
          const cx = padLeft + slotW * (i + 0.5);
          const isSelected = h.month === selectedMonth;
          const isCredit = h.spent < 0;
          const barH = isCredit
            ? maxNeg > 0
              ? (-h.spent / maxNeg) * negH
              : 0
            : (h.spent / maxPos) * posH;
          const y = isCredit ? zeroY : zeroY - barH;
          return (
            <Fragment key={h.month}>
              <Rect
                x={cx - barW / 2}
                y={y}
                width={barW}
                height={Math.max(h.spent === 0 ? 1.5 : 2, barH)}
                rx={Math.min(4, barW / 2)}
                fill={
                  isCredit
                    ? ink.green
                    : isSelected
                      ? ink.accent
                      : ink.prior
                }
              />
              {isSelected || ((i === 0 || i === history.length - 1) && Math.abs(i - selectedIndex) > 2) ? (
                <SvgText
                  x={Math.min(Math.max(cx, padLeft + 14), padLeft + plotW - 14)}
                  y={height - 6}
                  fontSize={12}
                  fontWeight={isSelected ? "600" : "400"}
                  textAnchor="middle"
                  fill={isSelected ? ink.label : ink.secondary}
                >
                  {formatMonthShort(h.month)}
                </SvgText>
              ) : null}
            </Fragment>
          );
        })}
      </Svg>
    </ScrubArea>
  );
}

// ---------------------------------------------------------------------------
// 8. 5-Week Renewal Calendar Strip (Subscriptions)
// ---------------------------------------------------------------------------

export function RenewalStripChart({
  data,
  days,
  selectedDate,
  onSelectDate,
}: {
  data: Subscriptions;
  days: { date: string; isToday: boolean; items: Renewal[] }[];
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}) {
  const ink = useThemeInk();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const weights = useMemo(
    () => days.map((d) => renewalDayWeight(data, d.items)),
    [data, days],
  );
  const maxWeight = Math.max(...weights, 1);

  useEffect(() => {
    if (!selectedDate) return;
    const idx = days.findIndex((d) => d.date === selectedDate);
    if (idx >= 0) {
      const targetX = Math.max(0, idx * 36 - 108);
      scrollRef.current?.scrollTo({ x: targetX, animated: true });
    }
  }, [selectedDate, days]);

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.stripContent}
    >
      {days.map((day, idx) => {
        const w = weights[idx];
        const hasItems = day.items.length > 0;
        const barH = hasItems ? Math.max(10, Math.round((w / maxWeight) * 60)) : 2;
        const isSelected = selectedDate === day.date;
        const dayNum = Number(day.date.slice(8, 10));
        const showMonthTag = idx === 0 || dayNum === 1;

        return (
          <Pressable
            key={day.date}
            accessibilityRole="button"
            accessibilityLabel={`${formatDate(day.date)}, ${day.items.length} renewals`}
            accessibilityState={{ selected: isSelected }}
            onPress={() => {
              haptic.select();
              onSelectDate(isSelected ? null : day.date);
            }}
            hitSlop={{ top: 8, bottom: 8 }}
            style={styles.stripDay}
          >
            {/* the month starts where its first day's number does, so the first one lines up with the page margin */}
            <View style={styles.stripMonthSlot}>
              {showMonthTag ? (
                <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={styles.stripMonthTag}>
                  {formatMonthShort(day.date)}
                </Text>
              ) : null}
            </View>
            <View style={styles.stripBarArea}>
              <View
                style={[
                  styles.stripBar,
                  {
                    height: barH,
                    backgroundColor: isSelected
                      ? ink.tint
                      : hasItems
                        ? ink.accent
                        : ink.track,
                  },
                ]}
              />
            </View>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
              style={[
                styles.stripDayNum,
                day.isToday && styles.stripTodayNum,
                isSelected && { color: ink.tint, fontWeight: "700" },
              ]}
            >
              {dayNum}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chartBox: {
    width: "100%",
    minWidth: 0,
    overflow: "hidden",
    position: "relative",
  },
  barRow: {
    paddingHorizontal: 20,
    paddingVertical: 11,
    gap: 8,
  },
  barTop: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
  },
  barLabel: {
    fontSize: 17,
    fontWeight: "400",
    color: C.label,
  },
  barSub: {
    fontSize: 15,
    color: support,
    marginTop: 1,
  },
  barAmount: {
    fontSize: 17,
    fontWeight: "400",
    color: C.label,
    fontVariant: ["tabular-nums"],
  },
  barTrack: {
    height: 4,
    borderRadius: 2,
    position: "relative",
    overflow: "visible",
  },
  barFill: {
    position: "absolute",
    top: 0,
    height: 4,
    borderRadius: 2,
  },
  barZero: {
    position: "absolute",
    top: -2,
    bottom: -2,
    width: 1,
  },
  barPriorTick: {
    position: "absolute",
    top: -3,
    bottom: -3,
    width: 2,
    borderRadius: 1,
    marginLeft: -1,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 20,
    backgroundColor: C.separator,
  },
  stripContent: {
    // the first day's number on the page margin (MARGIN 20, less the 10 between a day's edge and a two-digit number)
    paddingHorizontal: 10,
    paddingTop: 22,
    paddingBottom: 8,
  },
  stripDay: {
    width: 36,
    alignItems: "center",
  },
  stripMonthSlot: {
    alignSelf: "stretch",
    height: 16,
  },
  stripMonthTag: {
    position: "absolute",
    left: 10,
    width: 64,
    fontSize: 12,
    fontWeight: "600",
    color: C.label,
  },
  stripBarArea: {
    height: 64,
    justifyContent: "flex-end",
    alignItems: "center",
    marginTop: 4,
    marginBottom: 8,
  },
  stripBar: {
    width: 8,
    borderRadius: 4,
  },
  stripDayNum: {
    fontSize: 13,
    color: support,
    fontVariant: ["tabular-nums"],
  },
  stripTodayNum: {
    color: C.label,
    fontWeight: "700",
  },
});
