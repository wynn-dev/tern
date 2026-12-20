import DateTimePicker from "@react-native-community/datetimepicker";
import Segments, { type SegmentedControlProps } from "@react-native-segmented-control/segmented-control";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useCallback, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  type ColorValue,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { BAR_TEXT_MAX, C, GROUP_RADIUS } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { useSizeClass } from "@/lib/useSizeClass";
import { Button, Group, Row, Sheet, useMoney } from "../native";
import { formatDate, formatMoney, fromPickerDate, pickerDate, splitAmount, type MoneyOptions } from "./format";

export type ThemeInk = {
  dark: boolean;
  label: string;
  secondary: string;
  tertiary: string;
  separator: string;
  surface: string;
  grouped: string;
  accent: string;
  tint: string;
  green: string;
  red: string;
  orange: string;
  indigo: string;
  prior: string;
  track: string;
  fill: string;
};

const LIGHT_INK: ThemeInk = {
  dark: false,
  label: "#000000",
  secondary: "rgba(60, 60, 67, 0.62)",
  tertiary: "rgba(60, 60, 67, 0.34)",
  separator: "rgba(60, 60, 67, 0.16)",
  surface: "#FFFFFF",
  grouped: "#F2F2F7",
  accent: "#111111",
  tint: "#007AFF",
  green: "#1B7A33",
  red: "#C70014",
  orange: "#B84A00",
  indigo: "#5856D6",
  prior: "rgba(60, 60, 67, 0.32)",
  track: "rgba(120, 120, 128, 0.14)",
  fill: "rgba(17, 17, 17, 0.08)",
};

const DARK_INK: ThemeInk = {
  dark: true,
  label: "#FFFFFF",
  secondary: "rgba(235, 235, 245, 0.64)",
  tertiary: "rgba(235, 235, 245, 0.34)",
  separator: "rgba(84, 84, 88, 0.48)",
  surface: "#1C1C1E",
  grouped: "#000000",
  accent: "#F5F5F7",
  tint: "#0A84FF",
  green: "#32D74B",
  red: "#FF5E57",
  orange: "#FFB340",
  indigo: "#5E5CE6",
  prior: "rgba(235, 235, 245, 0.32)",
  track: "rgba(120, 120, 128, 0.28)",
  fill: "rgba(255, 255, 255, 0.10)",
};

export function useThemeInk(): ThemeInk {
  return useColorScheme() === "dark" ? DARK_INK : LIGHT_INK;
}

export const SegmentedControl = Segments as unknown as ComponentType<SegmentedControlProps>;

export function useWideLayout(): boolean {
  return useSizeClass().sizeClass === "regular";
}

export function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.select();
            onAction();
          }}
          hitSlop={8}
          style={({ pressed }) => pressed && styles.pressedOpacity}
        >
          <Text style={styles.linkText} maxFontSizeMultiplier={BAR_TEXT_MAX}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Surface({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.surface, style]}>{children}</View>;
}

export function Hairline({ inset = 18 }: { inset?: number }) {
  return <View style={[styles.hairline, { marginLeft: inset }]} />;
}

export function Meter({
  ratio,
  markerRatio,
  tone = "neutral",
  height = 6,
}: {
  ratio: number;
  markerRatio?: number | null;
  tone?: "neutral" | "positive" | "negative" | "warning";
  height?: number;
}) {
  const ink = useThemeInk();
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const fill =
    tone === "negative"
      ? ink.red
      : tone === "positive"
        ? ink.green
        : tone === "warning"
          ? ink.orange
          : ink.accent;
  const marker =
    markerRatio != null && Number.isFinite(markerRatio)
      ? Math.max(0.02, Math.min(0.98, markerRatio))
      : null;

  return (
    <View style={[styles.meterWrap, { height: height + 6 }]}>
      <View
        style={[
          styles.meterTrack,
          { height, borderRadius: height / 2, backgroundColor: ink.track },
        ]}
      >
        <View
          style={{
            width: `${clamped * 100}%`,
            height,
            borderRadius: height / 2,
            backgroundColor: fill,
          }}
        />
      </View>
      {marker !== null ? (
        <View
          pointerEvents="none"
          style={[
            styles.meterMarker,
            {
              left: `${marker * 100}%`,
              height: height + 6,
              backgroundColor: ink.label,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

/**
 * Faint rounded rectangle control one step off surface.
 * Never uses dark slabs or pill shapes.
 */
export function FilterButton({
  label,
  value,
  icon,
  active,
  onPress,
}: {
  label?: string;
  value: string;
  icon?: SymbolViewProps["name"];
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ? `${label}: ${value}` : value}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      style={({ pressed }) => [
        styles.filterBtn,
        active && styles.filterBtnActive,
        pressed && styles.filterBtnPressed,
      ]}
    >
      {icon ? (
        <SymbolView
          name={icon}
          size={14}
          weight="medium"
          tintColor={active ? C.label : C.secondary}
        />
      ) : null}
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={BAR_TEXT_MAX}
        style={[styles.filterText, active && styles.filterTextActive]}
      >
        {value}
      </Text>
      <SymbolView
        name="chevron.down"
        size={11}
        weight="semibold"
        tintColor={C.tertiary}
      />
    </Pressable>
  );
}

export function FilterStrip({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.filterStrip}
      style={styles.filterScroll}
    >
      {children}
    </ScrollView>
  );
}

export function TabularText({
  children,
  style,
  numberOfLines = 1,
  minimumFontScale = 0.78,
}: {
  children: ReactNode;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  minimumFontScale?: number;
}) {
  return (
    <Text
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit
      minimumFontScale={minimumFontScale}
      style={[styles.tabular, style]}
    >
      {children}
    </Text>
  );
}

export function NoticeRow({
  text,
  tone = "neutral",
  actionLabel,
  onAction,
}: {
  text: string;
  tone?: "neutral" | "warning" | "negative";
  actionLabel?: string;
  onAction?: () => void;
}) {
  const icon: SymbolViewProps["name"] =
    tone === "negative"
      ? "exclamationmark.circle"
      : tone === "warning"
        ? "exclamationmark.triangle"
        : "info.circle";
  const color: ColorValue =
    tone === "negative" ? C.red : tone === "warning" ? C.orange : C.secondary;

  return (
    <View style={styles.noticeRow}>
      <SymbolView name={icon} size={16} weight="medium" tintColor={color} />
      <Text style={[styles.noticeText, tone === "negative" && { color: C.red }]}>
        {text}
      </Text>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.select();
            onAction();
          }}
          hitSlop={8}
          style={({ pressed }) => pressed && styles.pressedOpacity}
        >
          <Text style={styles.linkText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  message,
  actionLabel,
  onAction,
}: {
  icon: SymbolViewProps["name"];
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <Surface style={styles.emptyBox}>
      <SymbolView name={icon} size={28} weight="light" tintColor={C.secondary} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {message ? <Text style={styles.emptyMessage}>{message}</Text> : null}
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.select();
            onAction();
          }}
          style={({ pressed }) => [styles.emptyAction, pressed && styles.pressedOpacity]}
        >
          <Text style={styles.linkText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </Surface>
  );
}

export function InlineLoad({
  error,
  retry,
}: {
  error?: Error | null;
  retry?: () => void;
}) {
  return (
    <Surface style={styles.emptyBox}>
      {error ? (
        <>
          <Text style={styles.emptyTitle}>Couldn’t load</Text>
          <Text style={styles.emptyMessage}>{error.message}</Text>
          {retry ? (
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              style={({ pressed }) => [styles.emptyAction, pressed && styles.pressedOpacity]}
            >
              <Text style={styles.linkText}>Try Again</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <ActivityIndicator />
      )}
    </Surface>
  );
}

export type MenuSpec = {
  title?: string;
  options: { label: string; destructive?: boolean; onPress: () => void }[];
};

export function showMenu({
  title,
  options,
  isSuspended,
}: MenuSpec & { isSuspended?: () => boolean }) {
  if (isSuspended?.()) return false;
  if (Platform.OS === "ios") {
    const destructiveIndex = options.findIndex((o) => o.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        options: [...options.map((o) => o.label), "Cancel"],
        cancelButtonIndex: options.length,
        destructiveButtonIndex: destructiveIndex >= 0 ? destructiveIndex : undefined,
      },
      (index) => {
        if (isSuspended?.()) return;
        const picked = options[index];
        if (picked) picked.onPress();
      },
    );
    return true;
  }
  return false;
}

export function useMenu() {
  const { suspended } = useMoney();
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  return useCallback(
    (spec: MenuSpec) => showMenu({ ...spec, isSuspended: () => suspendedRef.current }),
    [],
  );
}

export type ChoiceItem<T extends string = string> = {
  value: T;
  label: string;
  subtitle?: string;
  section?: string;
};

export function ChoiceSheet<T extends string = string>({
  title,
  items,
  selected,
  multiple,
  allLabel,
  onSelect,
  onClose,
}: {
  title: string;
  items: ChoiceItem<T>[];
  selected: T[];
  multiple?: boolean;
  allLabel?: string;
  onSelect: (next: T[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<T[]>(selected);
  const sections = new Map<string, ChoiceItem<T>[]>();
  for (const item of items) {
    const key = item.section ?? "";
    const list = sections.get(key) ?? [];
    list.push(item);
    sections.set(key, list);
  }

  const toggle = (value: T) => {
    haptic.select();
    if (!multiple) {
      onSelect([value]);
      onClose();
      return;
    }
    setDraft((prev) =>
      prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value],
    );
  };

  return (
    <Sheet
      title={title}
      onClose={onClose}
      onSave={
        multiple
          ? () => {
              onSelect(draft);
              onClose();
            }
          : undefined
      }
      saveLabel={multiple ? "Apply" : undefined}
    >
      {multiple && allLabel ? (
        <Group>
          <Row
            title={allLabel}
            onPress={() => {
              haptic.select();
              setDraft([]);
            }}
          >
            {draft.length === 0 ? (
              <SymbolView name="checkmark" size={16} weight="semibold" tintColor={C.tint} />
            ) : null}
          </Row>
        </Group>
      ) : null}
      {[...sections.entries()].map(([section, groupItems]) => (
        <Group key={section || "default"} title={section || undefined}>
          {groupItems.map((item) => {
            const isSelected = (multiple ? draft : selected).includes(item.value);
            return (
              <Pressable
                key={item.value}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                onPress={() => toggle(item.value)}
                style={({ pressed }) => [
                  styles.choiceRow,
                  pressed && { backgroundColor: C.selected },
                ]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.choiceLabel}>{item.label}</Text>
                  {item.subtitle ? (
                    <Text style={styles.choiceSub}>{item.subtitle}</Text>
                  ) : null}
                </View>
                {isSelected ? (
                  <SymbolView
                    name="checkmark"
                    size={16}
                    weight="semibold"
                    tintColor={C.tint}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </Group>
      ))}
    </Sheet>
  );
}

export function DateRangeSheet<P extends string>({
  title = "Date Range",
  presets,
  activePreset,
  from,
  to,
  onSelectPreset,
  onSelectCustom,
  onClose,
}: {
  title?: string;
  presets: { value: P; label: string }[];
  activePreset: P | "custom";
  from: string;
  to: string;
  onSelectPreset: (preset: P) => void;
  onSelectCustom: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const [fromDate, setFromDate] = useState<Date>(() => pickerDate(from));
  const [toDate, setToDate] = useState<Date>(() => pickerDate(to));
  const [editing, setEditing] = useState<"from" | "to" | null>(
    activePreset === "custom" ? "from" : null,
  );

  const applyCustom = () => {
    const start = fromDate <= toDate ? fromDate : toDate;
    const end = fromDate <= toDate ? toDate : fromDate;
    onSelectCustom(fromPickerDate(start), fromPickerDate(end));
    onClose();
  };

  return (
    <Sheet title={title} onClose={onClose}>
      <Group>
        {presets.map((preset) => {
          const isSelected = activePreset === preset.value;
          return (
            <Pressable
              key={preset.value}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => {
                haptic.select();
                if (preset.value === "custom") {
                  setEditing("from");
                  return;
                }
                onSelectPreset(preset.value);
                onClose();
              }}
              style={({ pressed }) => [
                styles.choiceRow,
                pressed && { backgroundColor: C.selected },
              ]}
            >
              <Text style={[styles.choiceLabel, { flex: 1 }]}>{preset.label}</Text>
              {isSelected ? (
                <SymbolView
                  name="checkmark"
                  size={16}
                  weight="semibold"
                  tintColor={C.tint}
                />
              ) : null}
            </Pressable>
          );
        })}
      </Group>

      <Group title="Custom Range">
        <Pressable
          accessibilityRole="button"
          onPress={() => setEditing(editing === "from" ? null : "from")}
          style={({ pressed }) => [
            styles.choiceRow,
            pressed && { backgroundColor: C.selected },
          ]}
        >
          <Text style={[styles.choiceLabel, { flex: 1 }]}>Start</Text>
          <Text style={[styles.choiceValue, editing === "from" && { color: C.tint }]}>
            {formatDate(fromPickerDate(fromDate))}
          </Text>
        </Pressable>
        {editing === "from" ? (
          <View style={styles.pickerWrap}>
            <DateTimePicker
              value={fromDate}
              mode="date"
              display="inline"
              onValueChange={(_, d) => {
                setFromDate(d);
              }}
            />
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={() => setEditing(editing === "to" ? null : "to")}
          style={({ pressed }) => [
            styles.choiceRow,
            pressed && { backgroundColor: C.selected },
          ]}
        >
          <Text style={[styles.choiceLabel, { flex: 1 }]}>End</Text>
          <Text style={[styles.choiceValue, editing === "to" && { color: C.tint }]}>
            {formatDate(fromPickerDate(toDate))}
          </Text>
        </Pressable>
        {editing === "to" ? (
          <View style={styles.pickerWrap}>
            <DateTimePicker
              value={toDate}
              mode="date"
              display="inline"
              onValueChange={(_, d) => {
                setToDate(d);
              }}
            />
          </View>
        ) : null}
        <Button title="Apply Custom Range" onPress={applyCustom} />
      </Group>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Money's iPhone type: one large figure per page, a plain sentence under it,
// title-case section titles and full-bleed rows (no boxed panels, no caps labels).
// ---------------------------------------------------------------------------

/**
 * The page's focal amount: large tabular figure with its cents set smaller, so the
 * whole number reads at a glance and the exact value stays one look away.
 */
export function Figure({
  amount,
  currency,
  options,
  text,
  size = 44,
  color,
  accessibilityLabel,
}: {
  amount?: number;
  currency: string;
  options?: MoneyOptions;
  /** Preformatted text (e.g. "—") instead of an amount. */
  text?: string;
  size?: number;
  color?: ColorValue;
  accessibilityLabel?: string;
}) {
  const full = text ?? formatMoney(amount ?? 0, currency, options);
  const [whole, fraction, suffix] = text ? [text, "", ""] : splitAmount(full, currency);
  const small = Math.round(size * 0.56);
  return (
    <Text
      accessibilityLabel={accessibilityLabel ?? full}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.6}
      style={[
        styles.figure,
        { fontSize: size, lineHeight: Math.round(size * 1.14), letterSpacing: size >= 34 ? -1.1 : -0.5 },
        color != null && { color },
      ]}
    >
      {whole}
      {fraction ? (
        <Text style={[styles.figureFraction, { fontSize: small, letterSpacing: -0.2 }]}>{fraction}</Text>
      ) : null}
      {suffix}
    </Text>
  );
}

/** One plain-language line under a figure. Colour only when it carries meaning. */
export function Lede({
  children,
  tone,
  numberOfLines = 2,
}: {
  children: ReactNode;
  tone?: "good" | "warn" | "bad";
  numberOfLines?: number;
}) {
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[
        styles.lede,
        tone === "good" && { color: C.green },
        tone === "warn" && { color: C.orange },
        tone === "bad" && { color: C.red },
      ]}
    >
      {children}
    </Text>
  );
}

/** Small secondary line above a figure ("Spent in December"). Sentence case, never caps. */
export function Overline({ children }: { children: ReactNode }) {
  return (
    <Text numberOfLines={1} style={styles.overline}>
      {children}
    </Text>
  );
}

/** Section title: 20 pt semibold, title case. A tap target only when the whole section drills in. */
export function SectionTitle({
  title,
  detail,
  onPress,
}: {
  title: string;
  detail?: string;
  onPress?: () => void;
}) {
  const body = (
    <>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.sectionTitleText}>
        {title}
      </Text>
      {detail ? (
        <Text numberOfLines={1} style={styles.sectionDetail}>
          {detail}
        </Text>
      ) : null}
      {onPress ? (
        <SymbolView name="chevron.right" size={13} weight="bold" tintColor={C.tertiary} />
      ) : null}
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        haptic.select();
        onPress();
      }}
      hitSlop={6}
      style={({ pressed }) => [styles.sectionTitleRow, pressed && styles.pressedOpacity]}
    >
      {body}
    </Pressable>
  ) : (
    <View style={styles.sectionTitleRow}>{body}</View>
  );
}

/** A plain full-bleed list: rows separated by hairlines, no box, no fill. */
export function List({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const items = Array.isArray(children) ? children.flat().filter(Boolean) : [children].filter(Boolean);
  return (
    <View style={style}>
      {items.map((child, index) => (
        <View key={(child as { key?: string | null })?.key ?? index}>
          {index > 0 ? <View style={styles.listLine} /> : null}
          {child}
        </View>
      ))}
    </View>
  );
}

/** A list row: title over an optional detail, an amount on the right, chevron when it drills in. */
export function ListRow({
  title,
  detail,
  detailTone,
  amount,
  amountTone,
  trailing,
  leading,
  onPress,
  onLongPress,
  disabled,
  muted,
  selected,
  accessibilityLabel,
  accessibilityHint,
  children,
}: {
  title: string;
  detail?: string;
  detailTone?: "good" | "warn" | "bad";
  amount?: string;
  amountTone?: "good" | "warn" | "bad" | "muted";
  trailing?: ReactNode;
  leading?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  muted?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  children?: ReactNode;
}) {
  const toneColor = (tone?: "good" | "warn" | "bad" | "muted") =>
    tone === "good" ? C.green : tone === "warn" ? C.orange : tone === "bad" ? C.red : tone === "muted" ? C.secondary : undefined;
  const body = (
    <>
      <View style={styles.listRowMain}>
        {leading}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={styles.listRowTop}>
            <Text numberOfLines={1} style={[styles.listTitle, muted && { color: C.secondary }]}>
              {title}
            </Text>
            {amount ? (
              <Text
                numberOfLines={1}
                style={[styles.listAmount, toneColor(amountTone) != null && { color: toneColor(amountTone) }]}
              >
                {amount}
              </Text>
            ) : null}
            {trailing}
          </View>
          {detail ? (
            <Text
              numberOfLines={2}
              style={[styles.listDetail, toneColor(detailTone) != null && { color: toneColor(detailTone) }]}
            >
              {detail}
            </Text>
          ) : null}
          {children}
        </View>
        {onPress ? (
          <SymbolView name="chevron.right" size={12} weight="semibold" tintColor={C.tertiary} />
        ) : null}
      </View>
    </>
  );
  if (!onPress && !onLongPress) {
    return (
      <View accessible accessibilityLabel={accessibilityLabel} style={styles.listRow}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={
        onPress
          ? () => {
              haptic.select();
              onPress();
            }
          : undefined
      }
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.listRow,
        (pressed || selected) && styles.listRowPressed,
        disabled && { opacity: 0.45 },
      ]}
    >
      {body}
    </Pressable>
  );
}

/** Keeps unfolded content in one readable column instead of a dashboard grid. */
export function Column({ children, gap = 28 }: { children: ReactNode; gap?: number }) {
  return <View style={[styles.column, { gap }]}>{children}</View>;
}

const styles = StyleSheet.create({
  figure: {
    color: C.label,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  figureFraction: {
    fontWeight: "600",
    color: C.secondary,
  },
  lede: {
    fontSize: 15,
    lineHeight: 20,
    color: C.secondary,
  },
  overline: {
    fontSize: 15,
    fontWeight: "500",
    color: C.secondary,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 30,
  },
  sectionTitleText: {
    fontSize: 20,
    fontWeight: "600",
    letterSpacing: -0.3,
    color: C.label,
    flexShrink: 1,
  },
  sectionDetail: {
    flex: 1,
    fontSize: 15,
    color: C.secondary,
    textAlign: "right",
  },
  listLine: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: C.separator,
  },
  listRow: {
    paddingVertical: 11,
    minHeight: 52,
    justifyContent: "center",
  },
  listRowPressed: {
    backgroundColor: C.selected,
    marginHorizontal: -16,
    paddingHorizontal: 16,
  },
  listRowMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  listRowTop: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 12,
  },
  listTitle: {
    flex: 1,
    fontSize: 17,
    color: C.label,
  },
  listAmount: {
    fontSize: 17,
    color: C.label,
    fontVariant: ["tabular-nums"],
    textAlign: "right",
    flexShrink: 0,
    maxWidth: "62%",
  },
  listDetail: {
    fontSize: 15,
    lineHeight: 20,
    color: C.secondary,
  },
  column: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    gap: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: C.secondary,
  },
  linkText: {
    fontSize: 15,
    fontWeight: "500",
    color: C.tint,
  },
  pressedOpacity: { opacity: 0.45 },
  surface: {
    backgroundColor: C.cell,
    borderRadius: GROUP_RADIUS,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: C.separator,
  },
  meterWrap: {
    justifyContent: "center",
    position: "relative",
  },
  meterTrack: {
    width: "100%",
    overflow: "hidden",
  },
  meterMarker: {
    position: "absolute",
    width: 2,
    borderRadius: 1,
    marginLeft: -1,
    opacity: 0.85,
  },
  filterScroll: {
    marginHorizontal: -16,
  },
  filterStrip: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: "center",
  },
  filterBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: C.cell,
  },
  filterBtnActive: {
    backgroundColor: C.selected,
  },
  filterBtnPressed: {
    opacity: 0.65,
  },
  filterText: {
    fontSize: 15,
    fontWeight: "500",
    color: C.secondary,
  },
  filterTextActive: {
    color: C.label,
    fontWeight: "600",
  },
  tabular: {
    fontVariant: ["tabular-nums"],
  },
  noticeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  noticeText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: C.secondary,
  },
  emptyBox: {
    paddingHorizontal: 24,
    paddingVertical: 28,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: C.label,
    textAlign: "center",
  },
  emptyMessage: {
    fontSize: 15,
    lineHeight: 20,
    color: C.secondary,
    textAlign: "center",
  },
  emptyAction: {
    marginTop: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  choiceRow: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  choiceLabel: {
    fontSize: 17,
    color: C.label,
  },
  choiceSub: {
    fontSize: 14,
    color: C.secondary,
  },
  choiceValue: {
    fontSize: 17,
    color: C.secondary,
    fontVariant: ["tabular-nums"],
  },
  pickerWrap: {
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
});
