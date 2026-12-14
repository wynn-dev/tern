import { fetch } from "expo/fetch";
import { router, Stack, useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";
import { Empty } from "@/components/EmptyState";
import { Reader } from "@/components/Reader";
import { C } from "@/components/theme";
import { beforeSignOut, signOut } from "@/lib/client";
import { useSession } from "@/lib/session";
import { createFind } from "./find";
import { moneyNotice, Results } from "./Results";
import { Surface } from "./Surface";
import { protectedServer, transport, unlinkContext, type Access } from "./transport";

const denied = new Set<string>();

function confirmDiscard(discard: () => void) {
  Alert.alert("Discard unsaved Money changes?", "Leaving this view will lose any unsaved changes.", [
    { text: "Keep Editing", style: "cancel" },
    { text: "Discard Changes", style: "destructive", onPress: discard },
  ]);
}

function Closed({ access, retry, server }: { access?: Access; retry: () => void; server: string }) {
  const { bottom } = useSafeAreaInsets();
  const linked = access?.state === "linked";
  const unavailable = !access || linked || access.state === "unavailable";
  return (
    <ScrollView contentContainerStyle={[styles.center, { paddingBottom: bottom + 24 }]}>
      <View style={styles.notice}>
        <Empty icon={unavailable ? "creditcard" : "lock"} busy={!access}
          title={moneyNotice(access) ?? (linked ? "Money is unavailable" : "Checking access…")}
          line={!protectedServer(server) || (access?.state === "unavailable" && access.reason === "transport") ? "Pair with Tern over HTTPS or Tailscale to use Money. Mail and Calendar still work here." :
            !access ? undefined : unavailable ? "Check that Tern and Florin are up to date and running on the same computer. Mail and Calendar still work without Money." :
            "The Florin owner approves this iPhone once. Pairing with Tern doesn’t link Money."} />
        {access && (access.state === "unlinked" || access.state === "revoked") && access.code ? <View style={styles.match}>
          <Text style={styles.label}>In Terminal on the computer running Florin, run this command within five minutes:</Text>
          <Text style={styles.code}>florin tern approve {access.code}</Text>
          <Text style={styles.label}>Approve only the code shown on this iPhone. Then tap Check Access.</Text>
        </View> : null}
        {access ? <Pressable onPress={retry} accessibilityRole="button" style={styles.retry}>
          <Text style={styles.button}>{unavailable ? "Try Again" : "Check Access"}</Text>
        </Pressable> : null}
      </View>
    </ScrollView>
  );
}

export function Workspace({ start }: { start: "money" | "find" }) {
  const pairing = useSession(s => s.pairing);
  const server = pairing?.token && pairing.deviceId ? pairing.server : "";
  const find = useMemo(() => createFind(transport(server, fetch, () => {
    if (pairing === useSession.getState().pairing) void signOut();
  }, pairing?.token ?? null, denied), start), [server, pairing, start]);
  const { screen, access, editor, suspended } = useStore(find.store);
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === "active");
  const { left, right, bottom } = useSafeAreaInsets();
  useEffect(() => {
    beforeSignOut.add(find.exit);
    return () => { beforeSignOut.delete(find.exit); find.exit(); };
  }, [find]);
  useEffect(() => {
    if (!focused || !server) return;
    let visit = 0;
    let timer: ReturnType<typeof setTimeout>;
    const change = (state: string) => {
      const current = ++visit;
      clearTimeout(timer);
      if (state !== "active") {
        find.suspend();
        setActive(false);
        return;
      }
      setActive(true);
      const next = () => {
        if (current === visit) timer = setTimeout(() => void find.refresh().then(next), 3000);
      };
      void find.resume().then(next);
    };
    const sub = AppState.addEventListener("change", change);
    change(AppState.currentState ?? "unknown");
    return () => { visit++; sub.remove(); clearTimeout(timer); find.cover(); };
  }, [focused, server, find]);

  const context = unlinkContext(access);
  const unlink = () => Alert.alert("Unlink Money?", "Unsaved Money changes will be lost. This iPhone will need the Florin owner’s approval again. Mail and Calendar stay paired.", [
    { text: "Cancel", style: "cancel" },
    { text: "Unlink", style: "destructive", onPress: async () => {
      if (context && await find.unlink(context) === false) Alert.alert("Couldn’t Confirm Unlink", "Try Unlink Money again when connected, or revoke this iPhone on the computer. Its approval may still be active.");
    } },
  ]);
  const [inside, setInside] = useState<(() => void) | null>(null);
  const onBack = useCallback((handler: (() => void) | null) => setInside(() => handler), []);
  const detail = start === "find" && screen.kind !== "find";
  const guard = screen.kind === "money" && access?.state === "linked" && editor?.dirty !== false;
  const customBack = detail || !!inside || guard || !!suspended;
  const back = () => find.navigate(() => inside ? inside() : detail ? find.back() : router.back(), confirmDiscard);
  const openFind = useCallback(() => find.navigate(() => router.push("/find"), confirmDiscard), [find]);
  return (
    <>
      <Stack.Screen options={{ title: screen.kind === "money" ? "Money" : screen.kind === "find" ? "Find" : "Mail",
        headerStyle: screen.kind === "find" ? { backgroundColor: C.groupedBg } : undefined,
        headerTransparent: screen.kind === "mail", headerBackVisible: !customBack, gestureEnabled: !customBack }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button hidden={!customBack} icon="chevron.left" accessibilityLabel={inside ? "Back in Money" : detail ? "Back to Find" : "Back"} onPress={back}>{inside || !detail ? "Back" : "Find"}</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu hidden={screen.kind !== "money" || !context || !!suspended} icon="ellipsis" accessibilityLabel="Money options">
          <Stack.Toolbar.MenuAction destructive icon="minus.circle" onPress={unlink}>Unlink Money</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button hidden={start !== "money"} icon="magnifyingglass" accessibilityLabel="Find" onPress={openFind} />
        <Stack.Toolbar.Button hidden={start !== "find" || detail} icon="creditcard" accessibilityLabel="Money" onPress={() => router.push("/money")} />
      </Stack.Toolbar>
      <View style={{ flex: 1, backgroundColor: C.bg, paddingLeft: left, paddingRight: right, paddingBottom: screen.kind === "mail" ? bottom : 0, opacity: suspended ? 0 : 1 }}
        pointerEvents={suspended ? "none" : "auto"} accessibilityElementsHidden={suspended} onAccessibilityEscape={back}>
        {!server ? <Empty icon="lock" title="Pair with Tern First" line="Use a pairing code from Tern’s Settings › Phone. Money also needs separate owner approval." /> : !active && !suspended ? null :
          screen.kind === "mail" ? <Reader standalone account={screen.account} thread={screen.thread} /> :
          screen.kind === "find" ? <Results find={find} /> :
          access?.state === "linked" && focused ? <Surface key={access.context} context={access.context} find={find} open={screen.id} onBack={onBack} onFind={openFind} /> :
          <Closed access={access} retry={find.refresh} server={server} />}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, justifyContent: "center", alignItems: "center", paddingVertical: 24 },
  notice: { maxWidth: 430, alignItems: "center", gap: 16 },
  match: { alignItems: "center", gap: 6, paddingHorizontal: 24 },
  label: { color: C.secondary, textAlign: "center", fontSize: 15 },
  code: { color: C.label, fontSize: 16, fontFamily: "Menlo", textAlign: "center" },
  retry: { backgroundColor: C.fill, borderRadius: 26, minHeight: 46, justifyContent: "center", paddingHorizontal: 22 },
  button: { color: C.tint, fontWeight: "600", fontSize: 17 },
});
