import Constants from "expo-constants";
import { router, Stack } from "expo-router";
import { SymbolView } from "expo-symbols";
import { ActionSheetIOS, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { explainOffline } from "@/components/offline";
import { C, GROUP_RADIUS } from "@/components/theme";
import { signOut, useAccounts } from "@/lib/client";
import { addressLines } from "@/lib/a11y";
import { useConnection } from "@/lib/connection";
import { messageDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Account } from "@/lib/types";

function Section({ title, footer, children }: { title?: string; footer?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      {title ? <Text style={styles.sectionTitle} accessibilityRole="header">{title}</Text> : null}
      <View style={styles.group}>{children}</View>
      {footer ? <Text style={styles.footer}>{footer}</Text> : null}
    </View>
  );
}

/** A grouped row; only one with `onPress` is a button (a disabled one would read as dimmed to VoiceOver). */
function Row({ children, last, onPress, hint }: { children: React.ReactNode; last?: boolean; onPress?: () => void; hint?: string }) {
  const inner = <View style={[styles.rowInner, !last && styles.rowSep]}>{children}</View>;
  if (!onPress) return <View style={styles.row} accessible>{inner}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityHint={hint} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}>
      {inner}
    </Pressable>
  );
}

/** What Tern has of an account, as iOS lists an account's Mail, Calendars: its calendar once allowed, mail only until the calendar's allowed (mail works either way); "" on an older Tern. */
const accountReach = (a: Account) => (!a.calendar ? "" : !a.calendar.granted ? "Mail · Calendar not allowed" : a.calendar.status === "error" ? "Mail · Calendar can't sync" : "Mail, Calendar");

/** `mymac.tail1234.ts.net:7420`, without the scheme. */
const hostOf = (server: string) => server.replace(/^https?:\/\//, "");

/** This phone's connection and Tern's accounts; unpairing forgets the token on this iPhone (a
 * phone's token can't revoke devices; Tern's Settings on the computer can). */
export default function Settings() {
  const { left, right } = useSafeAreaInsets();
  const lines = addressLines(useWindowDimensions().fontScale);
  const pairing = useSession((s) => s.pairing);
  const { online, lastSeen } = useConnection();
  const accounts = useAccounts();
  const list = accounts.data?.accounts ?? [];
  // the build number from the build itself: after an over-the-air update, expoConfig is the update's, built without one
  const version = `${Constants.expoConfig?.version ?? ""} (${Constants.platform?.ios?.buildNumber ?? "dev"})`;

  const unpair = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: "This iPhone stops showing mail until you pair it again. To cut off its key as well, unpair it in Tern's Settings › Phone on the computer.",
        options: ["Unpair This iPhone", "Cancel"],
        destructiveButtonIndex: 0,
        cancelButtonIndex: 1,
      },
      async (i) => {
        if (i !== 0) return;
        router.dismissAll();
        await signOut();
      },
    );

  return (
    <>
      {/* a sheet you can also leave without the swipe (VoiceOver, Switch Control), as Compose can */}
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" onPress={() => router.back()} accessibilityLabel="Close" />
      </Stack.Toolbar>
      <ScrollView style={{ backgroundColor: C.groupedBg }} contentContainerStyle={[styles.page, { paddingLeft: 16 + left, paddingRight: 16 + right }]} contentInsetAdjustmentBehavior="automatic">
        <Section title="Tern" footer={pairing?.token ? "Paired with its own key, kept in this iPhone's Keychain." : "Tern runs on this device, so it needs no pairing."}>
          <Row last onPress={online ? undefined : explainOffline} hint="Shows why, and tries again">
            <SymbolView name={online ? "desktopcomputer" : "wifi.exclamationmark"} size={22} tintColor={online ? C.secondary : C.orange} accessibilityElementsHidden />
            <View style={{ flex: 1 }}>
              <Text style={styles.label} numberOfLines={lines}>
                {pairing ? hostOf(pairing.server) : ""}
              </Text>
              <Text style={styles.sub}>{online ? "Connected" : lastSeen ? `Can't reach it · last connected ${messageDate(lastSeen).replace(/^Today at /, "")}` : "Can't reach it"}</Text>
            </View>
            {online ? null : <SymbolView name="info.circle" size={20} tintColor={C.tint} accessibilityElementsHidden />}
          </Row>
        </Section>
        <Section
          title="Accounts"
          footer={list.some((a) => a.calendar && !a.calendar.granted) ? "Add accounts, change their colours and allow their calendars in Tern on your computer." : "Add accounts and change their colours in Tern on your computer."}
        >
          {list.map((a, i) => (
            <Row key={a.id} last={i === list.length - 1}>
              <View style={[styles.dot, { backgroundColor: a.color }]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.label} numberOfLines={lines}>
                  {a.email}
                </Text>
                {a.error ? (
                  <Text style={[styles.sub, { color: C.red }]} numberOfLines={2}>
                    {a.error}
                  </Text>
                ) : (
                  // what Tern has of it: mail always, its calendar once allowed on the computer
                  <Text style={styles.sub} numberOfLines={2}>
                    {[a.name, accountReach(a)].filter(Boolean).join(" · ")}
                  </Text>
                )}
              </View>
            </Row>
          ))}
          {!list.length ? (
            <Row last>
              <Text style={styles.sub}>{accounts.isPending ? "Loading…" : accounts.isError ? "Accounts show once Tern can be reached." : "No accounts yet. Add one in Tern on your computer."}</Text>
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
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingVertical: 12, paddingHorizontal: 16, gap: 6, maxWidth: 680, width: "100%", alignSelf: "center" },
  section: { marginBottom: 22 },
  sectionTitle: { fontSize: 13, color: C.secondary, textTransform: "uppercase", marginLeft: 16, marginBottom: 7 },
  group: { backgroundColor: C.cell, borderRadius: GROUP_RADIUS, overflow: "hidden", borderCurve: "continuous" },
  footer: { fontSize: 13, color: C.secondary, marginHorizontal: 16, marginTop: 7, lineHeight: 18 },
  row: { paddingLeft: 16 },
  rowInner: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingRight: 16, paddingVertical: 10 },
  rowSep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  label: { fontSize: 17, color: C.label },
  value: { flex: 1, fontSize: 17, color: C.label },
  sub: { fontSize: 14, color: C.secondary, marginTop: 1 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  version: { fontSize: 13, color: C.secondary, textAlign: "center", marginTop: 4 },
});
