import { SymbolView, type SymbolViewProps } from "expo-symbols";
// UIKit's own context menu, the one Mail's rows use: the row lifts under a finger held on it and its actions open beside it
import { NativeLinkPreview, NativeLinkPreviewAction } from "expo-router/build/link/preview/native";
import { Children, Fragment, isValidElement, useState, type ReactNode, type Ref } from "react";
import { DynamicColorIOS, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputInstance, type TextInputProps, type ColorValue, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { AccountDot } from "@/components/AccountDot";
import { C } from "@/components/theme";
import { shapeAt } from "@/lib/accountMark";
import { haptic } from "@/lib/haptics";
import { digits } from "./data";

/**
 * Money's look on iPhone, shared by every section: quiet ground (the system background, not grey with white boxes), one
 * figure a step above the text where a page has one (never larger than Mail's subject line by much), plain lists with hairlines inset to the text, section titles that are links, and
 * colour only where it means something (money in, overspent). Insights and the ledger screens both build from here.
 */

/**
 * Supporting text (a row's second line, a figure's caption): darker than the system's secondary label, which reads too
 * faint under amounts in sunlight, and still clearly a step below the label.
 */
export const support = DynamicColorIOS({ light: "#5B5B62", dark: "#AEAEB6" });

/** Colour that carries meaning, each tuned to read as text on both grounds (the system green is too light to read). */
export const tone = {
  positive: DynamicColorIOS({ light: "#1B7A33", dark: "#32D74B" }),
  negative: DynamicColorIOS({ light: "#C70014", dark: "#FF6961" }),
  warning: DynamicColorIOS({ light: "#B84A00", dark: "#FFB340" }),
  neutral: C.label,
  quiet: support,
} as const;
export type Tone = keyof typeof tone;
/** The faint wash behind money coming in. */
export const positiveFill = DynamicColorIOS({ light: "#E2F2E5", dark: "#16361F" });

/** The type scale: SF throughout, figures tabular so columns of amounts line up. */
export const type = StyleSheet.create({
  title: { fontSize: 22, fontWeight: "700", letterSpacing: -0.5, color: C.label },
  /** A section's name, as the calendar's agenda sets a day's. */
  section: { fontSize: 17, fontWeight: "700", letterSpacing: -0.3, color: C.label },
  headline: { fontSize: 17, fontWeight: "600", letterSpacing: -0.4, color: C.label },
  body: { fontSize: 17, letterSpacing: -0.4, color: C.label },
  figure: { fontSize: 17, fontWeight: "500", letterSpacing: -0.4, color: C.label, fontVariant: ["tabular-nums"] },
  subhead: { fontSize: 15, letterSpacing: -0.2, color: support },
  footnote: { fontSize: 13, color: support },
});

/** The page's side margin, as iOS 26's lists and large titles sit. */
export const MARGIN = 20;

/**
 * An amount split where its minor units start, so a figure can set the cents smaller ("€17,954" then ".14"). A currency
 * without minor units, or a figure the locale writes another way, stays whole.
 */
export function splitFigure(text: string, currency: string) {
  const scale = digits(currency);
  if (!scale) return { major: text, minor: "" };
  const match = new RegExp(`^(.*\\d)([.,٫]\\d{${scale}})(\\D*)$`).exec(text);
  return match ? { major: match[1], minor: match[2] + match[3] } : { major: text, minor: "" };
}

type FigureProps = {
  text: string; currency: string; size?: number; weight?: TextStyle["fontWeight"]; color?: ColorValue;
  /** Cents at this share of the size; 1 keeps them as large as the rest. */
  cents?: number; style?: StyleProp<TextStyle>; label?: string;
};

/** A figure set as one: the whole amount large, its cents smaller on the same baseline, tabular, never wrapped. */
export function Figure({ text, currency, size = 30, weight = "600", color = C.label, cents = 0.6, style, label }: FigureProps) {
  const { major, minor } = splitFigure(text, currency);
  return <Text accessibilityLabel={label ?? text} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}
    style={[{ fontSize: size, fontWeight: weight, color, letterSpacing: -size * 0.03, fontVariant: ["tabular-nums"] }, style]}>
    {major}{minor ? <Text style={{ fontSize: Math.round(size * cents), letterSpacing: -size * cents * 0.02 }}>{minor}</Text> : null}
  </Text>;
}

/**
 * A page's lead: what the figure is, the figure, and one plain sentence that makes it mean something. Nothing boxed.
 */
export function Hero({ caption, children, line, lineTone = "quiet", align = "left", style }: {
  caption?: string; children: ReactNode; line?: ReactNode; lineTone?: Tone; align?: "left" | "center"; style?: StyleProp<ViewStyle>;
}) {
  const center = align === "center";
  return <View accessible style={[{ gap: 2, alignItems: center ? "center" : "flex-start", paddingHorizontal: MARGIN, paddingTop: 4, paddingBottom: 14 }, style]}>
    {caption ? <Text style={[type.subhead, { fontWeight: "500" }]}>{caption}</Text> : null}
    {children}
    {line ? <Text style={[type.subhead, { color: tone[lineTone], textAlign: center ? "center" : "left" }]}>{line}</Text> : null}
  </View>;
}

/**
 * A section's title at the size Calendar sets a day's: a heading that is itself the way in, with a chevron when
 * it leads somewhere, and an optional quiet figure at its end.
 */
export function SectionTitle({ title, detail, onPress, style }: { title: string; detail?: string; onPress?: () => void; style?: StyleProp<ViewStyle> }) {
  // at accessibility text sizes the detail goes under the title rather than cutting it
  const big = useWindowDimensions().fontScale >= 1.35;
  const body = <>
    <Text accessibilityRole="header" numberOfLines={big ? 2 : 1} style={[type.section, { flexShrink: 1 }]}>{title}</Text>
    {onPress ? <SymbolView name="chevron.right" size={12} weight="bold" tintColor={C.tertiary} style={{ marginTop: 1 }} /> : null}
    {!big && <View style={{ flex: 1 }} />}
    {detail ? <Text numberOfLines={1} style={[type.subhead, big && { flexBasis: "100%" }, { fontVariant: ["tabular-nums"] }]}>{detail}</Text> : null}
  </>;
  const frame: StyleProp<ViewStyle> = [styles.sectionTitle, big && { flexWrap: "wrap" }, style];
  return onPress ? <Pressable accessibilityRole="button" accessibilityHint="Opens it" onPress={() => { haptic.select(); onPress(); }}
    style={({ pressed }) => [frame, pressed && { opacity: 0.5 }]}>{body}</Pressable> : <View style={frame}>{body}</View>;
}

/** A plain list: rows straight on the page, hairlines inset to the text, none above the first or under the last. */
export function List({ children, inset = MARGIN, style }: { children?: ReactNode; inset?: number; style?: StyleProp<ViewStyle> }) {
  const items = Children.toArray(children).filter(Boolean);
  return <View style={style}>
    {items.map((child, index) => <Fragment key={isValidElement(child) && child.key != null ? child.key : index}>
      {index > 0 && <View style={[styles.hairline, { marginLeft: inset }]} />}
      {child}
    </Fragment>)}
  </View>;
}

type Symbol = SymbolViewProps["name"];

/**
 * One row of a plain list: a title with an optional line under it, and a value at its end (an amount, a word). Tapping
 * it opens what it names; a row that only states something isn't a button.
 */
export function Item({ title, subtitle, value, valueTone = "neutral", detail, icon, iconTint, leading, trailing, onPress, onLongPress,
  selected, disabled, chevron, label, hint, style, titleStyle, lines = 1 }: {
  title: string; subtitle?: ReactNode; value?: ReactNode; valueTone?: Tone; detail?: ReactNode; icon?: Symbol; iconTint?: ColorValue;
  leading?: ReactNode; trailing?: ReactNode; onPress?: () => void; onLongPress?: () => void; selected?: boolean; disabled?: boolean;
  chevron?: boolean; label?: string; hint?: string; style?: StyleProp<ViewStyle>; titleStyle?: StyleProp<TextStyle>; lines?: number;
}) {
  // at accessibility text sizes the figure goes under the title, so neither loses letters or digits
  const big = useWindowDimensions().fontScale >= 1.35;
  const words = <View style={[{ gap: 2 }, !big && { flex: 1 }]}>
    <Text numberOfLines={big ? Math.max(lines, 2) : lines} style={[type.body, titleStyle]}>{title}</Text>
    {typeof subtitle === "string" ? <Text numberOfLines={big ? 4 : 2} style={type.subhead}>{subtitle}</Text> : subtitle}
  </View>;
  const figures = value != null || detail != null ? <View style={big ? { alignItems: "flex-start", gap: 2 } : { alignItems: "flex-end", gap: 2, maxWidth: "55%" }}>
    {typeof value === "string" || typeof value === "number" ? <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[type.figure, { color: tone[valueTone] }]}>{value}</Text> : value}
    {typeof detail === "string" ? <Text numberOfLines={big ? 2 : 1} style={[type.subhead, { fontVariant: ["tabular-nums"] }]}>{detail}</Text> : detail}
  </View> : null;
  const body = <>
    {leading}
    {icon ? <SymbolView name={icon} size={20} tintColor={iconTint ?? C.label} style={styles.icon} /> : null}
    {big ? <View style={{ flex: 1, gap: 4 }}>{words}{figures}</View> : <>{words}{figures}</>}
    {trailing}
    {onPress && chevron !== false ? <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} /> : null}
  </>;
  const frame: StyleProp<ViewStyle> = [styles.item, style];
  return onPress || onLongPress ? <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ selected, disabled }}
    disabled={disabled} onPress={onPress} onLongPress={onLongPress} delayLongPress={350}
    style={({ pressed }) => [frame, (pressed || selected) && { backgroundColor: C.selected }, disabled && { opacity: 0.4 }]}>{body}</Pressable> :
    <View accessible accessibilityLabel={label} style={frame}>{body}</View>;
}

/** A line of quiet text under a list or section: what a figure covers, why something is off. */
export function Note({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[type.footnote, { paddingHorizontal: MARGIN, paddingTop: 8 }, style]}>{children}</Text>;
}

/**
 * The amount a sheet is about, typed straight into a figure at the start of the line, as an event's title is: a sign you tap to flip (money in turns green), the
 * digits growing smaller as they lengthen so they never clip, the currency beside them. No form field around it.
 */
export function AmountField({ value, set, currency, incoming, flip, autoFocus, label, balance, keyboardType = "decimal-pad", inputRef, onCurrencyPress, input }: {
  value: string; set(value: string): void; currency?: string; incoming?: boolean; flip?: () => void; autoFocus?: boolean; label?: string;
  /** A balance, not a movement: the sign reads positive or negative and the figure keeps the label's ink. */
  balance?: boolean; keyboardType?: "decimal-pad" | "numbers-and-punctuation"; inputRef?: Ref<TextInputInstance>;
  /** The currency is a choice: its code becomes a button that opens the picker. */
  onCurrencyPress?: () => void;
  /** What keeps an unsaved edit's place in this field. */
  input?: TextInputProps & { ref?: Ref<TextInputInstance> };
}) {
  const ink = incoming && !balance ? tone.positive : C.label;
  const signs = balance ? ["Positive balance", "Negative balance"] : ["Money in", "Money out"];
  return <View style={styles.amount}>
    {flip ? <Pressable accessibilityRole="button" accessibilityLabel={incoming ? signs[0] : signs[1]} accessibilityHint={`Switches to ${(incoming ? signs[1] : signs[0]).toLowerCase()}`}
      onPress={() => { haptic.select(); flip(); }} hitSlop={{ top: 6, bottom: 6, left: 10, right: 6 }} style={({ pressed }) => [styles.sign, { backgroundColor: incoming && !balance ? positiveFill : C.fill }, pressed && { opacity: 0.5 }]}>
      <SymbolView name={incoming ? "plus" : "minus"} size={15} weight="bold" tintColor={ink} />
    </Pressable> : null}
    <TextInput ref={inputRef} accessibilityLabel={label ?? `Amount in ${currency ?? ""}`}
      accessibilityValue={flip ? { text: `${value || "0"}, ${(incoming ? signs[0] : signs[1]).toLowerCase()}` } : undefined}
      accessibilityActions={flip ? [{ name: "flip", label: `Switch to ${(incoming ? signs[1] : signs[0]).toLowerCase()}` }] : undefined}
      onAccessibilityAction={event => { if (flip && event.nativeEvent.actionName === "flip") { haptic.select(); flip(); } }} keyboardType={keyboardType}
      value={value} placeholder="0" placeholderTextColor={C.tertiary} onChangeText={set} selectionColor={C.tint} maxFontSizeMultiplier={1.3}
      style={[styles.figure, { color: ink, fontSize: Math.max(22, Math.min(30, Math.round(30 * 12 / Math.max(12, value.length + 1)))) }]} {...input} autoFocus={autoFocus || input?.autoFocus} />
    {currency && onCurrencyPress ? <Pressable accessibilityRole="button" accessibilityLabel={`Currency, ${currency}`} accessibilityHint="Choose the currency" hitSlop={10}
      onPress={onCurrencyPress} style={({ pressed }) => [styles.currency, pressed && { opacity: 0.5 }]}>
      <Text style={[type.body, { color: support }]} maxFontSizeMultiplier={1.3}>{currency}</Text>
      <SymbolView name="chevron.up.chevron.down" size={13} weight="semibold" tintColor={support} />
    </Pressable> : currency ? <Text style={[type.body, { color: support }]} maxFontSizeMultiplier={1.3}>{currency}</Text> : null}
  </View>;
}

/** A plain-text action in the tint, for the one thing a page or empty state asks you to do. */
export function TextAction({ title, onPress, destructive, disabled, align = "left", icon }: {
  title: string; onPress(): void; destructive?: boolean; disabled?: boolean; align?: "left" | "center"; icon?: Symbol;
}) {
  const color = destructive ? tone.negative : C.tint;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} hitSlop={6}
    style={({ pressed }) => [styles.textAction, align === "center" && { justifyContent: "center" }, (pressed || disabled) && { opacity: 0.4 }]}>
    {icon ? <SymbolView name={icon} size={18} tintColor={color} style={styles.icon} accessibilityElementsHidden importantForAccessibility="no" /> : null}
    <Text style={[type.body, { color }]}>{title}</Text>
  </Pressable>;
}

/** A thin share bar under a row: how much of a whole this is, in the row's own ink, on a faint track. */
export function Share({ ratio, color = C.label, style }: { ratio: number; color?: ColorValue; style?: StyleProp<ViewStyle> }) {
  const width = `${Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0)) * 100}%` as const;
  return <View style={[styles.track, style]}><View style={{ width, height: "100%", borderRadius: 2, backgroundColor: color }} /></View>;
}

/** Soft hues for marks, each a pale ground with its own ink in light and a deep ground with a light ink in dark. */
const HUES = [
  ["#E3EEFF", "#1F5FD1", "#17284A", "#8DB8FF"], ["#FFEBDD", "#B34A00", "#3D2312", "#FFB27A"], ["#E4F6E8", "#1B7A33", "#14301C", "#7FDB94"],
  ["#F3E6FF", "#7A3FC4", "#2C1C40", "#C9A2FF"], ["#FFE4EC", "#C0245C", "#401624", "#FF9CBE"], ["#E0F5F5", "#0F7A80", "#12302F", "#7ADBDB"],
  ["#FFF4D6", "#946200", "#3A2E0E", "#F5CB5C"], ["#ECEBF5", "#4E4B78", "#25243A", "#B5B2E0"],
].map(([lb, lf, db, df]) => ({ ground: DynamicColorIOS({ light: lb, dark: db }), ink: DynamicColorIOS({ light: lf, dark: df }) }));

/** The same name always gets the same hue, so a category reads by its colour down a long list. */
export function hueOf(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return HUES[Math.abs(hash) % HUES.length];
}

/** What a category is, as a symbol: matched on the words people name categories with, in English and Dutch. */
const SYMBOLS: [RegExp, Extract<Symbol, string>][] = [
  [/grocer|supermarket|boodschap|food shop/i, "cart"], [/dining|restaurant|eating out|uit eten|take ?away|lunch/i, "fork.knife"],
  [/coffee|caf[eé]|koffie/i, "cup.and.saucer"], [/rent|mortgage|housing|huur|hypotheek|home/i, "house"],
  [/utilit|energy|electric|gas|water|energie/i, "bolt"], [/phone|internet|mobile|telecom/i, "wifi"],
  [/subscri|streaming|abonnement/i, "repeat"], [/insur|verzeker/i, "umbrella"], [/health|medical|pharma|doctor|zorg|apotheek/i, "cross.case"],
  [/transport|travel ?card|train|transit|ov\b|taxi|uber/i, "tram"], [/\bcar\b|fuel|petrol|parking|auto|tank/i, "car"],
  [/holiday|travel|vacation|flight|hotel|vakantie|reis/i, "airplane"], [/shop|cloth|kleding|amazon/i, "bag"],
  [/entertain|cinema|movie|film|concert|ticket|uitje/i, "ticket"], [/gift|cadeau|present/i, "gift"], [/educat|school|course|book|studie/i, "book"],
  [/salary|income|wage|payroll|salaris|loon|inkomen/i, "arrow.down.circle"], [/invest|stock|beleg|pension|pensioen/i, "chart.line.uptrend.xyaxis"],
  [/saving|emergency|buffer|spaar/i, "banknote"], [/tax|belasting/i, "building.columns"], [/pet|dog|cat\b|huisdier/i, "pawprint"],
  [/child|kid|baby|kinder/i, "figure.and.child.holdinghands"], [/charit|donat|goed doel/i, "heart"], [/sport|gym|fitness/i, "figure.run"],
  [/fee|bank charge|interest|rente|kosten/i, "percent"], [/cash|atm|geldautomaat/i, "dollarsign"],
];

/** The symbol a category reads as at a glance, or none, when its name says nothing a symbol could. */
export function symbolOf(category: string) {
  return SYMBOLS.find(([pattern]) => pattern.test(category))?.[1];
}

/**
 * A row's mark: the symbol for what it was (its category's, a transfer's arrows, a question mark while it waits for a
 * category) on a soft disc in that category's hue, so a long list reads by kind before by name. A category no symbol
 * fits shows its own first letter, not the payee's, so the same kind always looks the same.
 */
export function Mark({ text, hue, icon, size = 38 }: { text: string; hue: string; icon?: Symbol; size?: number }) {
  const { ground, ink } = hueOf(hue);
  const letter = Array.from(text.trim().replace(/^[^\p{L}\p{N}]+/u, ""))[0]?.toLocaleUpperCase() ?? "·";
  return <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: ground, alignItems: "center", justifyContent: "center" }}>
    {icon ? <SymbolView name={icon} size={size * 0.46} weight="medium" tintColor={ink} /> :
      <Text allowFontScaling={false} style={{ color: ink, fontSize: size * 0.44, fontWeight: "600" }}>{letter}</Text>}
  </View>;
}

/** A transaction's mark, from its category: what Transactions' rows and an entry's own page both show. */
export function EntryMark({ category, transfer, uncategorized, size }: { category: string; transfer?: boolean; uncategorized?: boolean; size?: number }) {
  if (transfer) return <Mark text="" hue="Transfer" icon="arrow.left.arrow.right" size={size} />;
  // not sorted yet: a plain grey tray, quiet rather than a placeholder waiting for artwork
  if (uncategorized || !category) return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size ?? 38, height: size ?? 38, borderRadius: (size ?? 38) / 2, backgroundColor: C.fill, alignItems: "center", justifyContent: "center" }}>
    <SymbolView name="tray" size={(size ?? 38) * 0.42} weight="medium" tintColor={C.secondary} />
  </View>;
  return <Mark text={category} hue={category} icon={symbolOf(category)} size={size} />;
}

/** Tern's own account colours, in Mail's order: an account keeps its dot wherever it is listed, on the web too. */
const ACCOUNTS = ["#6366f1", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#8b5cf6", "#ef4444", "#84cc16"];
export const accountColor = (id: number) => ACCOUNTS[(Math.max(1, id) - 1) % ACCOUNTS.length];

/** Whose an entry is, as a mail row says it: the account's dot, then its name. */
export function AccountName({ id, name, size = 8, style }: { id: number; name: string; size?: number; style?: StyleProp<TextStyle> }) {
  const big = useWindowDimensions().fontScale >= 1.35;
  return <View style={styles.accountName}>
    <AccountDot color={accountColor(id)} shape={shapeAt(id - 1)} size={size} />
    <Text numberOfLines={big ? 2 : 1} style={[type.subhead, { flexShrink: 1 }, style]}>{name}</Text>
  </View>;
}

/** An action within what you're reading, as Mail's Reply and Find Time are: its symbol, then a word. */
export function InlineAction({ title, icon, onPress, disabled, destructive }: { title: string; icon: Symbol; onPress(): void; disabled?: boolean; destructive?: boolean }) {
  const color = destructive ? tone.negative : C.label;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.inline, (pressed || disabled) && { opacity: 0.5 }]}>
    <SymbolView name={icon} size={17} tintColor={color} accessibilityElementsHidden importantForAccessibility="no" />
    <Text numberOfLines={1} maxFontSizeMultiplier={1.6} style={[styles.inlineText, { color }]}>{title}</Text>
  </Pressable>;
}

/** A list's day or group heading: its name, and a quiet figure at the far end (the day's net, a group's total). */
export function DayHeader({ title, detail }: { title: string; detail?: string }) {
  return <View accessibilityRole="header" accessible style={styles.day}>
    <Text numberOfLines={1} style={[type.subhead, { fontWeight: "600", color: C.label, flexShrink: 1 }]}>{title}</Text>
    {detail ? <Text numberOfLines={1} style={[type.subhead, { fontVariant: ["tabular-nums"] }]}>{detail}</Text> : null}
  </View>;
}

export type MenuAction = { id: string; title: string; icon?: Extract<Symbol, string>; destructive?: boolean; disabled?: boolean; onSelected(): void };

/**
 * A long press's menu on a row, as Mail's rows have: the row lifts and its actions show beside it. The actions only
 * mount once it opens, so a long list of rows carries no native menu items while it scrolls.
 */
export function ContextMenu({ id, actions, children, enabled = true }: { id: string; actions: () => MenuAction[][]; children: ReactNode; enabled?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!enabled) return <>{children}</>;
  return <NativeLinkPreview previewActivationPath={undefined} disableForceFlatten style={styles.contents}
    onWillPreviewOpen={() => setOpen(true)} onPreviewDidClose={() => setOpen(false)}>
    {children}
    {(open ? actions() : []).map((group, index) => <NativeLinkPreviewAction key={index} identifier={`${id}:g${index}`} title="" displayInline onSelected={() => {}}>
      {group.map(item => <NativeLinkPreviewAction key={item.id} identifier={`${id}:${item.id}`} title={item.title} icon={item.icon}
        destructive={item.destructive} disabled={item.disabled} onSelected={item.onSelected} />)}
    </NativeLinkPreviewAction>)}
  </NativeLinkPreview>;
}

const styles = StyleSheet.create({
  amount: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 2 },
  sign: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  currency: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6 },
  figure: { fontSize: 30, letterSpacing: -0.8, fontWeight: "600", fontVariant: ["tabular-nums"], minWidth: 40, flexShrink: 1, padding: 0 },
  contents: { display: "contents" },
  day: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12, paddingHorizontal: MARGIN, paddingTop: 22, paddingBottom: 6 },
  sectionTitle: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: MARGIN, paddingTop: 24, paddingBottom: 6, minHeight: 44 },
  hairline: { height: StyleSheet.hairlineWidth, backgroundColor: C.separator },
  item: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 10, paddingHorizontal: MARGIN },
  icon: { width: 26, height: 22 },
  textAction: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 48, paddingHorizontal: MARGIN },
  accountName: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
  inline: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 7, flexShrink: 1 },
  inlineText: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
  track: { height: 3, borderRadius: 2, backgroundColor: C.fill, overflow: "hidden" },
});
