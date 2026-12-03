import { SymbolView } from "expo-symbols";
import { StyleSheet, Text, View } from "react-native";
import { useCalendarAccounts } from "@/lib/useCalendar";
import { C } from "../theme";

/**
 * Accounts that haven't given Tern their calendar, in a plain line each (their mail works all the same), and a
 * calendar Tern can't sync. Google's consent comes back to Tern on the computer, so that's where it's allowed.
 */
export function Notices() {
  const { without, broken } = useCalendarAccounts();
  if (!without.length && !broken.length) return null;
  return (
    <View style={styles.wrap}>
      {without.map((a) => (
        <View key={a.id} style={styles.line} accessibilityRole="text">
          <View style={[styles.dot, { backgroundColor: a.color }]} />
          <Text style={styles.text}>
            <Text style={styles.strong}>{a.email}</Text>'s calendar isn't allowed yet. Allow it in Calendar in Tern on your computer; mail works either way.
          </Text>
        </View>
      ))}
      {broken.map((a) => (
        <View key={a.id} style={styles.line} accessibilityRole="alert">
          <SymbolView name="exclamationmark.triangle" size={14} tintColor={C.red} />
          <Text style={[styles.text, { color: C.red }]}>
            <Text style={styles.strong}>{a.email}</Text>: {a.calendar?.error}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingVertical: 8, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  line: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  dot: { width: 9, height: 9, borderRadius: 5, marginTop: 5 },
  text: { flex: 1, fontSize: 13.5, lineHeight: 18, color: C.secondary },
  strong: { color: C.label, fontWeight: "600" },
});
