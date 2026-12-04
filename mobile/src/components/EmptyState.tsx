import { SymbolView } from "expo-symbols";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { C } from "./theme";

type Props = { icon: Parameters<typeof SymbolView>[0]["name"]; title: string; line?: string; tint?: typeof C.label; busy?: boolean };

/**
 * An empty list's message, an icon over a title and a line, centred in whatever box it's given. For a list that
 * scrolls under the header and the bars, lay it over the list in the part you can see (ThreadList does), not in the
 * list: there it sits low, and moves when you drag.
 */
export function Empty({ icon, title, line, tint, busy }: Props) {
  return (
    // one thing to VoiceOver: the title and its line together, the icon left out
    <View style={styles.center} accessible accessibilityLabel={line ? `${title}. ${line}` : title}>
      <SymbolView name={icon} size={44} tintColor={tint ?? C.tertiary} weight="light" />
      <Text style={styles.title}>{title}</Text>
      {line ? <Text style={styles.line}>{line}</Text> : null}
      {/* still on its way (a first sync): a spinner under it says it's not stuck */}
      {busy ? <ActivityIndicator style={styles.busy} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // grows to fill its box but never below its own height (flex: 1 sized it from nothing, so at the larger text sizes
  // its words ran out of a box that only had a minHeight, under the calendar's Try Again)
  center: { flexGrow: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, gap: 8 },
  title: { fontSize: 20, fontWeight: "600", color: C.label, marginTop: 6, textAlign: "center" },
  line: { fontSize: 15, color: C.secondary, textAlign: "center" },
  busy: { marginTop: 8 },
});
