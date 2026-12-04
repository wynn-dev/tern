import { router, Stack } from "expo-router";
import { SymbolView } from "expo-symbols";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Toggle } from "@/components/Toggle";
import { useSheetInsets } from "@/lib/useSheetInsets";
import { C, GROUP_RADIUS } from "@/components/theme";
import { calendarKey, calName, KIND_LABEL, viewOnlyReason } from "@/lib/calendar";
import type { Calendar } from "@/lib/types";
import { setShown, useCalendarAccounts, useCalendars } from "@/lib/useCalendar";

const ORDER: Record<Calendar["kind"], number> = { primary: 0, own: 1, shared: 2, subscribed: 3, holiday: 4, birthdays: 5 };

/** Every calendar of every account, each with a switch: the ones off stay off the calendar here and in Tern on the computer. */
export default function Calendars() {
  // folded, the Duo's rail runs down the right edge, over the sheet: the groups stop short of it, as Settings' do
  const { left, right } = useSheetInsets();
  const { data, isLoading } = useCalendars();
  const { accounts } = useCalendarAccounts();
  const cals = data?.calendars ?? [];

  return (
    <>
      <Stack.Screen options={{ title: "Calendars", headerLargeTitle: false }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="prominent" onPress={() => router.back()} accessibilityLabel="Done" />
      </Stack.Toolbar>
      <ScrollView style={{ backgroundColor: C.groupedBg }} contentContainerStyle={[styles.page, { paddingLeft: 16 + left, paddingRight: 16 + right }]} contentInsetAdjustmentBehavior="automatic" onAccessibilityEscape={() => router.back()}>
        {isLoading ? <ActivityIndicator style={{ marginTop: 40 }} /> : null}
        {accounts.map((a) => {
          const mine = cals.filter((c) => c.account_id === a.id).sort((x, y) => ORDER[x.kind] - ORDER[y.kind] || x.name.localeCompare(y.name));
          const without = a.calendar && !a.calendar.granted;
          if (!mine.length && !without) return null;
          return (
            <View key={a.id} style={styles.section}>
              <View style={styles.sectionHead}>
                <View style={[styles.accountDot, { backgroundColor: a.color }]} />
                <Text style={styles.sectionTitle} numberOfLines={1}>
                  {a.email}
                </Text>
              </View>
              {without ? (
                <Text style={styles.without}>Tern doesn't have this account's calendar yet. Open Calendar in Tern on your computer and choose Allow calendar access. Mail works either way.</Text>
              ) : (
                <View style={styles.group}>
                  {mine.map((c, i) => {
                    const reason = viewOnlyReason(c);
                    return (
                      // the whole row turns it on and off, as in Settings, and reads as one switch to VoiceOver
                      <Pressable
                        key={calendarKey(c)}
                        style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}
                        onPress={() => void setShown(c, !c.shown)}
                        accessibilityRole="switch"
                        accessibilityState={{ checked: !!c.shown }}
                        accessibilityLabel={[calName(c, a), KIND_LABEL[c.kind], reason ? "View only" : "", c.error ?? ""].filter(Boolean).join(", ")}
                      >
                        <View style={[styles.swatch, { backgroundColor: c.color }, !c.shown && styles.off]} />
                        <View style={[styles.rowInner, i < mine.length - 1 && styles.sep]}>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={[styles.name, !c.shown && { color: C.secondary }]} numberOfLines={1}>
                              {calName(c, a)}
                            </Text>
                            <View style={styles.sub}>
                              {reason ? <SymbolView name={c.kind === "subscribed" ? "dot.radiowaves.up.forward" : "lock.fill"} size={10} tintColor={C.secondary} /> : null}
                              <Text style={styles.subText} numberOfLines={1}>
                                {KIND_LABEL[c.kind]}
                                {reason ? " · View only" : ""}
                              </Text>
                            </View>
                            {c.error ? (
                              <Text style={styles.error} numberOfLines={2}>
                                {c.error}
                              </Text>
                            ) : null}
                          </View>
                          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                            <Toggle value={!!c.shown} onValueChange={(on) => void setShown(c, on)} />
                          </View>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })}
        {!isLoading && !cals.length && !accounts.some((a) => a.calendar && !a.calendar.granted) ? <Text style={styles.without}>No calendars yet. They appear once Tern has synced them.</Text> : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 24, paddingBottom: 40 },
  section: { gap: 8 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 16 },
  accountDot: { width: 8, height: 8, borderRadius: 4 },
  sectionTitle: { fontSize: 13, fontWeight: "600", color: C.secondary, flex: 1 },
  group: { backgroundColor: C.cell, borderRadius: GROUP_RADIUS, overflow: "hidden", borderCurve: "continuous" },
  row: { flexDirection: "row", alignItems: "center", paddingLeft: 16, gap: 12 },
  rowInner: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingRight: 16, minHeight: 56 },
  sep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  swatch: { width: 14, height: 14, borderRadius: 4 },
  off: { opacity: 0.35 },
  name: { fontSize: 17, color: C.label },
  sub: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  subText: { fontSize: 13, color: C.secondary },
  error: { fontSize: 13, color: C.red, marginTop: 2 },
  without: { fontSize: 14, lineHeight: 19, color: C.secondary, marginHorizontal: 16 },
});
