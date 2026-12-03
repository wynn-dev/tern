import Constants from "expo-constants";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { ActionSheetIOS, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/components/theme";
import { queryClient, useAccounts } from "@/lib/client";
import { useSession } from "@/lib/session";

function Section({ title, footer, children }: { title?: string; footer?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      {title ? <Text style={styles.sectionTitle}>{title}</Text> : null}
      <View style={styles.group}>{children}</View>
      {footer ? <Text style={styles.footer}>{footer}</Text> : null}
    </View>
  );
}

function Row({ children, last, onPress }: { children: React.ReactNode; last?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}>
      <View style={[styles.rowInner, !last && styles.rowSep]}>{children}</View>
    </Pressable>
  );
}

/** This phone's connection and Tern's accounts; unpairing forgets the token on this iPhone (a
 * phone's token can't revoke devices; Tern's Settings on the computer can). */
export default function Settings() {
  const { left, right } = useSafeAreaInsets();
  const pairing = useSession((s) => s.pairing);
  const forget = useSession((s) => s.forget);
  const accounts = useAccounts();
  const list = accounts.data?.accounts ?? [];
  // the build number from the build itself: after an over-the-air update, expoConfig is the update's, built without one
  const version = `${Constants.expoConfig?.version ?? ""} (${Constants.platform?.ios?.buildNumber ?? "dev"})`;

  const unpair = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Tern on this iPhone stops until you pair it again. To revoke its key too, remove the phone in Tern's Settings on the computer.", options: ["Unpair This iPhone", "Cancel"], destructiveButtonIndex: 0, cancelButtonIndex: 1 },
      async (i) => {
        if (i !== 0) return;
        queryClient.clear();
        router.dismissAll();
        await forget();
      },
    );

  return (
    <ScrollView style={{ backgroundColor: C.groupedBg }} contentContainerStyle={[styles.page, { paddingLeft: 16 + left, paddingRight: 16 + right }]} contentInsetAdjustmentBehavior="automatic">
      <Section title="Server" footer={pairing?.token ? "Paired with its own key, kept in this iPhone's Keychain." : "On this device, no pairing needed."}>
        <Row last>
          <SymbolView name="server.rack" size={20} tintColor={C.secondary} />
          <Text style={styles.value} numberOfLines={1}>
            {pairing?.server}
          </Text>
          <View style={[styles.status, { backgroundColor: accounts.isError ? "#ff453a" : "#30d158" }]} />
        </Row>
      </Section>
      <Section title="Accounts" footer="Add accounts and change their colours in Tern on your computer.">
        {list.map((a, i) => (
          <Row key={a.id} last={i === list.length - 1}>
            <View style={[styles.dot, { backgroundColor: a.color }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.label} numberOfLines={1}>
                {a.email}
              </Text>
              {a.error ? (
                <Text style={[styles.sub, { color: C.red }]} numberOfLines={2}>
                  {a.error}
                </Text>
              ) : a.name ? (
                <Text style={styles.sub}>{a.name}</Text>
              ) : null}
            </View>
          </Row>
        ))}
        {!list.length ? (
          <Row last>
            <Text style={styles.sub}>{accounts.isPending ? "Loading…" : "No accounts yet"}</Text>
          </Row>
        ) : null}
      </Section>
      <Section>
        <Row last onPress={unpair}>
          <Text style={[styles.label, { color: C.red, flex: 1, textAlign: "center" }]}>Unpair This iPhone</Text>
        </Row>
      </Section>
      <Text style={styles.version}>Tern {version}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingVertical: 12, paddingHorizontal: 16, gap: 6, maxWidth: 680, width: "100%", alignSelf: "center" },
  section: { marginBottom: 22 },
  sectionTitle: { fontSize: 13, color: C.secondary, textTransform: "uppercase", marginLeft: 16, marginBottom: 7 },
  group: { backgroundColor: C.cell, borderRadius: 26, overflow: "hidden", borderCurve: "continuous" },
  footer: { fontSize: 13, color: C.secondary, marginHorizontal: 16, marginTop: 7, lineHeight: 18 },
  row: { paddingLeft: 16 },
  rowInner: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingRight: 16, paddingVertical: 10 },
  rowSep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  label: { fontSize: 17, color: C.label },
  value: { flex: 1, fontSize: 17, color: C.label },
  sub: { fontSize: 14, color: C.secondary, marginTop: 1 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  status: { width: 9, height: 9, borderRadius: 5 },
  version: { fontSize: 13, color: C.tertiary, textAlign: "center", marginTop: 4 },
});
