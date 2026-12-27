import { useQuery } from "@tanstack/react-query";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { Children, createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Keyboard, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type ColorValue, type ScrollViewInstance, type StyleProp, type TextInputProps, type TextStyle } from "react-native";
import { Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BAR_TEXT_MAX, C, GROUP_RADIUS } from "@/components/theme";
import { support } from "./design";
import { haptic } from "@/lib/haptics";
import { setLeaveGuard } from "@/lib/leave";
import { useSheetInsets } from "@/lib/useSheetInsets";
import type { Settings, Transaction, TransactionPatch } from "../../../money/src/shared/types";
import type { Api, formatter } from "./data";
import type { EditTarget } from "./drafts";
import type { ExportKind } from "./transport";

type Money = {
  path: string;
  go(path: string, opts?: { replace?: boolean }): void;
  back(): void;
  /** Opens Find across Mail, Calendar and Money, with `text` already searched. */
  find(text?: unknown): void;
  /** Opens an entry's editor, or a new entry's; an edit of it already begun goes on where it was. */
  editEntry(target: EditTarget): void;
  /** Saves a change to one entry only if it's still as `row` was read; else throws `Refused` with the entry as it is now. */
  saveEntry(row: Transaction, patch: TransactionPatch): Promise<Transaction>;
  /** Tern deletes only what is still as it was confirmed (`deletion`). */
  checkedDelete: boolean;
  /** Asks, then ends this iPhone's access to Money. */
  unlink(): void;
  owner: boolean;
  settings: Settings;
  refresh(): Promise<void>;
  api: Api;
  followBank(answer: { url: string; flow?: string }): Promise<void>;
  share(kind: ExportKind): void;
  notify(message: string, undo?: () => void | Promise<void>): void;
  mark(id: symbol, dirty: boolean): void;
  format: ReturnType<typeof formatter>;
  active(): boolean;
  suspended: boolean;
  bar(bar: Bar | null): void;
  /** Room for a detail beside its list: the Duo unfolded, but not in a sheet over it. */
  wide: boolean;
};

/**
 * What a page puts in Tern's own bars: its title, and its actions along the bottom bar, as Mail and Calendar keep theirs
 * (filter, add, a menu of the rest), never as buttons inside the page. A "space" pushes what follows to the far end.
 */
export type BarItem = "space" | {
  key: string; label: string; icon?: Extract<SymbolViewProps["name"], string>; title?: string; onPress?(): void; prominent?: boolean; disabled?: boolean;
  on?: boolean; destructive?: boolean; items?: BarItem[]; hidden?: boolean;
};
export type Bar = { title?: string; items?: BarItem[] };

function find(items: BarItem[] | undefined, key: string): Exclude<BarItem, "space"> | undefined {
  for (const item of items ?? []) {
    if (item === "space") continue;
    if (item.key === key) return item;
    const inner = find(item.items, key);
    if (inner) return inner;
  }
}

/** Puts this page's title and actions in the bars while it's the page shown; its taps always reach the latest handlers. */
export function useBar(spec: Bar | null) {
  const { bar } = useMoney();
  const latest = useRef(spec);
  latest.current = spec;
  const shape = JSON.stringify(spec, (_, value) => typeof value === "function" ? 1 : value);
  useLayoutEffect(() => {
    const current = latest.current;
    if (!current) return;
    const bind = (items?: BarItem[]): BarItem[] | undefined => items?.map(item => item === "space" ? item : {
      ...item, items: bind(item.items), onPress: item.onPress && (() => find(latest.current?.items, item.key)?.onPress?.()),
    });
    bar({ title: current.title, items: bind(current.items) });
    return () => bar(null);
  }, [shape, bar]);
}

export const MoneyContext = createContext<Money | null>(null);
/** Rows inside a plain group sit at the page's margin, straight on the page, as design.tsx's lists do. */
const Plain = createContext(false);
export function useMoney() {
  const money = useContext(MoneyContext);
  if (!money) throw new Error("Money isn’t open.");
  return money;
}

export function useRead<T>(path: string | null, opts?: { refetchInterval?: number }) {
  const { api, suspended } = useMoney();
  return useQuery<T>({ queryKey: [path], enabled: !!path && !suspended,
    queryFn: ({ signal }) => api<T>(path!, undefined, signal), refetchInterval: opts?.refetchInterval });
}

export function useDirty(dirty: boolean) {
  const { mark } = useMoney();
  useLayoutEffect(() => {
    if (!dirty) return;
    const id = Symbol();
    mark(id, true);
    return () => mark(id, false);
  }, [dirty, mark]);
}

export function useAmount() { return useMoney().format; }
export function Amount({ amount, currency, signed, style }: { amount: number; currency?: string; signed?: boolean; style?: StyleProp<TextStyle> }) {
  const format = useAmount();
  return <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.amount, style]}>{format(amount, currency, signed)}</Text>;
}

type Content = { children?: ReactNode };
type HeadingProps = { title: string; action?: ReactNode };
type Icon = SymbolViewProps["name"];

export function Heading({ title, action }: HeadingProps) {
  return <View style={styles.heading}>
    <Text accessibilityRole="header" numberOfLines={title.length > 18 ? 2 : 1} adjustsFontSizeToFit minimumFontScale={0.62} style={styles.title}>{title}</Text>
    {action}
  </View>;
}

/** Pull to refresh. The spinner is only for a pull: shown for a read in the background, it would push the page down and back. */
export function usePull(refresh: () => Promise<unknown>) {
  const [refreshing, set] = useState(false);
  return { refreshing, onRefresh: () => { set(true); void refresh().finally(() => set(false)); } };
}

/**
 * A Money page: the plain system ground, its large title at the side margin, then what the page holds edge to edge
 * (design.tsx's lists and sections bring their own margin). Pull to refresh; the keyboard never hides a field.
 */
export function Page({ title, bar, children, bare }: Content & { title?: string; bar?: BarItem[]; bare?: boolean }) {
  const { refresh } = useMoney();
  useBar(title && !bare ? { title, items: bar } : null);
  const pull = usePull(refresh);
  const { bottom } = useSafeAreaInsets();
  return <ScrollView style={styles.plain} keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
    refreshControl={<RefreshControl {...pull} />}
    contentContainerStyle={{ paddingBottom: bottom + 40 }}>
    <Plain value>{children}</Plain>
  </ScrollView>;
}


export function Group({ title, footer, children, plain: own }: Content & { title?: string; footer?: string; plain?: boolean }) {
  const inherited = useContext(Plain);
  const plain = own ?? inherited;
  if (plain) return <Plain value>
    {title ? <Text accessibilityRole="header" style={[styles.caption, { marginHorizontal: 20, marginTop: 28, marginBottom: 4 }]}>{title}</Text> : null}
    {Children.toArray(children).map((child, index) => <Fragment key={typeof child === "object" && "key" in child ? child.key : index}>
      {index > 0 && <View style={[styles.line, { marginLeft: 20 }]} />}
      {child}
    </Fragment>)}
    {footer ? <Text style={[styles.foot, { marginHorizontal: 20, marginTop: 8 }]}>{footer}</Text> : null}
  </Plain>;
  return <Plain value={false}><View style={{ gap: 7 }}>
    {title ? <Text accessibilityRole="header" style={styles.caption}>{title}</Text> : null}
    <View style={styles.group}>
      {Children.toArray(children).map((child, index) => <Fragment key={typeof child === "object" && "key" in child ? child.key : index}>
        {index > 0 && <View style={styles.line} />}
        {child}
      </Fragment>)}
    </View>
    {footer ? <Text style={styles.foot}>{footer}</Text> : null}
  </View></Plain>;
}

type Action = { title: string; icon?: Icon; onPress?: () => void; disabled?: boolean };
export function Row({ title, subtitle, icon, color, value, children, onPress, disabled }: Content & Action & {
  subtitle?: string; color?: ColorValue; value?: ReactNode;
}) {
  const plain = useContext(Plain);
  const frame = plain ? [styles.row, styles.plainRow] : styles.row;
  // at accessibility text sizes a value goes under the title, so neither is squeezed to nothing
  const big = useWindowDimensions().fontScale >= 1.35 && value != null;
  const shown = typeof value === "string" || typeof value === "number" ?
    <Text numberOfLines={big ? 2 : 1} style={[styles.value, big && styles.under]}>{value}</Text> : value;
  const body = <>
    {icon && <SymbolView name={icon} tintColor={color ?? C.label} size={20} style={{ width: 25 }} accessibilityElementsHidden importantForAccessibility="no" />}
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={[styles.text, color != null && { color }]}>{title}</Text>
      {subtitle ? <Text style={styles.secondary}>{subtitle}</Text> : null}
      {big ? shown : null}
    </View>
    {big ? null : shown}
    {children}
    {onPress && <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} />}
  </>;
  const label = [title, subtitle, typeof value === "string" || typeof value === "number" ? String(value) : undefined].filter(Boolean).join(", ");
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={() => { Keyboard.dismiss(); onPress(); }}
    style={({ pressed }) => [frame, pressed && { backgroundColor: C.selected }, disabled && styles.dim]}>{body}</Pressable> :
    <View style={frame}>{body}</View>;
}

/** Whether the keyboard is up, so a sheet can offer to put away keypads that have no return key. */
function useKeyboardUp() {
  const [up, set] = useState(false);
  useEffect(() => {
    // folding the phone can announce a keyboard and then not show one: what did happen settles it
    const stops = [
      Keyboard.addListener("keyboardWillShow", () => set(true)),
      Keyboard.addListener("keyboardWillHide", () => set(false)),
      Keyboard.addListener("keyboardDidShow", () => set(Keyboard.isVisible())),
      Keyboard.addListener("keyboardDidHide", () => set(false)),
    ];
    return () => { for (const stop of stops) stop.remove(); };
  }, []);
  return up;
}

export function Field({ label, style, ...input }: TextInputProps & { label: string }) {
  const plain = useContext(Plain);
  return <View style={[styles.row, plain && styles.plainRow, input.multiline && { flexDirection: "column", alignItems: "stretch" }]}>
    {label && <Text style={styles.text}>{label}</Text>}
    <TextInput accessibilityLabel={label} placeholderTextColor={C.tertiary} clearButtonMode="while-editing" {...input}
      style={[styles.text, { flex: 1, minHeight: 34, textAlign: input.multiline || !label ? "left" : "right" }, input.multiline && { minHeight: 80 }, style]} />
  </View>;
}

export function Button({ title, icon, onPress, destructive, disabled }: Action & { destructive?: boolean }) {
  const color = destructive ? C.red : C.tint;
  return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
    style={({ pressed }) => [styles.row, { justifyContent: "center" }, (pressed || disabled) && styles.dim]}>
    {icon && <SymbolView name={icon} size={18} tintColor={color} />}
    <Text style={[styles.text, { color }]}>{title}</Text>
  </Pressable>;
}

export function IconButton({ title, icon, onPress, disabled }: Omit<Action, "icon"> & { icon: Icon }) {
  return <Pressable accessibilityLabel={title} accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.icon, pressed && { backgroundColor: C.fill }, disabled && styles.dim]}>
    <SymbolView name={icon} size={21} weight="medium" tintColor={C.label} />
  </Pressable>;
}

export function Load({ error, retry }: { error?: Error | null; retry?: () => void }) {
  return <View style={{ padding: 28, gap: 12, alignItems: "center" }}>{error ? <>
    <Text style={styles.secondary}>{error.message}</Text>
    {retry && <Button title="Try Again" onPress={retry} />}
  </> : <ActivityIndicator />}</View>;
}

export function discard(leave: () => void) {
  Alert.alert("Discard Changes?", "Your changes haven’t been saved.", [
    { text: "Keep Editing", style: "cancel" }, { text: "Discard Changes", style: "destructive", onPress: leave },
  ]);
}

export function Sheet({ title, onClose, onSave, onNext, saveLabel, dirty, disabled, children, list, plain = true, visible = true, onDismiss }: Content & {
  visible?: boolean; onDismiss?: () => void; plain?: boolean;
  title: string; onClose(): void; onSave?: () => void | Promise<void>; onNext?: () => Promise<void>; saveLabel?: string; dirty?: boolean; disabled?: boolean; list?: boolean;
}) {
  const { suspended } = useMoney();
  const { left, right } = useSheetInsets();
  // a link into Tern closes this sheet first, asking when it holds changes
  const leave = useRef((go: () => void) => go());
  leave.current = go => { const done = () => { onClose(); go(); }; if (saving.current) return; dirty ? discard(done) : done(); };
  useEffect(() => visible ? setLeaveGuard(go => leave.current(go)) : undefined, [visible]);
  const form = useRef<ScrollViewInstance>(null);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keyboard = useKeyboardUp();
  // the title centres on the sheet when the buttons either side leave it room, as a navigation bar's does;
  // otherwise it centres in the room between them, so a long title or a big text size never runs into them
  const [edges, setEdges] = useState({ bar: 0, left: 58, right: 58 });
  const balanced = Math.max(edges.left, edges.right) + 8;
  const centred = !edges.bar || edges.bar - 2 * balanced >= 150;
  useDirty(!!dirty || busy);
  const close = () => { if (!saving.current && !suspended) dirty ? discard(onClose) : onClose(); };
  const save = async (submit: () => void | Promise<void>) => {
    if (saving.current || suspended || disabled) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try { await submit(); }
    catch (reason) { haptic.error(); setError(reason instanceof Error ? reason.message : "Couldn’t save. Try again."); }
    finally { saving.current = false; setBusy(false); }
  };
  return <Modal visible={visible} onDismiss={onDismiss} presentationStyle="pageSheet" animationType="slide" allowSwipeDismissal={!dirty && !busy && !suspended} onRequestClose={close}>
    <View style={plain ? styles.plain : styles.screen}>
      <View onAccessibilityEscape={close} pointerEvents={suspended ? "none" : "auto"} accessibilityElementsHidden={suspended}
        style={{ flex: 1, paddingLeft: left, paddingRight: right, opacity: suspended ? 0 : 1 }}>
        <View style={styles.bar} onLayout={event => { const bar = event.nativeEvent.layout.width; setEdges(now => now.bar === bar ? now : { ...now, bar }); }}>
          <View style={styles.edge} onLayout={event => { const left = event.nativeEvent.layout.x + event.nativeEvent.layout.width; setEdges(now => now.left === left ? now : { ...now, left }); }}>
            <IconButton title={onSave ? "Cancel" : "Close"} icon="xmark" onPress={close} disabled={busy} />
          </View>
          <View pointerEvents="none" style={[styles.barCentre, centred ? { left: balanced, right: balanced } : { left: edges.left + 8, right: edges.right + 8 }]}>
            <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={BAR_TEXT_MAX} style={styles.barTitle}>{title}</Text>
          </View>
          <View style={styles.fill} />
          <View style={styles.edge} onLayout={event => { const right = event.nativeEvent.layout.width + 14; setEdges(now => now.right === right ? now : { ...now, right }); }}>
            {keyboard && <IconButton title="Hide Keyboard" icon="keyboard.chevron.compact.down" onPress={Keyboard.dismiss} />}
            {busy ? <ActivityIndicator style={styles.icon} /> : onSave ? <Pressable accessibilityRole="button" accessibilityLabel={saveLabel ?? "Save"}
              onPress={() => save(onSave)} disabled={disabled} style={({ pressed }) => [styles.save, (disabled || pressed) && styles.dim]}>
              {saveLabel ? <Text style={styles.saveLabel} numberOfLines={1} maxFontSizeMultiplier={BAR_TEXT_MAX}>{saveLabel}</Text> :
                <SymbolView name="checkmark" size={20} weight="semibold" tintColor={C.bg} />}
            </Pressable> : <View style={styles.icon} />}
          </View>
        </View>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {list ? children : <ScrollView ref={form} automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
          onLayout={event => {
            const field = TextInput.State.currentlyFocusedInput();
            if (field) form.current?.scrollResponderScrollNativeHandleToKeyboard(field, event.nativeEvent.layout.y + 20, true);
          }}
          contentContainerStyle={[styles.page, plain && { paddingHorizontal: 0, gap: 0, paddingTop: 0 }, { paddingBottom: 52 }]}><Plain value={!!plain}>{children}</Plain>
          {onNext && <Button title="Save and Next" disabled={disabled || busy} onPress={() => save(onNext)} />}
        </ScrollView>}
      </View>
    </View>
  </Modal>;
}

/**
 * A sheet of its own on Tern's stack: the system's bar with Cancel and Save, as compose's, and the form under it. Swiped
 * down it closes as it is, so what it holds is kept by whoever shows it.
 */
export function Form({ title, onClose, onSave, onNext, onFind, disabled, busy, error, stopped, children }: Content & {
  title: string; onClose(): void; onSave(): void; onNext?(): void; onFind?(): void; disabled?: boolean; busy?: boolean; error?: string;
  /** Something at the top needs an answer before Save can work. */
  stopped?: boolean;
}) {
  const { left, right } = useSheetInsets();
  const { suspended } = useMoney();
  // what stops a save is said at the top: brought into view from under the keyboard, not left above the note
  const page = useRef<ScrollViewInstance>(null);
  const told = !!error || !!stopped;
  useEffect(() => {
    if (!told) return;
    const top = () => page.current?.scrollTo({ y: 0 });
    // a keyboard already on its way up scrolls the form to its field first
    const hidden = Keyboard.addListener("keyboardDidHide", top);
    Keyboard.dismiss();
    top();
    return () => hidden.remove();
  }, [told]);
  // what's typed after Save wouldn't be in it: the fields wait for the answer
  useEffect(() => { if (busy) Keyboard.dismiss(); }, [busy]);
  return <>
    <Stack.Screen options={{ title, headerLargeTitle: false, headerStyle: { backgroundColor: C.groupedBg } }} />
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Cancel" disabled={busy} onPress={onClose} />
    </Stack.Toolbar>
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="checkmark" variant="prominent" accessibilityLabel="Save" disabled={disabled || busy || suspended} onPress={onSave} />
      {/* in the bar, not the form: it's wanted with the keyboard up, halfway through a note */}
      <Stack.Toolbar.Button hidden={!onFind} separateBackground icon="envelope" accessibilityLabel="Find Receipt" accessibilityHint="Searches Mail; your changes stay here" onPress={() => onFind?.()} />
    </Stack.Toolbar>
    <ScrollView ref={page} style={styles.form} contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled" onAccessibilityEscape={onClose} contentContainerStyle={{ paddingTop: 10, paddingLeft: 16 + left, paddingRight: 16 + right, paddingBottom: 52, gap: 20 }}>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <View pointerEvents={busy ? "none" : "auto"} style={{ gap: 20 }}><Plain value={false}>{children}</Plain></View>
      {onNext && <Button title="Save and Next" disabled={disabled || busy} onPress={onNext} />}
    </ScrollView>
  </>;
}

const styles = StyleSheet.create({
  form: { flex: 1, backgroundColor: C.groupedBg },
  screen: { flex: 1, backgroundColor: C.groupedBg },
  page: { paddingHorizontal: 16, paddingTop: 10, gap: 20 },
  plain: { flex: 1, backgroundColor: C.bg },
  heading: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 20, paddingTop: 6, paddingBottom: 4 },
  title: { color: C.label, fontWeight: "700", fontSize: 34, letterSpacing: -0.8, flex: 1 },
  caption: { fontSize: 15, fontWeight: "600", color: support, marginHorizontal: 16 },
  foot: { fontSize: 13, color: support, marginHorizontal: 16 },
  group: { backgroundColor: C.cell, borderRadius: GROUP_RADIUS, borderCurve: "continuous", overflow: "hidden" },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 18, backgroundColor: C.separator },
  plainRow: { paddingHorizontal: 20, minHeight: 48 },
  row: { paddingHorizontal: 18, paddingVertical: 8, minHeight: 50, flexDirection: "row", gap: 10, alignItems: "center" },
  text: { fontSize: 17, color: C.label },
  amount: { fontSize: 17, color: C.label, fontVariant: ["tabular-nums"], flexShrink: 1 },
  value: { fontSize: 17, color: C.label, opacity: 0.75, textAlign: "right", maxWidth: "60%" },
  secondary: { fontSize: 15, color: support },
  dim: { opacity: 0.4 },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  bar: { paddingHorizontal: 14, paddingVertical: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  under: { textAlign: "left", maxWidth: "100%" },
  edge: { flexDirection: "row", alignItems: "center", gap: 8 },
  barCentre: { position: "absolute", top: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  barTitle: { textAlign: "center", color: C.label, fontSize: 17, fontWeight: "600" },
  fill: { flex: 1 },
  save: { paddingHorizontal: 12, alignItems: "center", justifyContent: "center", minHeight: 44, borderRadius: 22, backgroundColor: C.label },
  saveLabel: { color: C.bg, fontWeight: "600", fontSize: 16 },
  error: { marginHorizontal: 24, marginBottom: 8, fontSize: 15, color: C.red },
});
