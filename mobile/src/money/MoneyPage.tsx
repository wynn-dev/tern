import { QueryClientProvider } from "@tanstack/react-query";
import { Stack, useIsFocused, useNavigation, usePreventRemove, useRoute } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";
import { Empty } from "@/components/EmptyState";
import { placeButtons } from "@/components/PlaceButtons";
import { closeFindButton } from "@/components/CloseFind";
import { UndoPill } from "@/components/UndoPill";
import { C } from "@/components/theme";
import { useSession } from "@/lib/session";
import { useSheetInsets } from "@/lib/useSheetInsets";
import { useSizeClass } from "@/lib/useSizeClass";
import { Accounts } from "./Accounts";
import { Closed, PAIR_FIRST } from "./Closed";
import { showSection, useMoneyHost, useShared } from "./MoneyHost";
import { Insights } from "./insights";
import { discard, Load, MoneyContext, type Bar, type BarItem } from "./native";
import { location, pagesOf, SECTIONS, sectionLabel, stays, type Place } from "./sections";
import { Preferences } from "./Settings";
import { Transactions } from "./Transactions";

export const goSection = (to: Place) => showSection(to, path => path === to || (stays(to, location(path)) && !path.includes("#")));

/** One page of Money on a screen of its own, in Money's stack (`params.path`), or in Find's (`standalone`). */
export function MoneyPage({ standalone }: { standalone?: boolean }) {
  const route = useRoute();
  const path = (route.params as { path?: string } | undefined)?.path ?? "/";
  const navigation = useNavigation();
  const host = useMoneyHost();
  const { grant, access, suspended, trouble, common, front, linked, unlink, find, error, retry } = useShared();
  const server = useSession(s => s.pairing?.token && s.pairing.deviceId ? s.pairing.server : "");
  const focused = useIsFocused();
  const screen = useSafeAreaInsets();
  const sheet = useSheetInsets();
  const { left, right } = standalone ? sheet : screen;
  const { fontScale } = useWindowDimensions();
  const regular = useSizeClass().sizeClass === "regular";
  const [bar, setBar] = useState<Bar | null>(null);
  useEffect(() => focused ? host.show() : undefined, [host, focused]);

  const edits = useRef(new Set<symbol>());
  const [dirty, setDirty] = useState(false);
  const mark = useCallback((key: symbol, edited: boolean) => {
    if (edited) edits.current.add(key);
    else edits.current.delete(key);
    setDirty(edits.current.size > 0);
  }, []);
  // a page changed in place (a budget line half typed) asks before Back, or another section, takes it away
  usePreventRemove(dirty, ({ data }) => discard(() => navigation.dispatch(data.action)));

  const active = common?.active;
  const go = useCallback((to: string, opts?: { replace?: boolean }) => {
    if (!active?.()) return;
    Keyboard.dismiss();
    if (opts?.replace) return navigation.setParams({ path: to } as never);
    const state = navigation.getState();
    if (!state) return;
    const at = state.routes.findLastIndex((r, index) => index < state.index && r.name === route.name && ((r.params as { path?: string } | undefined)?.path ?? "/") === to);
    navigation.dispatch(at >= 0 ? { type: "POP", payload: { count: state.index - at } } : { type: "PUSH", payload: { name: route.name, params: { path: to } } });
  }, [active, navigation, route.name]);
  const back = useCallback(() => {
    if (!active?.()) return;
    Keyboard.dismiss();
    if (standalone || navigation.getState()?.index) navigation.goBack();
    else go("/", { replace: true });
  }, [active, standalone, navigation, go]);
  useEffect(() => {
    if (!focused) return;
    const page = { go, dirty: () => edits.current.size > 0 };
    front.current = page;
    return () => { if (front.current === page) front.current = null; };
  }, [focused, front, go]);
  useEffect(() => {
    if (focused && !standalone) host.at.setState({ path });
  }, [host, path, standalone, focused]);
  useEffect(() => {
    if (grant && path === "/" && !standalone) grant.session.prefetchHome(grant.client);
  }, [grant, path, standalone]);

  const value = useMemo(() => common && { ...common, path, go, back, mark, bar: setBar, wide: regular && !standalone }, [common, path, go, back, mark, regular, standalone]);
  const where = location(path);
  const Screen = where.section === "/accounts" ? Accounts : where.section === "/transactions" ? Transactions : where.section === "/settings" ? Preferences : Insights;
  const pages = pagesOf(where.section, grant?.role === "owner");
  return (
    <>
      <Stack.Screen options={{ title: (grant && bar?.title) ?? "Money", headerBackVisible: true, headerTitleStyle: { fontSize: Math.round(22 * Math.min(fontScale, 1.5)), fontWeight: "700" } }} />
      <Stack.Toolbar placement="left">
        {placeButtons("money", standalone)}
        {/* folded, Money's sections are a menu in the bar, as Mail's mailboxes; unfolded, the sidebar beside it */}
        <Stack.Toolbar.Menu hidden={!grant || regular || standalone} separateBackground icon="list.bullet" accessibilityLabel="Money Sections">
          {/* the other reports come first: below the sections they'd be out of sight. Settings lists its own parts */}
          {where.section === "/reports" ? (
            <Stack.Toolbar.Menu inline title={sectionLabel(where.section)}>
              {pages.map(p => (
                <Stack.Toolbar.MenuAction key={p.to} isOn={(where.page ?? pages[0].to) === p.to} onPress={() => goSection(p.to)}>{p.label}</Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
          ) : null}
          <Stack.Toolbar.Menu inline title="Money">
            {SECTIONS.map(s => (
              <Stack.Toolbar.MenuAction key={s.to} icon={s.icon} isOn={where.section === s.to} onPress={() => goSection(s.to)}>{s.label}</Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {/* Money that can't open here can still be unlinked; otherwise that's in Money's Settings */}
        <Stack.Toolbar.Menu hidden={!linked || (!!grant && !trouble)} icon="ellipsis" accessibilityLabel="Money options">
          <Stack.Toolbar.MenuAction destructive icon="minus.circle" onPress={unlink}>Unlink Money</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button hidden={standalone} icon="magnifyingglass" accessibilityLabel="Find" accessibilityHint="Searches Mail, Calendar and Money" onPress={() => find()} />
        {closeFindButton(!standalone)}
      </Stack.Toolbar>
      <View style={{ flex: 1, backgroundColor: C.bg, paddingLeft: standalone || !regular ? left : 0, paddingRight: right }}>
        {!server ? <Empty icon="lock" title="Pair with Tern First" line={PAIR_FIRST} /> : grant ? (
          // hidden, not gone, while access is checked again: what's open and typed comes back as it was
          <View key={grant.key} style={{ flex: 1, opacity: suspended ? 0 : 1 }} pointerEvents={suspended ? "none" : "auto"} accessibilityElementsHidden={suspended}>
            {value ? <QueryClientProvider client={grant.client}><MoneyContext value={value}><Screen /></MoneyContext></QueryClientProvider> :
              <Load error={error} retry={retry} />}
          </View>
        ) : null}
        {server && (!grant || trouble) ? (
          <View style={grant ? { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 } : { flex: 1 }}>
            <Closed access={trouble ?? access} retry={host.access.refresh} server={server} />
          </View>
        ) : null}
      </View>
      {/* the page's own actions along the bottom, as Calendar keeps Today and New Event there */}
      <Stack.Toolbar>{(grant && !suspended && bar?.items ? bar.items : []).map((item, index) => barItem(item, index))}</Stack.Toolbar>
      <UndoPill sheet={standalone} />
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
