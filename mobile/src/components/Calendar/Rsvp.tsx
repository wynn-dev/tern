import { Pressable, StyleSheet, Text, View } from "react-native";
import { RESPONSES } from "@/lib/calendar";
import type { Response } from "@/lib/types";
import { C } from "../theme";

/** Yes / Maybe / No, your answer filled in: in the event and in an invite in mail. */
export function Rsvp({ value, onChange, pending }: { value: Response | null; onChange: (r: Response) => void; pending?: boolean }) {
  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Going?">
      {RESPONSES.map((r) => {
        const on = value === r.value;
        return (
          <Pressable
            key={r.value}
            disabled={pending}
            onPress={() => !on && onChange(r.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: pending }}
            style={({ pressed }) => [styles.pill, on && styles.on, pressed && !on && { backgroundColor: C.selected }, pending && { opacity: 0.6 }]}
          >
            <Text style={[styles.text, on && styles.onText]}>{r.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 8 },
  pill: { flex: 1, minHeight: 40, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: C.fill, paddingHorizontal: 14 },
  on: { backgroundColor: C.tint },
  text: { fontSize: 16, fontWeight: "600", color: C.label },
  onText: { color: "white" },
});
