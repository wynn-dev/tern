import DateTimePicker from "@react-native-community/datetimepicker";
import Segments, {
  type SegmentedControlProps,
} from "@react-native-segmented-control/segmented-control";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import {
  useCallback,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
} from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  type TextInputInstance,
  type ColorValue,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { BAR_TEXT_MAX, C, GROUP_RADIUS } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { useSizeClass } from "@/lib/useSizeClass";
import { Figure, tone as tone_, MARGIN, support } from "../design";
import { Button, Group, Row, Sheet, useMoney } from "../native";
import { formatDate, fromPickerDate, pickerDate } from "./format";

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
  prior: "rgba(60, 60, 67, 0.42)",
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
  prior: "rgba(235, 235, 245, 0.56)",
  track: "rgba(120, 120, 128, 0.28)",
  fill: "rgba(255, 255, 255, 0.10)",
};

export function useThemeInk(): ThemeInk {
  return useColorScheme() === "dark" ? DARK_INK : LIGHT_INK;
}

export const SegmentedControl =
  Segments as unknown as ComponentType<SegmentedControlProps>;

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
      <Text
        style={[styles.noticeText, tone === "negative" && { color: C.red }]}
      >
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
    <View style={styles.emptyBox}>
      <SymbolView
        name={icon}
        size={34}
        weight="light"
        tintColor={C.secondary}
      />
      <Text style={styles.emptyTitle}>{title}</Text>
      {message ? <Text style={styles.emptyMessage}>{message}</Text> : null}
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.select();
            onAction();
          }}
          style={({ pressed }) => [
            styles.emptyAction,
            pressed && styles.pressedOpacity,
          ]}
        >
          <Text style={styles.linkText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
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
    <View style={styles.emptyBox}>
      {error ? (
        <>
          <Text style={styles.emptyTitle}>Couldn’t load</Text>
          <Text style={styles.emptyMessage}>{error.message}</Text>
          {retry ? (
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              style={({ pressed }) => [
                styles.emptyAction,
                pressed && styles.pressedOpacity,
              ]}
            >
              <Text style={styles.linkText}>Try Again</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <ActivityIndicator />
      )}
    </View>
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
        destructiveButtonIndex:
          destructiveIndex >= 0 ? destructiveIndex : undefined,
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
    (spec: MenuSpec) =>
      showMenu({ ...spec, isSuspended: () => suspendedRef.current }),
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
              <SymbolView
                name="checkmark"
                size={16}
                weight="semibold"
                tintColor={C.tint}
              />
            ) : null}
          </Row>
        </Group>
      ) : null}
      {[...sections.entries()].map(([section, groupItems]) => (
        <Group key={section || "default"} title={section || undefined}>
          {groupItems.map((item) => {
            const isSelected = (multiple ? draft : selected).includes(
              item.value,
            );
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
              <Text style={[styles.choiceLabel, { flex: 1 }]}>
                {preset.label}
              </Text>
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
          <Text
            style={[
              styles.choiceValue,
              editing === "from" && { color: C.tint },
            ]}
          >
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
          <Text
            style={[styles.choiceValue, editing === "to" && { color: C.tint }]}
          >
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
        tone === "good" && { color: tone_.positive },
        tone === "warn" && { color: tone_.warning },
        tone === "bad" && { color: tone_.negative },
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

/**
 * A page's lead: what the figure is, the figure, one sentence. While a chart pins a point, `onClear` shows a link
 * back to the whole view.
 */
export function Lead({
  overline,
  figure,
  currency,
  figureColor,
  sentence,
  sentenceTone,
  clearLabel = "Whole Period",
  clearHint = "Show the whole period",
  onClear,
}: {
  overline: string;
  figure: string;
  currency: string;
  figureColor?: ColorValue;
  sentence?: ReactNode;
  sentenceTone?: "good" | "warn" | "bad";
  clearLabel?: string;
  clearHint?: string;
  onClear?: () => void;
}) {
  return (
    <View style={styles.lead}>
      <View style={styles.overlineRow}>
        <Overline>{overline}</Overline>
        {onClear ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={clearHint}
            hitSlop={10}
            onPress={() => {
              haptic.select();
              onClear();
            }}
          >
            <Text style={styles.clear}>{clearLabel}</Text>
          </Pressable>
        ) : null}
      </View>
      <Figure text={figure} currency={currency} color={figureColor} />
      {sentence ? <Lede tone={sentenceTone}>{sentence}</Lede> : null}
    </View>
  );
}

/**
 * A form sheet's lead, amount first: an optional caption or name above, the amount as a big figure you type into,
 * its currency (a picker when `onCurrencyPress` is given) and one live line under it.
 */
export function AmountLead({
  top,
  value,
  onChangeText,
  currency,
  onCurrencyPress,
  line,
  lineTone,
  autoFocus,
  inputRef,
}: {
  top?: ReactNode;
  value: string;
  onChangeText: (text: string) => void;
  currency: string;
  onCurrencyPress?: () => void;
  line?: string | null;
  lineTone?: "good" | "warn" | "bad";
  autoFocus?: boolean;
  inputRef?: Ref<TextInputInstance>;
}) {
  const code = (
    <Text style={styles.amountCurrency} maxFontSizeMultiplier={1.3}>
      {currency}
    </Text>
  );
  return (
    <View style={styles.amountLead}>
      {typeof top === "string" ? <Overline>{top}</Overline> : top}
      <View style={styles.amountRow}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={`Amount in ${currency}`}
          value={value}
          onChangeText={onChangeText}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={C.tertiary}
          selectionColor={C.tint}
          autoFocus={autoFocus}
          maxFontSizeMultiplier={1.3}
          style={[
            styles.amountInput,
            { fontSize: Math.max(28, Math.min(52, Math.round((52 * 8) / Math.max(8, value.length + 1)))) },
          ]}
        />
        {onCurrencyPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Currency, ${currency}`}
            accessibilityHint="Choose the currency"
            hitSlop={10}
            onPress={onCurrencyPress}
            style={({ pressed }) => [styles.amountPicker, pressed && { opacity: 0.5 }]}
          >
            {code}
            <SymbolView name="chevron.up.chevron.down" size={13} weight="semibold" tintColor={support} />
          </Pressable>
        ) : (
          code
        )}
      </View>
      <Text
        style={[styles.amountLine, lineTone ? { color: tone_[lineTone === "good" ? "positive" : lineTone === "warn" ? "warning" : "negative"] } : null]}
        maxFontSizeMultiplier={1.6}
      >
        {line || " "}
      </Text>
    </View>
  );
}

/** Keeps unfolded content in one readable column instead of a dashboard grid. */
// Plain body for a Sheet opened with `list`: systemBackground, no inset boxes,
// so a sheet reads like the page it came from.
export function SheetBody({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      style={styles.sheetBody}
      contentContainerStyle={styles.sheetBodyContent}
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function Column({
  children,
  gap = 28,
}: {
  children: ReactNode;
  gap?: number;
}) {
  return <View style={[styles.column, { gap }]}>{children}</View>;
}

const styles = StyleSheet.create({
  amountLead: { alignItems: "center", gap: 4, paddingHorizontal: MARGIN, paddingTop: 12, paddingBottom: 16 },
  amountRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  amountInput: {
    color: C.label,
    fontSize: 52,
    letterSpacing: -1.2,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    minWidth: 40,
    flexShrink: 1,
    padding: 0,
  },
  amountPicker: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6 },
  amountCurrency: { fontSize: 22, fontWeight: "500", color: support },
  amountLine: { fontSize: 15, color: support, fontVariant: ["tabular-nums"], textAlign: "center" },
  sheetBody: { flex: 1, backgroundColor: C.bg },
  sheetBodyContent: { paddingTop: 12, paddingBottom: 52 },
  lede: {
    fontSize: 15,
    lineHeight: 20,
    color: support,
  },
  lead: { paddingHorizontal: MARGIN, paddingTop: 2, gap: 2 },
  overlineRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 },
  clear: { fontSize: 15, color: C.tint },
  overline: {
    fontSize: 15,
    fontWeight: "500",
    color: support,
  },
  column: {
    width: "100%",
    maxWidth: 680,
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
    color: support,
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
    color: support,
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
    paddingHorizontal: MARGIN,
    paddingVertical: 12,
  },
  noticeText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: support,
  },
  emptyBox: {
    paddingHorizontal: 32,
    paddingVertical: 48,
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
    color: support,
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
    color: support,
  },
  choiceValue: {
    fontSize: 17,
    color: support,
    fontVariant: ["tabular-nums"],
  },
  pickerWrap: {
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
});
