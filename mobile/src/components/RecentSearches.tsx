import { SymbolView } from "expo-symbols";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useRecentList, useRecentSearches } from "@/lib/recentSearches";
import { C } from "./theme";

/**
 * Over the list while the search field is up and empty, as in Mail: the searches you ran last, a tap runs one again,
 * and Clear forgets them. Nothing shows until there's one to offer.
 */
export function RecentSearches({ onPick }: { onPick: (q: string) => void }) {
  const list = useRecentList();
  const clear = useRecentSearches((s) => s.clear);
  if (!list.length) return null;
  return (
    // over the list, and VoiceOver's too: its rows under the overlay aren't reached by a swipe (the search field is
    // in the bar, not a sibling, so it still is)
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={styles.over} accessibilityViewIsModal>
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">
            Recent Searches
          </Text>
          <Pressable onPress={clear} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear Recent Searches" style={({ pressed }) => pressed && { opacity: 0.4 }}>
            <Text style={styles.clear}>Clear</Text>
          </Pressable>
        </View>
        {list.map((q, i) => (
          <Pressable key={q} onPress={() => onPick(q)} accessibilityRole="button" accessibilityLabel={q} accessibilityHint="Searches for this again" style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}>
            <SymbolView name="clock.arrow.circlepath" size={17} tintColor={C.secondary} style={styles.icon} />
            <Text style={[styles.text, i > 0 && styles.line]} numberOfLines={1}>
              {q}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  over: { ...StyleSheet.absoluteFill, backgroundColor: C.bg },
  head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingLeft: 28, paddingRight: 20, paddingTop: 12, paddingBottom: 4 },
  title: { flexShrink: 1, fontSize: 20, fontWeight: "700", color: C.label },
  clear: { fontSize: 17, color: C.tint },
  row: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingLeft: 28 },
  icon: { width: 22, height: 22, marginRight: 12 },
  // the lines between them start at the words, as Mail's do
  text: { flex: 1, fontSize: 17, color: C.label, paddingVertical: 11, paddingRight: 20 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.separator },
});
