import { SymbolView } from "expo-symbols";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import type { Account } from "@/lib/types";
import { useCalendarAccounts } from "@/lib/useCalendar";
import { C } from "../theme";

// one line however large the text: the calendar under it is what the screen is for
const MAX_SCALE = 1.4;

/**
 * Accounts that haven't given Tern their calendar, and a calendar Tern can't sync: a line each, the why a tap away.
 * Their mail works all the same. Google's consent comes back to Tern on the computer, so that's where it's allowed.
 */
export function Notices() {
  const { without, broken } = useCalendarAccounts();
  if (!without.length && !broken.length) return null;
  return (
    <View style={styles.wrap}>
      {without.map((a) => (
        <Line
          key={a.id}
          account={a}
          state="Calendar not allowed"
          lead={<View style={[styles.dot, { backgroundColor: a.color }]} />}
          title={`Allow ${a.email}'s calendar`}
          why="Open Calendar in Tern on your computer and allow this account's calendar there. Its mail works either way."
        />
      ))}
      {broken.map((a) => (
        <Line
          key={a.id}
          account={a}
          state="Calendar can't sync"
          lead={<SymbolView name="exclamationmark.triangle.fill" size={13} tintColor={C.red} />}
          title={`${a.email}'s calendar can't sync`}
          why={a.calendar?.error ?? ""}
          alert
        />
      ))}
    </View>
  );
}

function Line({ account, state, lead, title, why, alert }: { account: Account; state: string; lead: React.ReactNode; title: string; why: string; alert?: boolean }) {
  return (
    <Pressable
      onPress={() => Alert.alert(title, why)}
      style={({ pressed }) => [styles.line, pressed && { opacity: 0.5 }]}
      accessibilityRole={alert ? "alert" : "button"}
      accessibilityLabel={`${account.email}: ${state}`}
      accessibilityHint={alert ? "Shows the error" : "Shows how to allow it"}
    >
      <View style={styles.lead}>{lead}</View>
      <Text style={styles.text} numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE}>
        <Text style={styles.strong}>{account.email}</Text> · <Text style={alert && { color: C.red }}>{state}</Text>
      </Text>
      <SymbolView name="info.circle" size={16} tintColor={C.tertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  line: { flexDirection: "row", gap: 10, alignItems: "center", minHeight: 32 },
  lead: { width: 13, alignItems: "center" },
  dot: { width: 9, height: 9, borderRadius: 5 },
  text: { flex: 1, fontSize: 13.5, color: C.secondary },
  strong: { color: C.label, fontWeight: "600" },
});
