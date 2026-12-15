import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Empty } from "@/components/EmptyState";
import { C } from "@/components/theme";
import { moneyNotice } from "./Results";
import { protectedServer, type Access } from "./transport";

/** What Money says with no pairing to reach it through. */
export const PAIR_FIRST = "Use a pairing code from Tern’s Settings › Phone. Money also needs its own approval on the computer running Tern.";

/** What Unlink Money asks before it unlinks this iPhone. */
export const UNLINK_MESSAGE = "Unsaved Money changes will be lost. This iPhone will need approval again on the computer running Tern. Mail and Calendar stay paired.";

/** Money while it can't open here: checking, not linked yet, revoked, or unavailable, and what to do about it. */
export function Closed({ access, retry, server }: { access?: Access; retry: () => void; server: string }) {
  const { bottom } = useSafeAreaInsets();
  const linked = access?.state === "linked";
  const unavailable = !access || linked || access.state === "unavailable";
  const adoption = access?.state === "unavailable" && access.reason === "adoption";
  return (
    <ScrollView contentContainerStyle={[styles.center, { paddingBottom: bottom + 24 }]}>
      <View style={styles.notice}>
        <Empty icon={unavailable ? "creditcard" : "lock"} busy={!access}
          title={adoption ? "Money Needs Attention" : moneyNotice(access) ?? (linked ? "Money is unavailable" : "Checking access…")}
          line={!protectedServer(server) || (access?.state === "unavailable" && access.reason === "transport") ? "Pair with Tern over HTTPS or Tailscale to use Money. Mail and Calendar still work here." :
            !access ? undefined : adoption ? "Tern couldn’t open your ledger, and nothing was changed. Mail and Calendar still work here." :
            unavailable ? "Check that Tern is up to date and running. Mail and Calendar still work without Money." :
            "Approve this iPhone once on the computer running Tern. Pairing with Tern doesn’t link Money."} />
        {adoption ? <View style={styles.match}>
          <Text style={styles.label}>In Terminal on the computer running Tern, run:</Text>
          <Text selectable style={styles.code}>tern money status</Text>
          <Text style={styles.label}>It says what’s in the way, such as Florin still running on the same ledger, and what to do next.</Text>
        </View> : null}
        {access && (access.state === "unlinked" || access.state === "revoked") && access.code ? <View style={styles.match}>
          <Text style={styles.label}>In Terminal on the computer running Tern, run this command within five minutes:</Text>
          <Text selectable style={styles.code}>tern money approve {access.code}</Text>
          <Text style={styles.label}>To also manage settings, bank and broker connections, rules, imports and assistants from this iPhone, run <Text style={styles.inline}>tern money owner {access.code}</Text> instead. Only do that for your own iPhone.</Text>
          <Text style={styles.label}>Approve only the code shown on this iPhone. Then tap Check Access.</Text>
        </View> : null}
        {access ? <Pressable onPress={retry} accessibilityRole="button" style={styles.retry}>
          <Text style={styles.button}>{unavailable ? "Try Again" : "Check Access"}</Text>
        </Pressable> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, justifyContent: "center", alignItems: "center", paddingVertical: 24 },
  notice: { maxWidth: 430, alignItems: "center", gap: 16 },
  match: { alignItems: "center", gap: 6, paddingHorizontal: 24 },
  label: { color: C.secondary, textAlign: "center", fontSize: 15 },
  code: { color: C.label, fontSize: 16, fontFamily: "Menlo", textAlign: "center" },
  inline: { color: C.label, fontFamily: "Menlo" },
  retry: { backgroundColor: C.fill, borderRadius: 26, minHeight: 46, justifyContent: "center", paddingHorizontal: 22 },
  button: { color: C.tint, fontWeight: "600", fontSize: 17 },
});
