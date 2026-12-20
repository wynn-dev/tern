import { SymbolView } from "expo-symbols";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { C } from "@/components/theme";
import { pagesOf, SECTIONS, type Place, type Where } from "./sections";

/** The sidebar's width beside Money, unfolded: room for "Subscriptions" at larger text, never most of the screen. */
export const sidebarWidth = (width: number, fontScale = 1) => Math.round(Math.min(300, Math.max(220, width * 0.26) * Math.min(fontScale, 1.3)));

/**
 * Money's places down the side, unfolded, as Mail's list sits beside its reader: an SF Symbol and a word per row, the
 * current one filled. The open section lists its own pages (report types, Settings' parts) indented under it, as Tern's sidebar
 * does on the computer; its row is the way back out of them. Each row is a button VoiceOver reads with its state; the
 * column is Tern's, not Money's, so it stays put while Money loads a page.
 */
export function Sidebar({ where, bottom, owner, onGo }: { where: Where; bottom: number; owner: boolean; onGo: (to: Place) => void }) {
  const { width, fontScale } = useWindowDimensions();
  return (
    <View style={[styles.column, { width: sidebarWidth(width, fontScale) }]}>
      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: bottom + 16 }}>
        {SECTIONS.map(s => {
          const open = s.to === where.section;
          const pages = open ? pagesOf(s.to, owner) : [];
          // the section's row is filled when Money shows the section itself; inside one of its pages, that page is
          const on = open && !(pages.length && where.page);
          return (
            <View key={s.to}>
              <Pressable onPress={() => onGo(s.to)} accessibilityRole="button" accessibilityState={{ selected: on, expanded: pages.length ? true : undefined }}
                accessibilityLabel={s.label} style={({ pressed }) => [styles.row, (on || pressed) && styles.on]}>
                <SymbolView name={s.icon} size={20} weight={open ? "semibold" : "regular"} tintColor={C.label} style={styles.icon} />
                <Text numberOfLines={1} style={[styles.label, open && styles.strong]}>{s.label}</Text>
              </Pressable>
              {pages.map(p => {
                const here = p.to === where.page;
                return (
                  <Pressable key={p.to} onPress={() => onGo(p.to)} accessibilityRole="button" accessibilityState={{ selected: here }}
                    accessibilityLabel={p.label} accessibilityHint={`In ${s.label}`} style={({ pressed }) => [styles.row, styles.page, (here || pressed) && styles.on]}>
                    <Text numberOfLines={1} style={[styles.label, styles.pageLabel, here && styles.strong]}>{p.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Tern's own column beside a pane, as Mail's list beside its reader: the screen's ground, a hairline between
  column: { backgroundColor: C.bg, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: C.separator },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, marginHorizontal: 10, paddingHorizontal: 12, borderRadius: 10 },
  // under the section's word, past its symbol
  page: { paddingLeft: 48 },
  on: { backgroundColor: C.selected },
  icon: { width: 24, height: 24 },
  label: { flex: 1, color: C.label, fontSize: 17 },
  pageLabel: { fontSize: 15 },
  strong: { fontWeight: "600" },
});
