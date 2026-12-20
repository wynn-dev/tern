import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from "react-native-svg";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import {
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

function areaPath(
  points: { x: number; y: number }[],
  baselineY: number,
): string {
  if (!points.length) return "";
  const first = points[0];
  const last = points[points.length - 1];
  return `${polylinePath(points)} L${last.x.toFixed(1)},${baselineY.toFixed(1)} L${first.x.toFixed(1)},${baselineY.toFixed(1)} Z`;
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
  onIndex: (index: number) => void;
  onEnd?: () => void;
}) {
  const lastRef = useRef<number | null>(null);
  const paramsRef = useRef({ count, padLeft, plotWidth, onIndex, onEnd });
  paramsRef.current = { count, padLeft, plotWidth, onIndex, onEnd };

  const resolve = useCallback((x: number, force = false) => {
    const { count: n, padLeft: left, plotWidth: pw, onIndex: emit } = paramsRef.current;
    if (n <= 0 || pw <= 0) return;
    const ratio = Math.max(0, Math.min(1, (x - left) / pw));
    const idx = n === 1 ? 0 : Math.round(ratio * (n - 1));
    if (force || lastRef.current !== idx) {
      lastRef.current = idx;
      haptic.select();
      emit(idx);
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
      resolve(e.nativeEvent.locationX, true);
    },
    [resolve],
  );

  return { panHandlers: responder.panHandlers, onPress };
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

  const padLeft = 4;
  const padRight = 56;
  const padTop = 12;
  const padBottom = 24;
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
    const minV = rawMin < 0 ? -niceMax(-rawMin) : 0;
    const maxV = rawMax > 0 ? niceMax(rawMax) : rawMin < 0 ? 0 : 100;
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

  const goalY =
    goalAmount && goalAmount > 0 && goalAmount <= maxVal
      ? yAt(goalAmount)
      : null;

  const firstLabel = formatDate(domain.startDate);
  const midLabel = formatDate(domain.midDate);
  const lastLabel = formatDate(domain.endDate);
  const yTicks = minVal < 0 ? [0, 0.5, 1] : [0.5, 1];

  return (
    <Pressable
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...responder.panHandlers}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <LinearGradient id="paceFill" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={ink.accent} stopOpacity={ink.dark ? 0.16 : 0.1} />
            <Stop offset="100%" stopColor={ink.accent} stopOpacity={0} />
          </LinearGradient>
        </Defs>

        {[0, 0.5, 1].map((t) => {
          const y = baseY - t * plotH;
          return (
            <Line
              key={t}
              x1={padLeft}
              y1={y}
              x2={padLeft + plotW}
              y2={y}
              stroke={ink.separator}
              strokeWidth={t === 0 ? 1 : StyleSheet.hairlineWidth}
            />
          );
        })}

        {yTicks.map((t) => {
          const y = baseY - t * plotH;
          const val = Math.round(minVal + span * t);
          return (
            <SvgText
              key={`y-${t}`}
              x={padLeft + plotW + 6}
              y={y + 4}
              fontSize={11}
              fill={ink.secondary}
            >
              {compactMoney(val, currency)}
            </SvgText>
          );
        })}

        {minVal < 0 && maxVal > 0 ? (
          <Line
            x1={padLeft}
            y1={zeroY}
            x2={padLeft + plotW}
            y2={zeroY}
            stroke={ink.tertiary}
            strokeWidth={1}
          />
        ) : null}

        {goalY !== null && goalAmount ? (
          <>
            <Line
              x1={padLeft}
              y1={goalY}
              x2={padLeft + plotW}
              y2={goalY}
              stroke={ink.tint}
              strokeWidth={1.25}
              strokeDasharray="4 4"
              opacity={0.75}
            />
            <SvgText
              x={padLeft + 4}
              y={Math.max(padTop + 10, goalY - 5)}
              fontSize={10}
              fontWeight="600"
              fill={ink.tint}
            >
              Goal {compactMoney(goalAmount, currency)}
            </SvgText>
          </>
        ) : null}

        {priorPts.length > 1 ? (
          <Path
            d={polylinePath(priorPts)}
            fill="none"
            stroke={ink.prior}
            strokeWidth={1.5}
            strokeDasharray="4 4"
          />
        ) : null}

        {currentPts.length > 1 ? (
          <Path d={areaPath(currentPts, zeroY)} fill="url(#paceFill)" />
        ) : null}
        {currentPts.length > 1 ? (
          <Path
            d={polylinePath(currentPts)}
            fill="none"
            stroke={ink.accent}
            strokeWidth={2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : currentPts.length === 1 ? (
          <Circle cx={currentPts[0].x} cy={currentPts[0].y} r={3.5} fill={ink.accent} />
        ) : null}

        {lastCurrentPt && activeIdx === null ? (
          <Circle
            cx={lastCurrentPt.x}
            cy={lastCurrentPt.y}
            r={3.5}
            fill={ink.accent}
          />
        ) : null}

        {activeX !== null ? (
          <>
            <Line
              x1={activeX}
              y1={padTop}
              x2={activeX}
              y2={baseY}
              stroke={ink.tertiary}
              strokeWidth={1}
            />
            {activePrevious !== undefined ? (
              <Circle
                cx={activeX}
                cy={yAt(activePrevious)}
                r={3.5}
                fill={ink.surface}
                stroke={ink.secondary}
                strokeWidth={1.75}
              />
            ) : null}
            {activeCurrent !== undefined ? (
              <Circle
                cx={activeX}
                cy={yAt(activeCurrent)}
                r={4.5}
                fill={ink.accent}
                stroke={ink.surface}
                strokeWidth={2}
              />
            ) : null}
          </>
        ) : null}

        <SvgText x={padLeft} y={height - 4} fontSize={11} fill={ink.secondary}>
          {firstLabel}
        </SvgText>
        {totalDays > 6 ? (
          <SvgText
            x={padLeft + plotW / 2}
            y={height - 4}
            fontSize={11}
            textAnchor="middle"
            fill={ink.secondary}
          >
            {midLabel}
          </SvgText>
        ) : null}
        {totalDays > 1 ? (
          <SvgText
            x={padLeft + plotW}
            y={height - 4}
            fontSize={11}
            textAnchor="end"
            fill={ink.secondary}
          >
            {lastLabel}
          </SvgText>
        ) : null}
      </Svg>
    </Pressable>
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

  const { line, area } = useMemo(() => {
    if (points.length < 2) return { line: "", area: "" };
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
    return {
      line: polylinePath(coords),
      area: areaPath(coords, height),
    };
  }, [points, width, height]);

  if (points.length < 2) return null;

  return (
    <View onLayout={onLayout} style={[styles.chartBox, { height }]}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="nwSpark" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={stroke} stopOpacity={ink.dark ? 0.22 : 0.14} />
            <Stop offset="100%" stopColor={stroke} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Path d={area} fill="url(#nwSpark)" />
        <Path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth={2}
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
  height = 196,
}: {
  points: { date: string; value: number }[];
  currency: string;
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
  height?: number;
}) {
  const ink = useThemeInk();
  const [width, onLayout] = useMeasuredWidth();

  const padLeft = 4;
  const padRight = 58;
  const padTop = 14;
  const padBottom = 24;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);
  const baseY = padTop + plotH;

  const { minV, maxV, coords } = useMemo(() => {
    if (!points.length) return { minV: 0, maxV: 100, coords: [] };
    const values = points.map((p) => p.value);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const pad = Math.max(Math.abs(rawMax - rawMin) * 0.12, Math.abs(rawMax) * 0.03, 100);
    const lo = rawMin - pad;
    const hi = rawMax + pad;
    const span = hi - lo || 1;
    const pts = points.map((p, i) => ({
      x: points.length <= 1 ? padLeft : padLeft + (i / (points.length - 1)) * plotW,
      y: baseY - ((p.value - lo) / span) * plotH,
    }));
    return { minV: lo, maxV: hi, coords: pts };
  }, [points, plotW, plotH, baseY]);

  const responder = useScrubResponder({
    count: points.length,
    padLeft,
    plotWidth: plotW,
    onIndex: (i) => onActiveIndexChange(i),
  });

  const activePt = activeIndex !== null ? coords[activeIndex] : null;
  const first = points[0];
  const mid = points[Math.floor(points.length / 2)];
  const last = points[points.length - 1];

  return (
    <Pressable
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...responder.panHandlers}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <LinearGradient id="nwTrend" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={ink.accent} stopOpacity={ink.dark ? 0.18 : 0.1} />
            <Stop offset="100%" stopColor={ink.accent} stopOpacity={0} />
          </LinearGradient>
        </Defs>

        {[0, 0.5, 1].map((t) => {
          const y = baseY - t * plotH;
          const val = Math.round(minV + (maxV - minV) * t);
          return (
            <Line
              key={t}
              x1={padLeft}
              y1={y}
              x2={padLeft + plotW}
              y2={y}
              stroke={ink.separator}
              strokeWidth={t === 0 ? 1 : StyleSheet.hairlineWidth}
            />
          );
        })}

        {[0, 0.5, 1].map((t) => {
          const y = baseY - t * plotH;
          const val = Math.round(minV + (maxV - minV) * t);
          return (
            <SvgText
              key={`lbl-${t}`}
              x={padLeft + plotW + 6}
              y={y + 4}
              fontSize={11}
              fill={ink.secondary}
            >
              {compactMoney(val, currency)}
            </SvgText>
          );
        })}

        {coords.length > 1 ? (
          <>
            <Path d={areaPath(coords, baseY)} fill="url(#nwTrend)" />
            <Path
              d={polylinePath(coords)}
              fill="none"
              stroke={ink.accent}
              strokeWidth={2.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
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
          <SvgText x={padLeft} y={height - 4} fontSize={11} fill={ink.secondary}>
            {formatDate(first.date)}
          </SvgText>
        ) : null}
        {mid && points.length > 4 ? (
          <SvgText
            x={padLeft + plotW / 2}
            y={height - 4}
            fontSize={11}
            textAnchor="middle"
            fill={ink.secondary}
          >
            {formatDate(mid.date)}
          </SvgText>
        ) : null}
        {last && points.length > 1 ? (
          <SvgText
            x={padLeft + plotW}
            y={height - 4}
            fontSize={11}
            textAnchor="end"
            fill={ink.secondary}
          >
            {formatDate(last.date)}
          </SvgText>
        ) : null}
      </Svg>
    </Pressable>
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
  height = 188,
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
  const padRight = 56;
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
    onIndex: (i) => onActiveIndexChange(i),
  });

  const slotW = months.length ? plotW / months.length : plotW;
  const barW = Math.max(4, Math.min(18, slotW * 0.32));
  const gap = Math.max(2, Math.min(4, slotW * 0.08));
  const step = Math.max(1, Math.ceil(months.length / 6));

  return (
    <Pressable
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...responder.panHandlers}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        {[0, 0.5, 1].map((t) => {
          const y = baseY - t * plotH;
          return (
            <Line
              key={t}
              x1={padLeft}
              y1={y}
              x2={padLeft + plotW}
              y2={y}
              stroke={ink.separator}
              strokeWidth={t === 0 ? 1 : StyleSheet.hairlineWidth}
            />
          );
        })}
        {[0.5, 1].map((t) => {
          const y = baseY - t * plotH;
          return (
            <SvgText
              key={`y-${t}`}
              x={padLeft + plotW + 6}
              y={y + 4}
              fontSize={11}
              fill={ink.secondary}
            >
              {compactMoney(Math.round(maxV * t), currency)}
            </SvgText>
          );
        })}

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
                  fontSize={10}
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
    </Pressable>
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
  height = 188,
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
  const padRight = 56;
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
    onIndex: (i) => onActiveIndexChange(i),
  });

  const slotW = months.length ? plotW / months.length : plotW;
  const barW = Math.max(6, Math.min(24, slotW * 0.56));
  const step = Math.max(1, Math.ceil(months.length / 6));

  return (
    <Pressable
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...responder.panHandlers}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Line
          x1={padLeft}
          y1={zeroY}
          x2={padLeft + plotW}
          y2={zeroY}
          stroke={ink.tertiary}
          strokeWidth={1}
        />
        <SvgText
          x={padLeft + plotW + 6}
          y={padTop + 6}
          fontSize={11}
          fill={ink.secondary}
        >
          +{compactMoney(maxAbs, currency)}
        </SvgText>
        <SvgText
          x={padLeft + plotW + 6}
          y={zeroY + 4}
          fontSize={11}
          fill={ink.secondary}
        >
          0
        </SvgText>
        <SvgText
          x={padLeft + plotW + 6}
          y={padTop + plotH}
          fontSize={11}
          fill={ink.secondary}
        >
          −{compactMoney(maxAbs, currency)}
        </SvgText>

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
                  fontSize={10}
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
    </Pressable>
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
  height = 136,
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
  const padRight = 52;
  const padTop = 10;
  const padBottom = 22;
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

  const posH = zeroY - padTop;
  const negH = padTop + plotH - zeroY;
  const slotW = history.length ? plotW / history.length : plotW;
  const barW = Math.max(6, Math.min(20, slotW * 0.62));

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
    <Pressable
      onLayout={onLayout}
      onPress={responder.onPress}
      style={[styles.chartBox, { height }]}
      {...responder.panHandlers}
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
        <SvgText
          x={padLeft + plotW + 6}
          y={padTop + 6}
          fontSize={10}
          fill={ink.secondary}
        >
          {compactMoney(maxPos, currency)}
        </SvgText>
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
                rx={2.5}
                fill={
                  isCredit
                    ? ink.green
                    : isSelected
                      ? ink.accent
                      : ink.prior
                }
              />
              {i === 0 || i === Math.floor(history.length / 2) || i === history.length - 1 ? (
                <SvgText
                  x={cx}
                  y={height - 4}
                  fontSize={10}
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
    </Pressable>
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
      const targetX = Math.max(0, idx * 36 - 72);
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
        const barH = hasItems ? Math.max(8, Math.round((w / maxWeight) * 34)) : 3;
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
            style={[
              styles.stripDay,
              isSelected && { backgroundColor: C.selected },
            ]}
          >
            <Text style={styles.stripMonthTag}>
              {showMonthTag ? formatMonthShort(day.date) : " "}
            </Text>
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
              style={[
                styles.stripDayNum,
                day.isToday && styles.stripTodayNum,
                isSelected && { color: C.label, fontWeight: "700" },
              ]}
            >
              {dayNum}
            </Text>
            <View
              style={[
                styles.stripDot,
                day.isToday && { backgroundColor: ink.tint },
              ]}
            />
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
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 8,
  },
  barTop: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
  },
  barLabel: {
    fontSize: 16,
    fontWeight: "500",
    color: C.label,
  },
  barSub: {
    fontSize: 13,
    color: C.secondary,
    marginTop: 1,
  },
  barAmount: {
    fontSize: 16,
    fontWeight: "600",
    color: C.label,
    fontVariant: ["tabular-nums"],
  },
  barTrack: {
    height: 7,
    borderRadius: 3.5,
    position: "relative",
    overflow: "visible",
  },
  barFill: {
    position: "absolute",
    top: 0,
    height: 7,
    borderRadius: 3.5,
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
    marginLeft: 18,
    backgroundColor: C.separator,
  },
  stripContent: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 2,
  },
  stripDay: {
    width: 34,
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 10,
    borderCurve: "continuous",
  },
  stripMonthTag: {
    fontSize: 10,
    fontWeight: "600",
    color: C.secondary,
    height: 14,
  },
  stripBarArea: {
    height: 38,
    justifyContent: "flex-end",
    alignItems: "center",
    marginVertical: 4,
  },
  stripBar: {
    width: 8,
    borderRadius: 4,
  },
  stripDayNum: {
    fontSize: 12,
    color: C.secondary,
    fontVariant: ["tabular-nums"],
  },
  stripTodayNum: {
    color: C.tint,
    fontWeight: "700",
  },
  stripDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    marginTop: 3,
    backgroundColor: "transparent",
  },
});
