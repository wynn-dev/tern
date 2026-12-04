import { SymbolView } from "expo-symbols";
import { Alert, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { RESPONSES } from "@/lib/calendar";
import { accessibilitySize, linesAt } from "@/lib/reader";
import type { Response } from "@/lib/types";
import { C } from "../theme";

/**
 * Yes / Maybe / No, your answer filled in: in the event and in an invite in mail. At the accessibility text sizes
 * they go one above the other, as Mail's buttons do: side by side, a third of a phone's width broke "Maybe" in three.
 */
export function Rsvp({ value, onChange, pending }: { value: Response | null; onChange: (r: Response) => void; pending?: boolean }) {
  const stacked = accessibilitySize(useWindowDimensions().fontScale);
  return (
    <View style={[styles.row, stacked && styles.column]} accessibilityRole="radiogroup" accessibilityLabel="Going?">
      {RESPONSES.map((r) => {
        const on = value === r.value;
        return (
          <Pressable
            key={r.value}
            disabled={pending}
            onPress={() => !on && onChange(r.value)}
            // 40 pt pills, 44 pt to a finger
            hitSlop={{ top: 2, bottom: 2 }}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: pending }}
            style={({ pressed }) => [styles.pill, !stacked && styles.share, on && styles.on, pressed && !on && { backgroundColor: C.selected }, pending && { opacity: 0.6 }]}
          >
            <Text style={[styles.text, on && styles.onText]}>{r.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Under your answer, once you've given one: the note that went with it, or Add a Note, as Google Calendar's "RSVP
 * with note". Either opens a prompt to write it, sent with the answer you gave; the organizer (`to`) sees it by your
 * name on the guest list.
 */
export function RsvpNote({ note, to, pending, onSend }: { note: string; to?: string; pending?: boolean; onSend: (note: string) => void }) {
  const { fontScale } = useWindowDimensions();
  const write = () =>
    Alert.prompt(
      note ? "Edit Your Note" : "Add a Note",
      to ? `${to} sees it with your answer.` : "It goes with your answer.",
      [
        { text: "Cancel", style: "cancel" },
        ...(note ? [{ text: "Remove", style: "destructive" as const, onPress: () => onSend("") }] : []),
        { text: "Send", isPreferred: true, onPress: (t?: string) => void ((t ?? "").trim() !== note && onSend((t ?? "").trim())) },
      ],
      "plain-text",
      note,
    );
  return (
    <Pressable
      onPress={write}
      disabled={pending}
      hitSlop={6}
      style={({ pressed }) => [styles.note, (pressed || pending) && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={note ? `Your note: ${note}` : "Add a Note"}
      accessibilityHint={note ? "Double tap to change it" : to ? `Sends ${to} a note with your answer` : "Sends a note with your answer"}
    >
      <SymbolView name={note ? "text.bubble.fill" : "text.bubble"} size={15} tintColor={note ? C.secondary : C.tint} style={styles.noteIcon} />
      {note ? (
        <>
          <Text style={styles.noteText} numberOfLines={linesAt(3, fontScale)}>{`“${note}”`}</Text>
          <Text style={styles.noteEdit}>Edit</Text>
        </>
      ) : (
        <Text style={styles.noteAdd}>Add a Note</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: "row", alignItems: "flex-start", gap: 8, minHeight: 32, paddingTop: 6 },
  noteIcon: { marginTop: 2 },
  noteText: { flex: 1, fontSize: 15, lineHeight: 20, color: C.secondary },
  noteEdit: { fontSize: 15, lineHeight: 20, color: C.tint },
  noteAdd: { fontSize: 15, lineHeight: 20, color: C.tint },
  row: { flexDirection: "row", gap: 8 },
  column: { flexDirection: "column" },
  share: { flex: 1 },
  pill: { minHeight: 40, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: C.fill, paddingHorizontal: 14 },
  on: { backgroundColor: C.tint },
  text: { fontSize: 16, fontWeight: "600", color: C.label },
  onText: { color: "white" },
});
