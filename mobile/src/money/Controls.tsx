import DateTimePicker from "@react-native-community/datetimepicker";
import Segments, { type SegmentedControlProps } from "@react-native-segmented-control/segmented-control";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { C } from "@/components/theme";
import { Toggle } from "@/components/Toggle";
import { fromIsoDay, isoDay } from "@/lib/calendar";
import { support } from "./design";
import { Row, Sheet, useMoney } from "./native";

export const SegmentedControl = Segments as unknown as ComponentType<SegmentedControlProps>;

export function useAction() {
  const { active } = useMoney();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  return { busy, run: async (action: () => Promise<void>) => {
    if (pending.current || !active()) return;
    pending.current = true;
    setBusy(true);
    try { await action(); }
    catch (error) { if (active()) Alert.alert("Couldn’t Finish", error instanceof Error ? error.message : "Try again."); }
    finally { pending.current = false; setBusy(false); }
  } };
}

export function confirm(title: string, message: string, action: string, proceed: () => void, destructive = true) {
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: action, style: destructive ? "destructive" : "default", onPress: proceed }]);
}

export function useDebounce(value: string) {
  const [result, setResult] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setResult(value), 220);
    return () => clearTimeout(timer);
  }, [value]);
  return value ? result : "";
}

export function Search({ value, onChange, hint = "Search" }: { value: string; onChange(value: string): void; hint?: string }) {
  return <View style={styles.search}>
    <SymbolView name="magnifyingglass" size={17} tintColor={C.secondary} accessibilityElementsHidden importantForAccessibility="no" />
    <TextInput accessibilityLabel={hint} placeholder={hint} placeholderTextColor={C.secondary} style={styles.input}
      autoCorrect={false} autoCapitalize="none" clearButtonMode="while-editing" returnKeyType="search" value={value} onChangeText={onChange} />
  </View>;
}

export function DateRow({ title, value, set }: { title: string; value: string; set(value: string): void }) {
  return <Row title={title} value={<DateTimePicker value={new Date(fromIsoDay(value))} mode="date" display="compact" accessibilityLabel={title}
    onValueChange={(_, date) => set(isoDay(date.getTime()))} />} />;
}

export function SwitchRow({ title, value, set, disabled }: { title: string; value: boolean; set(value: boolean): void; disabled?: boolean }) {
  return <Row title={title}><Toggle accessibilityLabel={title} disabled={disabled} value={value} onValueChange={set} /></Row>;
}

type Key = number | string | null;
export type Choice<KeyType extends Key> = { id: KeyType; name: string; detail?: string; leading?: ReactNode };
export function Picker<KeyType extends Key>({ title, subtitle, display, choices, value, set, fallback, disabled }: {
  subtitle?: string; display?: string;
  title: string; choices: Choice<KeyType>[]; value: KeyType; set(value: NoInfer<KeyType>): void; fallback?: string; disabled?: boolean;
}) {
  const [open, show] = useState(false);
  return <>
    <Row title={title} subtitle={subtitle} value={display ?? choices.find(item => item.id === value)?.name ?? fallback ?? "Choose"} disabled={disabled} onPress={() => show(true)} />
    {open && <ChoiceSheet title={title} choices={choices} selected={[value]} onClose={() => show(false)}
      pick={id => { set(id); show(false); }} />}
  </>;
}

export function ChoiceSheet<KeyType extends Key>({ title, choices, selected, pick, onClose, onSave, lead, header, search, footer, more }: {
  title: string; choices: Choice<KeyType>[]; selected: KeyType[]; pick(value: KeyType): void; onClose(): void;
  /** What the choice is for, above the search; it scrolls away with the list. */
  lead?: ReactNode;
  onSave?(): void; header?: ReactNode; footer?: ReactNode; more?(): void; search?: { value: string; set(value: string): void };
}) {
  const [text, setText] = useState("");
  const filtered = text.trim() ? choices.filter(item => `${item.name} ${item.detail ?? ""}`.toLowerCase().includes(text.trim().toLowerCase())) : choices;
  const finder = (search || choices.length > 8) && <View style={{ paddingHorizontal: 20, paddingBottom: 8 }}>
    <Search value={search?.value ?? text} onChange={search?.set ?? setText} />
  </View>;
  return <Sheet title={title} onClose={onClose} onSave={onSave} list>
    {!lead && finder}
    <FlatList data={filtered} keyExtractor={item => String(item.id)} contentContainerStyle={{ paddingBottom: 56 }}
      keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
      onEndReached={more} ListHeaderComponent={<>{lead}{lead && finder}{header}</>} ListFooterComponent={<>{footer}</>}
      ListEmptyComponent={header || lead ? undefined : <Text style={{ color: C.secondary, textAlign: "center", margin: 20 }}>No Matches</Text>}
      ItemSeparatorComponent={({ leadingItem }: { leadingItem?: Choice<KeyType> }) => <View style={[styles.line, leadingItem?.leading ? { marginLeft: 62 } : null]} />}
      renderItem={({ item }) => <Pressable onPress={() => pick(item.id)} accessibilityRole="button" accessibilityState={{ selected: selected.includes(item.id) }}
        style={({ pressed }) => [styles.choice, pressed && { backgroundColor: C.selected }]}>
        {item.leading}
        <View style={{ flex: 1 }}><Text numberOfLines={2} style={styles.name}>{item.name}</Text>
          {item.detail && <Text style={styles.detail}>{item.detail}</Text>}
        </View>
        {selected.includes(item.id) && <SymbolView name="checkmark" size={18} weight="semibold" tintColor={C.tint} accessibilityElementsHidden importantForAccessibility="no" />}
      </Pressable>} />
  </Sheet>;
}

const styles = StyleSheet.create({
  search: { backgroundColor: C.fill, paddingHorizontal: 12, borderRadius: 13, flexDirection: "row", alignItems: "center", gap: 7 },
  input: { flex: 1, minHeight: 40, fontSize: 17, color: C.label },
  choice: { paddingHorizontal: 20, minHeight: 50, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 12 },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 20, backgroundColor: C.separator },
  name: { color: C.label, fontSize: 17 },
  detail: { color: support, fontSize: 15 },
});
