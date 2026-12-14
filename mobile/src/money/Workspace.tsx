import { fetch } from "expo/fetch";
import { router, Stack, useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";
import { Empty } from "@/components/EmptyState";
import { Reader } from "@/components/Reader";
import { C } from "@/components/theme";
import { beforeSignOut, signOut } from "@/lib/client";
import { useSession } from "@/lib/session";
import { useSizeClass } from "@/lib/useSizeClass";
import { createFind } from "./find";
import { moneyNotice, Results } from "./Results";
import { pageOf, pagesOf, sectionOf, SECTIONS, sectionLabel, type Place, type Where } from "./sections";
import { Sidebar } from "./Sidebar";
import { clearPhoneExports as clearExports } from "./share";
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
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const regular = useSizeClass().sizeClass === "regular";
  // Money's places, once the Money open here says where it is: Tern draws them, Money draws none of its own
  const [sections, setSections] = useState<(Where & { go: (to: Place) => void }) | null>(null);
  useEffect(() => {
    clearExports();
    beforeSignOut.add(find.exit);
    beforeSignOut.add(clearExports);
    return () => { beforeSignOut.delete(find.exit); beforeSignOut.delete(clearExports); find.exit(); };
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
  const unlink = () => Alert.alert("Unlink Money?", "Unsaved Money changes will be lost. This iPhone will need approval again on the computer running Tern. Mail and Calendar stay paired.", [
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
  // leaving Money for Mail or Calendar asks first about unsaved changes, as Back does; the place below is reused
  const leave = (to: "/" | "/calendar") => find.navigate(() => router.dismissTo(to), confirmDiscard);
  const places = screen.kind === "money" && access?.state === "linked" && !suspended ? sections : null;
  // another place asks first about unsaved changes, as leaving does; Money's own Back history keeps the way back.
  // The place you're in goes back to its start from a page inside it (an account, a month), else does nothing
  const go = (to: Place) => {
    if (!places) return;
    const section = sectionOf(to);
    const target = section ? pageOf(section, null) ?? section : to;
    if (target === (places.page ?? places.section) && !inside) return;
    find.navigate(() => places.go(to), confirmDiscard);
  };
  const pages = places ? pagesOf(places.section) : [];
  return (
    <>
      <Stack.Screen options={{ title: screen.kind === "money" ? "Money" : screen.kind === "find" ? "Find" : "Mail",
        headerStyle: screen.kind === "find" ? { backgroundColor: C.groupedBg } : undefined,
        headerTransparent: screen.kind === "mail", headerBackVisible: !customBack, gestureEnabled: !customBack }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button hidden={!customBack} icon="chevron.left" accessibilityLabel={inside ? "Back in Money" : detail ? "Back to Find" : "Back"} onPress={back}>{inside || !detail ? "Back" : "Find"}</Stack.Toolbar.Button>
        {/* folded, Money's places are a menu in the bar, as Mail's mailboxes; unfolded, the sidebar beside it */}
        <Stack.Toolbar.Menu hidden={!places || regular} icon="sidebar.left" accessibilityLabel="Money Sections">
          <Stack.Toolbar.Menu inline title="Money">
            {SECTIONS.map(s => (
              <Stack.Toolbar.MenuAction key={s.to} icon={s.icon} isOn={places?.section === s.to} onPress={() => go(s.to)}>{s.label}</Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
          {/* the open section's own pages (report types, Settings' parts), as the sidebar nests them */}
          {pages.length > 0 && places ? (
            <Stack.Toolbar.Menu inline title={sectionLabel(places.section)}>
              {pages.map(p => (
                <Stack.Toolbar.MenuAction key={p.to} isOn={places.page === p.to} onPress={() => go(p.to)}>{p.label}</Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
          ) : null}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu hidden={screen.kind !== "money" || !context || !!suspended} icon="ellipsis" accessibilityLabel="Money options">
          <Stack.Toolbar.MenuAction destructive icon="minus.circle" onPress={unlink}>Unlink Money</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        {/* Tern's own switcher, as on Mail and Calendar: Money is one of its places, Find among them */}
        <Stack.Toolbar.Menu hidden={start !== "money" || !!suspended} icon="square.grid.2x2" accessibilityLabel="Tern">
          <Stack.Toolbar.MenuAction icon="envelope" onPress={() => leave("/")}>Mail</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="calendar" onPress={() => leave("/calendar")}>Calendar</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="creditcard" isOn onPress={() => {}}>Money</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="magnifyingglass" onPress={openFind}>Find</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button hidden={start !== "find" || detail} icon="creditcard" accessibilityLabel="Money" onPress={() => router.push("/money")} />
      </Stack.Toolbar>
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: C.bg, paddingLeft: left, paddingRight: right, opacity: suspended ? 0 : 1 }}
        pointerEvents={suspended ? "none" : "auto"} accessibilityElementsHidden={suspended} onAccessibilityEscape={back}>
        {/* before Money in the row, which keeps its place in the tree when the Duo folds: an edit open in it stays */}
        {places && regular ? <Sidebar where={places} bottom={bottom} onGo={go} /> : null}
        <View style={{ flex: 1, paddingBottom: screen.kind === "mail" ? bottom : 0 }}>
        {!server ? <Empty icon="lock" title="Pair with Tern First" line="Use a pairing code from Tern’s Settings › Phone. Money also needs its own approval on the computer running Tern." /> : !active && !suspended ? null :
          screen.kind === "mail" ? <Reader standalone account={screen.account} thread={screen.thread} /> :
          screen.kind === "find" ? <Results find={find} /> :
          access?.state === "linked" && focused ? <Surface key={`${access.role}:${access.context}`} context={access.context} role={access.role} code={access.role === "ledger" ? access.code : undefined} find={find} open={screen.id} onBack={onBack} onFind={openFind} scheme={scheme} onSections={setSections} /> :
          <Closed access={access} retry={find.refresh} server={server} />}
        </View>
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
  inline: { color: C.label, fontFamily: "Menlo" },
  retry: { backgroundColor: C.fill, borderRadius: 26, minHeight: 46, justifyContent: "center", paddingHorizontal: 22 },
  button: { color: C.tint, fontWeight: "600", fontSize: 17 },
});
