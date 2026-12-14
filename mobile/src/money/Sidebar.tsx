import { SymbolView } from "expo-symbols";
import { PlatformColor, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { C } from "@/components/theme";
import { SECTIONS, type Section } from "./sections";

/** The sidebar's width beside Money, unfolded: room for "Subscriptions" at larger text, never most of the screen. */
export const sidebarWidth = (width: number, fontScale = 1) => Math.round(Math.min(300, Math.max(220, width * 0.26) * Math.min(fontScale, 1.3)));

/**
 * Money's places down the side, unfolded, as an iPad app's sidebar: an SF Symbol and a word per row, the current one
 * filled. Each row is a button VoiceOver reads with its state; the column is Tern's, not Money's, so it stays put while
 * Money loads a page.
 */
export function Sidebar({ current, top, bottom, onGo }: { current: Section; top: number; bottom: number; onGo: (to: Section) => void }) {
  const { width, fontScale } = useWindowDimensions();
  return (
    <View style={[styles.column, { width: sidebarWidth(width, fontScale) }]}>
      <ScrollView contentContainerStyle={{ paddingTop: top + 8, paddingBottom: bottom + 16 }}>
        {SECTIONS.map(s => {
          const on = s.to === current;
          return (
            <Pressable key={s.to} onPress={() => onGo(s.to)} accessibilityRole="button" accessibilityState={{ selected: on }}
              accessibilityLabel={s.label} style={({ pressed }) => [styles.row, (on || pressed) && styles.on]}>
              <SymbolView name={s.icon} size={20} weight={on ? "semibold" : "regular"} tintColor={C.tint} style={styles.icon} />
              <Text numberOfLines={1} style={[styles.label, on && styles.strong]}>{s.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // iOS sidebars' grey, which Money's own --sidebar matches on the phone
  column: { backgroundColor: PlatformColor("secondarySystemBackground"), borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: C.separator },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, marginHorizontal: 10, paddingHorizontal: 12, borderRadius: 10 },
  on: { backgroundColor: C.selected },
  icon: { width: 24, height: 24 },
  label: { flex: 1, color: C.label, fontSize: 17 },
  strong: { fontWeight: "600" },
});
