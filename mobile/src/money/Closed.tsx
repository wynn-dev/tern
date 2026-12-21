import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Empty } from "@/components/EmptyState";
import { C } from "@/components/theme";
import { support } from "./design";
import { formatDayTime } from "./insights/format";
import { moneyNotice } from "./Results";
import { protectedServer, type Access } from "./transport";

/** What Money says with no pairing to reach it through. */
export const PAIR_FIRST = "Pair with Tern from Settings › Phone over HTTPS or Tailscale.";

/** What Unlink Money asks before it unlinks this iPhone. */
export const UNLINK_MESSAGE = "Unsaved Money changes will be lost. You can allow Money again in the owner’s Tern settings. Mail and Calendar stay paired.";

/** Money while it can't open here: checking, not linked yet, revoked, or unavailable, and what to do about it. */
export function Closed({ access, retry, server }: { access?: Access; retry: () => void; server: string }) {
  const { bottom } = useSafeAreaInsets();
  const linked = access?.state === "linked";
  const unavailable = !access || linked || access.state === "unavailable";
  const adoption = access?.state === "unavailable" && access.reason === "adoption";
  const phone = access && !unavailable ? access.phone : undefined;
  return (
    <ScrollView contentContainerStyle={[styles.center, { paddingBottom: bottom + 24 }]}>
      <View style={styles.notice}>
        <Empty icon={unavailable ? "creditcard" : "lock"} busy={!access}
          title={adoption ? "Money Needs Attention" : moneyNotice(access) ?? (linked ? "Money is unavailable" : "Checking access…")}
          line={!protectedServer(server) || (access?.state === "unavailable" && access.reason === "transport") ? "Pair with Tern over HTTPS or Tailscale to use Money. Mail and Calendar still work here." :
            !access ? undefined : adoption ? "Tern couldn’t open your ledger, and nothing was changed. Mail and Calendar still work here." :
            unavailable ? "Check that Tern is up to date and running. Mail and Calendar still work without Money." :
            phone ? `In Tern’s browser settings, open Phone and allow Money for “${phone.name}”. Check the pairing date below. Money will open here automatically.` :
            "Make sure Tern is up to date on your computer. You can allow this iPhone in the Money owner’s Settings › Phone."} />
        {phone && <Text style={styles.label}>Paired {formatDayTime(new Date(phone.pairedAt).toISOString())}</Text>}
        {access && unavailable ? <Pressable onPress={retry} accessibilityRole="button" style={styles.retry}>
          <Text style={styles.button}>Try Again</Text>
        </Pressable> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, justifyContent: "center", alignItems: "center", paddingVertical: 24 },
  notice: { maxWidth: 430, alignItems: "center", gap: 16 },
  label: { color: support, textAlign: "center", fontSize: 15 },
  retry: { backgroundColor: C.fill, borderRadius: 26, minHeight: 46, justifyContent: "center", paddingHorizontal: 22 },
  button: { color: C.tint, fontWeight: "600", fontSize: 17 },
});
