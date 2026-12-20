import Segments, { type SegmentedControlProps } from "@react-native-segmented-control/segmented-control";
import { SymbolView } from "expo-symbols";
import { useRef, type ComponentType, type ReactNode } from "react";
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";
import { openEvents } from "@/app/calendar";
import { C, GROUP_RADIUS } from "@/components/theme";
import { eventKey, title, whenText } from "@/lib/calendar";
import { listDate, participantsLine, subjectOf } from "@/lib/format";
import { threadKey } from "@/lib/types";
import type { createFind } from "./find";
import { amountText, transactionDay } from "./format";
import type { Access } from "./transport";

const SegmentedControl = Segments as unknown as ComponentType<SegmentedControlProps>;
const scopes = ["all", "mail", "calendar", "money"] as const;
const labels = ["All", "Mail", "Calendar", "Money"];

export function moneyNotice(access?: Access) {
  switch (access?.state) {
    case "unlinked": return "Allow Money on this iPhone";
    case "revoked": return "Money access ended";
    case "unavailable": return "Money is unavailable";
  }
}

function Section({ name, icon, rows, empty, retry }: {
  name: string; icon: "envelope.fill" | "calendar" | "creditcard.fill"; rows?: ReactNode[] | null; empty?: string; retry?: () => void;
}) {
  return (
    <View style={styles.group}>
      <View style={styles.heading}>
        <SymbolView name={icon} tintColor={C.tint} size={19} />
        <Text style={styles.name} accessibilityRole="header">{name}</Text>
        {rows === undefined && !empty ? <ActivityIndicator /> : null}
      </View>
      {rows?.length ? rows : (
        <View style={styles.empty}>
          <Text style={styles.sub}>{empty ?? (rows === null ? `Couldn’t search ${name}` : rows ? "No matches" : "Searching…")}</Text>
          {retry ? <Pressable hitSlop={10} accessibilityRole="button" onPress={retry}><Text style={styles.retry}>Try Again</Text></Pressable> : null}
        </View>
      )}
    </View>
  );
}

function Hit({ name, line, end, onPress }: { name: string; line: string; end?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[name, line, end].filter(Boolean).join(", ")} style={({ pressed }) => [styles.hit, pressed && { backgroundColor: C.selected }]}
      onPress={() => { Keyboard.dismiss(); onPress(); }}>
      <View style={styles.copy}>
        <Text style={styles.title} numberOfLines={2}>{name}</Text>
        <Text style={styles.sub} numberOfLines={2}>{line}</Text>
      </View>
      {end ? <Text style={styles.end} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{end}</Text> : null}
      <SymbolView name="chevron.right" size={12} weight="semibold" tintColor={C.tertiary} />
    </Pressable>
  );
}

export function Results({ find }: { find: ReturnType<typeof createFind> }) {
  const { text, results, access, scope } = useStore(find.store);
  const list = useRef<ScrollViewInstance>(null);
  const restore = useRef({ offset: find.position(), scope, text });
  const q = text.trim();
  const index = scopes.indexOf(scope);
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={styles.root}>
      <View style={styles.tools}>
        <View style={styles.field}>
          <SymbolView name="magnifyingglass" size={18} tintColor={C.secondary} />
          <TextInput autoFocus={!text} accessibilityLabel="Find" placeholder={index ? `Find in ${labels[index]}` : "Mail, Calendar and Money"}
            value={text} returnKeyType="search" clearButtonMode="always" autoCorrect={false} autoComplete="off" importantForAutofill="no"
            spellCheck={false} autoCapitalize="none" maxLength={200} style={styles.input} onChangeText={value => find.edit(value)} onSubmitEditing={find.submit} />
        </View>
        <SegmentedControl values={labels} selectedIndex={index} onChange={e => find.scope(scopes[e.nativeEvent.selectedSegmentIndex])} />
      </View>
      <ScrollView ref={list} automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
        onScroll={event => find.remember(event.nativeEvent.contentOffset.y)} scrollEventThrottle={64}
        onContentSizeChange={() => {
          const saved = restore.current;
          if (!saved.offset || scope !== saved.scope || text !== saved.text ||
            ((scope === "all" || scope === "mail") && results.mail === undefined) ||
            ((scope === "all" || scope === "calendar") && results.calendar === undefined) ||
            ((scope === "all" || scope === "money") && access?.state === "linked" && results.money === undefined)) return;
          list.current?.scrollTo({ y: saved.offset, animated: false });
          saved.offset = 0;
        }} contentContainerStyle={[styles.list, { paddingBottom: bottom + 18 }]}>
        {!q ? <Text style={styles.hint}>{scope === "all" ? "Search all mail and calendars, plus Money when linked." : `Only ${labels[index]} will be searched.`} Find doesn’t save searches.</Text> : null}
        {q && (scope === "all" || scope === "mail") ? <Section name="Mail" icon="envelope.fill" rows={results.mail === null ? null : results.mail?.map(t => (
          <Hit key={threadKey(t)} name={subjectOf(t.subject)} line={participantsLine(t)} end={listDate(t.last_date)} onPress={() => find.read(t.account_id, t.thread_id)} />
        ))} /> : null}
        {q && (scope === "all" || scope === "calendar") ? <Section name="Calendar" icon="calendar" rows={results.calendar === null ? null : results.calendar?.map(e => (
          <Hit key={eventKey(e)} name={title(e)} line={whenText(e, true)} onPress={() => openEvents([e])} />
        ))} /> : null}
        {(q || (scope === "money" && moneyNotice(access))) && (scope === "all" || scope === "money") ? <Section name="Money" icon="creditcard.fill"
          empty={moneyNotice(access)} retry={access?.state === "unavailable" ? find.refresh : undefined} rows={results.money?.map(t => (
            <Hit key={t.id} name={t.title} line={transactionDay(t.date)} end={amountText(t)} onPress={() => void find.open(t.id)} />
          ))} /> : null}
        {q && (scope === "all" || scope === "calendar") ? <Text style={styles.hint}>Nearest 10 events, from 30 days ago to a year ahead</Text> : null}
        {q && (scope === "all" || scope === "mail") ? <Text style={styles.hint}>Latest 10 emails, excluding Spam and Trash</Text> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.groupedBg },
  tools: { gap: 12, paddingVertical: 12, marginHorizontal: 16, alignSelf: "center", width: "91%", maxWidth: 650 },
  field: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 13, paddingRight: 6, backgroundColor: C.fill, borderRadius: 16 },
  input: { flex: 1, minHeight: 44, color: C.label, fontSize: 17 },
  list: { gap: 10, paddingTop: 6, alignSelf: "center", width: "91%", maxWidth: 650 },
  group: { backgroundColor: C.cell, borderRadius: GROUP_RADIUS, overflow: "hidden" },
  heading: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 18, paddingVertical: 7 },
  name: { fontSize: 18, color: C.label, fontWeight: "700" },
  copy: { flex: 1, gap: 3 },
  title: { color: C.label, fontSize: 17, fontWeight: "500" },
  sub: { color: C.secondary, fontSize: 15, flexShrink: 1 },
  hint: { color: C.secondary, fontSize: 15, paddingHorizontal: 6 },
  retry: { color: C.tint, fontSize: 15 },
  hit: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, minHeight: 48, paddingVertical: 6, borderTopColor: C.separator, borderTopWidth: StyleSheet.hairlineWidth },
  empty: { flexDirection: "row", gap: 12, alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingBottom: 16 },
  end: { color: C.secondary, fontSize: 15, fontVariant: ["tabular-nums"], maxWidth: "40%" },
});
