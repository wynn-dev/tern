import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import * as WebBrowser from "expo-web-browser";
import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Alert, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";
import { C } from "@/components/theme";
import { moneyArrive } from "@/lib/places";
import type { Settings } from "../../../money/src/shared/types";
import { Accounts } from "./Accounts";
import { externalPage, formatter } from "./data";
import { shareExport } from "./export";
import type { createFind } from "./find";
import { Insights } from "./insights";
import { discard, Load, MoneyContext, type Bar } from "./native";
import type { Role } from "./operation";
import { location, type Place, type Where } from "./sections";
import { moneySession, refreshMoney } from "./session";
import { Preferences } from "./Settings";
import { exportIO } from "./share";
import { Transactions } from "./Transactions";

type Props = {
  find: ReturnType<typeof createFind>;
  context: string;
  role: Role;
  open?: number;
  onBack(handler: (() => void) | null): void;
  onFind(): void;
  onSections(sections: (Where & { go(to: Place): void; nested: boolean }) | null): void;
  onBar(bar: Bar | null): void;
};

type Notice = { message: string; undo?: () => void | Promise<void> };

export function Surface(props: Props) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: {
    retry: false, staleTime: 15_000, gcTime: 120_000, networkMode: "always", refetchOnWindowFocus: false,
  } } }));
  return <QueryClientProvider client={client}><Ledger {...props} client={client} /></QueryClientProvider>;
}

function Ledger({ find, context, role, open, onBack, onFind, onSections, onBar, client }: Props & { client: QueryClient }) {
  const refresh = useCallback(() => refreshMoney(client), [client]);
  const session = useMemo(() => moneySession(find, context, role, refresh), [find, context, role, refresh]);
  const { active, ready, signal } = session;
  const suspended = useStore(find.store, state => !!state.suspended);
  const api = useMemo(() => session.forActivation(), [session, suspended]);
  const grant = `${role}:${context}`;
  const [initial] = useState(() => open ? `/transactions/${open}` : moneyArrive(grant, "/", true) ?? "/");
  const serial = useRef(0);
  const [stack, setStack] = useState([{ path: initial, key: 0 }]);
  const { path } = stack[stack.length - 1];
  const [dismissDetail, setDismissDetail] = useState<(() => void) | null>(null);
  const detailBack = useCallback((action: (() => void) | null) => setDismissDetail(() => action), []);
  const [notice, setNotice] = useState<Notice>();
  const [pendingBank, waitForBank] = useState<{ flow: string; expires: number }>();
  const { bottom } = useSafeAreaInsets();
  const dirty = useRef(new Set<symbol>());
  const mark = useCallback((key: symbol, edited: boolean) => {
    if (edited) dirty.current.add(key);
    else dirty.current.delete(key);
    find.editor({ editorId: open ?? null, dirty: dirty.current.size > 0 });
  }, [find, open]);
  useLayoutEffect(() => {
    const close = session.watch();
    mark(Symbol(), false);
    return () => { close(); client.clear(); onBack(null); onSections(null); onBar(null); };
  }, [session, client, mark, onBack, onSections, onBar]);
  const go = useCallback((to: string, opts?: { replace?: boolean; discarded?: boolean }) => {
    if (!active()) return;
    Keyboard.dismiss();
    const key = ++serial.current;
    setStack(previous => {
      if (opts?.replace) return [...previous.slice(0, -1), { ...previous[previous.length - 1], path: to }];
      const history = opts?.discarded ? previous.slice(0, -1) : previous;
      const index = history.findIndex(item => item.path === to);
      return index >= 0 ? history.slice(0, index + 1) : [...history, { key, path: to }];
    });
  }, [active]);
  const back = useCallback(() => {
    if (!active()) return;
    Keyboard.dismiss();
    if (dismissDetail) dismissDetail();
    else if (stack.length > 1) setStack(stack.slice(0, -1));
    else if (open) find.back();
    else go("/", { replace: true });
  }, [active, stack, open, find, go, dismissDetail]);
  useLayoutEffect(() => {
    const where = location(path);
    if (!open) moneyArrive(grant, where.page ?? where.section, false);
    onSections({ ...where, nested: path.includes("#"), go: to => {
      if (path === to && dismissDetail && !dirty.current.size) dismissDetail();
      else go(to, { discarded: dirty.current.size > 0 });
    } });
    onBack(stack.length > 1 || dismissDetail ? back : null);
  }, [onSections, onBack, path, stack, go, back, grant, open, dismissDetail]);
  const swipe = usePanGesture({
    enabled: !suspended && (stack.length > 1 || !!open || !!dismissDetail), runOnJS: true,
    hitSlop: { left: 0, width: 24 }, activeOffsetX: 16, failOffsetY: [-12, 12],
    onDeactivate: event => {
      if (!event.canceled && (event.translationX > 80 || event.velocityX > 600)) find.navigate(back, discard);
    },
  });
  const settings = useQuery({ queryKey: ["/settings"], enabled: !suspended,
    queryFn: ({ signal }) => api<Settings>("/settings", undefined, signal) });
  useEffect(() => {
    if (initial === "/") session.prefetchHome(client);
  }, [client, initial, session]);
  useEffect(() => {
    if (!active()) return;
    const paths = open ? ["/accounts", `/transactions/${open}`, `/activity/transactions/${open}`] : initial === "/" ?
      ["/accounts", "/attention", "/reports/spending-by-day", "/subscriptions", "/transactions?uncategorized=true&limit=1"] : ["/accounts"];
    for (const route of paths) void client.prefetchQuery({ queryKey: [route], queryFn: ({ signal }) => api(route, undefined, signal) });
  }, [active, api, client, open, initial]);
  const hidden = useRef(false);
  useEffect(() => {
    if (!suspended && hidden.current && active()) void refresh();
    hidden.current = suspended;
  }, [active, refresh, suspended]);
  const format = useMemo(() => settings.data && formatter(settings.data), [settings.data]);
  const notify = useCallback((message: string, undo?: Notice["undo"]) => {
    if (active()) setNotice({ message, undo });
  }, [active]);
  useEffect(() => {
    if (suspended) { setNotice(undefined); return; }
    if (!notice) return;
    AccessibilityInfo.announceForAccessibility(notice.message);
    const timer = setTimeout(() => setNotice(undefined), notice.undo ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [notice, suspended]);
  const owner = role === "owner";
  const followBank = useCallback(async (answer: { url: string; flow?: string }) => {
    const url = externalPage(answer.url);
    if (!owner || !url || !active()) throw new Error("Can’t open this page.");
    const confirmed = await new Promise<boolean>(resolve => Alert.alert(`Continue to ${url.hostname}?`, "Close the bank or broker page to return to Money.", [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: "Continue", onPress: () => resolve(true) },
    ]));
    if (!confirmed || !active() || !await find.refresh() || !active()) return;
    await WebBrowser.openBrowserAsync(url.href, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
    await ready();
    if (answer.flow) {
      waitForBank({ flow: answer.flow, expires: Date.now() + 30 * 60_000 });
      notify("Waiting for bank confirmation");
    }
    await refresh();
  }, [owner, active, find, ready, refresh, notify]);
  const bank = useQuery({ queryKey: ["bank-return", pendingBank?.flow], enabled: !!pendingBank && !suspended,
    refetchInterval: 2000, gcTime: 0, queryFn: ({ signal }) => api<{ link?: number; linked?: number; linkError?: string }>(
      `/connections/enable-banking/result?flow=${encodeURIComponent(pendingBank!.flow)}`, undefined, signal) });
  useEffect(() => {
    if (!pendingBank || !active() || suspended) return;
    const result = bank.data;
    const expired = Date.now() >= pendingBank.expires;
    if (!result?.link && !result?.linked && !result?.linkError && !expired && !bank.error) return;
    waitForBank(undefined);
    if (result?.linkError || expired || bank.error) {
      notify(result?.linkError || "Bank link not confirmed. Try again in Connections.");
      return;
    }
    void refresh();
    if (result?.linked) notify("Bank access renewed");
    if (result?.link) {
      if (dirty.current.size) notify("Choose bank accounts in Connections");
      else go(`/settings?section=connections&map=${result.link}#enable-banking`);
    }
  }, [pendingBank, bank.data, bank.dataUpdatedAt, bank.error, suspended, active, go, notify, refresh]);
  if (!settings.data || !format) return <Load error={settings.error} retry={settings.refetch} />;
  const share = (kind: "transactions" | "database") => {
    if (!owner || !active()) return;
    const allowed = session.guard();
    void shareExport(() => find.api.export(context, kind, signal, allowed), kind, signal,
      { ...exportIO, say: notify }, () => allowed(role));
  };
  const Pill = isLiquidGlassAvailable() ? GlassView : View;
  return <GestureDetector gesture={swipe}>
    <View style={{ flex: 1 }}>
      {stack.map(({ path: route, key }, index) => {
        const section = location(route).section;
        const Screen = section === "/accounts" ? Accounts : section === "/transactions" ? Transactions : section === "/settings" ? Preferences : Insights;
        return <Activity key={key} mode={index === stack.length - 1 ? "visible" : "hidden"}>
          <MoneyContext value={{ path: route, go, back, detailBack, find: onFind, owner, settings: settings.data!, api, refresh, share, format, notify, followBank, mark, active, suspended, bar: onBar }}>
            <Screen />
          </MoneyContext>
        </Activity>;
      })}
      {notice && <View pointerEvents="box-none" style={[styles.float, { bottom: bottom + 12 }]}>
        <Pill style={[styles.pill, !isLiquidGlassAvailable() && { backgroundColor: C.cell }]}>
          <Text style={{ color: C.label, fontSize: 16, flexShrink: 1 }}>{notice.message}</Text>
          {notice.undo && <Pressable accessibilityRole="button" onPress={async () => {
            if (!active()) return;
            setNotice(undefined);
            try { await notice.undo?.(); } catch { notify("Couldn’t undo the change."); }
          }}><Text style={{ color: C.tint, fontSize: 17, fontWeight: "600", padding: 12 }}>Undo</Text></Pressable>}
        </Pill>
      </View>}
    </View>
  </GestureDetector>;
}

const styles = StyleSheet.create({
  float: { position: "absolute", alignItems: "center", left: 16, right: 16 },
  pill: { flexDirection: "row", alignItems: "center", minHeight: 50, paddingHorizontal: 20, borderRadius: 28, gap: 8, overflow: "hidden" },
});
