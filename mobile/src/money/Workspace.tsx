import { fetch } from "expo/fetch";
import { router, Stack, useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AppState, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";
import { Empty } from "@/components/EmptyState";
import { Reader } from "@/components/Reader";
import { C } from "@/components/theme";
import { beforeSignOut, signOut } from "@/lib/client";
import { useSession } from "@/lib/session";
import { heldGuard, setLeaveGuard } from "@/lib/leave";
import { useSizeClass } from "@/lib/useSizeClass";
import { usePlaces } from "@/components/PlaceButtons";
import { createFind } from "./find";
import { Closed, PAIR_FIRST, UNLINK_MESSAGE } from "./Closed";
import { Results } from "./Results";
import { pagesOf, SECTIONS, sectionLabel, stays, type Place, type Where } from "./sections";
import { Sidebar } from "./Sidebar";
import { clearPhoneExports as clearExports } from "./share";
import type { Bar, BarItem } from "./native";
import { Surface } from "./Surface";
import { transport, unlinkContext } from "./transport";

const denied = new Set<string>();

function confirmDiscard(discard: () => void) {
  Alert.alert("Discard unsaved Money changes?", "Leaving this view will lose any unsaved changes.", [
    { text: "Keep Editing", style: "cancel" },
    { text: "Discard Changes", style: "destructive", onPress: discard },
  ]);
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
  const regular = useSizeClass().sizeClass === "regular";
  const { fontScale } = useWindowDimensions();
  // Money's places, once the Money open here says where it is: Tern draws them, Money draws none of its own
  const [sections, setSections] = useState<(Where & { go: (to: Place) => void; nested: boolean }) | null>(null);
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
  // a move elsewhere from outside Money (a link into the app) asks about unsaved changes first, as leaving does. Just
  // back in the app, Money is hidden until it has checked access again: the move waits for that, then asks
  useEffect(() => {
    if (!focused) return;
    const held = heldGuard({ held: () => !!find.store.getState().suspended, onChange: (listener) => find.store.subscribe(listener), ask: (go) => find.navigate(go, confirmDiscard) });
    const clear = setLeaveGuard(held.guard);
    return () => { held.stop(); clear(); };
  }, [focused, find]);

  const context = unlinkContext(access);
  const unlink = () => Alert.alert("Unlink Money?", UNLINK_MESSAGE, [
    { text: "Cancel", style: "cancel" },
    { text: "Unlink", style: "destructive", onPress: async () => {
      if (context && await find.unlink(context) === false) Alert.alert("Couldn’t Confirm Unlink", "Try Unlink Money again when connected, or revoke this iPhone on the computer. Its approval may still be active.");
    } },
  ]);
  const [inside, setInside] = useState<(() => void) | null>(null);
  // the open page's title and bottom-bar actions, put up by the page itself (useBar) and taken down as it goes
  const [bar, setBar] = useState<Bar | null>(null);
  const onBack = useCallback((handler: (() => void) | null) => setInside(() => handler), []);
  const detail = start === "find" && screen.kind !== "find";
  const guard = screen.kind === "money" && access?.state === "linked" && editor?.dirty !== false;
  const customBack = detail || !!inside || guard || !!suspended;
  // Money opened as a place, straight on Mail: Mail beside it is the way back (asking first, as Back would), so the
  // bar has no Back of its own there, except inside Money (an open editor, a page) and from Find
  const tern = usePlaces("money");
  const straight = start === "money" && tern.onMail;
  const showBack = detail || !!inside || (customBack && !straight);
  const back = () => find.navigate(() => inside ? inside() : detail ? find.back() : router.back(), confirmDiscard);
  const openFind = useCallback(() => find.navigate(() => router.push("/find"), confirmDiscard), [find]);
  const places = screen.kind === "money" && access?.state === "linked" && !suspended ? sections : null;
  // another place asks first about unsaved changes, as leaving does; Money's own Back history keeps the way back.
  // The place you're in, chosen again, goes back to its start and closes an open editor, as on the computer
  const go = (to: Place) => {
    if (!places || (!places.nested && stays(to, places))) return;
    find.navigate(() => places.go(to), confirmDiscard);
  };
  const owner = access?.state === "linked" && access.role === "owner";
  const pages = places ? pagesOf(places.section, owner) : [];
  // unfolded, a page with its own "…" menu takes Unlink Money as its last item, so the rail shows one "…", not two
  const pageMenu = !!places && regular && !!bar?.items?.some(item => item !== "space" && item.icon === "ellipsis" && !!item.items && !item.hidden);
  const unlinkItem: BarItem = { key: "unlink", label: "", items: [{ key: "unlink-money", label: "Unlink Money", icon: "minus.circle", destructive: true, onPress: unlink }] };
  const pageItems = (places && !suspended && bar?.items ? bar.items : []).map(item =>
    pageMenu && context && item !== "space" && item.icon === "ellipsis" && item.items && !item.hidden ? { ...item, items: [...item.items, unlinkItem] } : item);
  return (
    <>
      <Stack.Screen options={{ title: screen.kind === "money" ? (places && bar?.title != null ? bar.title : "Money") : screen.kind === "find" ? "Find" : "Mail",
        headerStyle: screen.kind === "find" ? { backgroundColor: C.groupedBg } : undefined,
        // the page's name in Mail's own title style (its Inbox unfolded), so Money has one title, not a bar's and a page's
        headerTitleStyle: screen.kind === "money" ? { fontSize: Math.round(22 * Math.min(fontScale, 1.5)), fontWeight: "700" } : undefined,
        headerTransparent: screen.kind === "mail", headerBackVisible: !customBack && !straight, gestureEnabled: !customBack,
        // in Money, Back is a swipe from the edge: iOS 26's swipe from anywhere took a rightward drag on a chart as Back.
        // The swipe has to start in the edge strip (where it is when it begins, ~10pt in), before the charts at 20pt.
        // Turning the full-screen swipe off instead left no edge Back on iOS 26 either
        gestureResponseDistance: screen.kind === "money" ? { start: 0, end: 28 } : undefined }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button hidden={!showBack} icon="chevron.left" accessibilityLabel={inside ? "Back in Money" : detail ? "Back to Find" : "Back"} onPress={back}>{inside || !detail ? "Back" : "Find"}</Stack.Toolbar.Button>
        {/* Mail, Calendar and Money first, where they are on Mail and Calendar (Find has its own Money button) */}
        {tern.buttons(start !== "money")}
        {/* folded, Money's places are a menu in the bar, as Mail's mailboxes; unfolded, the sidebar beside it */}
        <Stack.Toolbar.Menu hidden={!places || regular} separateBackground icon="list.bullet" accessibilityLabel="Money Sections">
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
          {/* folded, Unlink sits at the end of this menu, so the rail keeps room for the page's own actions */}
          {context && !suspended ? (
            <Stack.Toolbar.Menu inline>
              <Stack.Toolbar.MenuAction destructive icon="minus.circle" onPress={unlink}>Unlink Money</Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          ) : null}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu hidden={screen.kind !== "money" || !context || !!suspended || (!!places && (!regular || pageMenu))} icon="ellipsis" accessibilityLabel="Money options">
          <Stack.Toolbar.MenuAction destructive icon="minus.circle" onPress={unlink}>Unlink Money</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        {/* Find, across Mail, Calendar and Money, as from Calendar: it asks first about unsaved changes */}
        <Stack.Toolbar.Button hidden={start !== "money" || !!suspended} icon="magnifyingglass" accessibilityLabel="Find" accessibilityHint="Searches Mail, Calendar and Money" onPress={openFind} />
        <Stack.Toolbar.Button hidden={start !== "find" || detail} icon="creditcard" accessibilityLabel="Money" onPress={() => router.push("/money")} />
      </Stack.Toolbar>
      {/* the page's own actions along the bottom, as Calendar keeps Today and New Event there */}
      <Stack.Toolbar>
        {pageItems.map((item, index) => barItem(item, index))}
      </Stack.Toolbar>
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: C.bg, paddingLeft: left, paddingRight: right, opacity: suspended ? 0 : 1 }}
        pointerEvents={suspended ? "none" : "auto"} accessibilityElementsHidden={suspended} onAccessibilityEscape={back}>
        {/* before Money in the row, which keeps its place in the tree when the Duo folds: an edit open in it stays */}
        {places && regular ? <Sidebar where={places} bottom={bottom} owner={owner} onGo={go} /> : null}
        <View style={{ flex: 1, paddingBottom: screen.kind === "mail" ? bottom : 0 }}>
        {!server ? <Empty icon="lock" title="Pair with Tern First" line={PAIR_FIRST} /> : !active && !suspended ? null :
          screen.kind === "mail" ? <Reader standalone account={screen.account} thread={screen.thread} /> :
          screen.kind === "find" ? <Results find={find} /> :
          access?.state === "linked" ? <Surface key={`${access.role}:${access.context}`} context={access.context} role={access.role} find={find} open={screen.id} onBack={onBack} onFind={openFind} onSections={setSections} onBar={setBar} /> :
          <Closed access={access} retry={find.refresh} server={server} />}
        </View>
      </View>
    </>
  );
}

function barItem(item: BarItem, index: number, menu = false): React.ReactNode {
  if (item === "space") return menu ? null : <Stack.Toolbar.Spacer key={`space-${index}`} />;
  if (item.items) {
    const children = item.items.map((inner, at) => barItem(inner, at, true));
    return menu ? <Stack.Toolbar.Menu key={item.key} inline title={item.title}>{children}</Stack.Toolbar.Menu> :
      <Stack.Toolbar.Menu key={item.key} hidden={item.hidden} disabled={item.disabled} icon={item.icon} accessibilityLabel={item.label} title={item.title}>{children}</Stack.Toolbar.Menu>;
  }
  if (menu) return <Stack.Toolbar.MenuAction key={item.key} hidden={item.hidden} icon={item.icon} isOn={item.on} destructive={item.destructive} disabled={item.disabled} onPress={item.onPress}>{item.title ?? item.label}</Stack.Toolbar.MenuAction>;
  return <Stack.Toolbar.Button key={item.key} hidden={item.hidden} icon={item.icon} disabled={item.disabled} selected={item.on} variant={item.prominent ? "prominent" : undefined}
    accessibilityLabel={item.label} onPress={item.onPress}>{item.icon ? undefined : item.title ?? item.label}</Stack.Toolbar.Button>;
}
