import { QueryClient, useQuery } from "@tanstack/react-query";
import { fetch } from "expo/fetch";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Alert, AppState, Keyboard } from "react-native";
import { useStore } from "zustand";
import { beforeSignOut, signOut, useToast } from "@/lib/client";
import { backToEditor, backToFind, dispatch, placeStates, rootState } from "@/lib/nav";
import { useSession } from "@/lib/session";
import type { Transaction, TransactionPatch } from "../../../money/src/shared/types";
import { externalPage, formatter, type Api } from "./data";
import { isParked, type EditTarget } from "./drafts";
import { shareExport } from "./export";
import { createHost, type Host } from "./host";
import { refreshMoney, saveEntry as save } from "./session";
import { clearPhoneExports as clearExports, exportIO } from "./share";
import { transport, unlinkContext, type ExportKind } from "./transport";

const denied = new Set<string>();
const idle = new QueryClient();
const unwatched = () => () => {};
const nothing = createHost(transport("", fetch, () => {}, null));

const HostContext = createContext<Host>(nothing);
export const useMoneyHost = () => useContext(HostContext);
type Shared = ReturnType<typeof useSharedMoney>;
const SharedContext = createContext<Shared | null>(null);
/** What every Money screen shares: the grant, its settings, and what acts on it. */
export const useShared = () => useContext(SharedContext)!;

/**
 * Money, above every screen in Tern. Which screen shows it can change (another place, Find, a fold): its access, its
 * data and its unsaved edits are here, and end only with the pairing or the access.
 */
export function MoneyHost({ children }: { children: ReactNode }) {
  const pairing = useSession(s => s.pairing);
  const host = useMemo(() => {
    const server = pairing?.token && pairing.deviceId ? pairing.server : "";
    return server ? createHost(transport(server, fetch, () => {
      if (pairing === useSession.getState().pairing) void signOut();
    }, pairing!.token, denied)) : nothing;
  }, [pairing]);
  useEffect(() => {
    clearExports();
    if (host === nothing) return;
    const end = () => { host.end(); clearExports(); };
    beforeSignOut.add(end);
    const sub = AppState.addEventListener("change", state => host.foreground(state === "active"));
    host.foreground(AppState.currentState !== "background");
    return () => { sub.remove(); beforeSignOut.delete(end); end(); };
  }, [host]);
  const shared = useSharedMoney(host);
  return <HostContext value={host}><SharedContext value={shared}>{children}</SharedContext></HostContext>;
}

function useSharedMoney(host: Host) {
  const { grant } = useStore(host.grants);
  const { access, suspended, trouble } = useStore(host.access.store);
  const session = grant?.session;
  const client = grant?.client ?? idle;
  const owner = grant?.role === "owner";
  // a write asked for before the app was put away isn't sent after: each activation has its own way in
  const api = useMemo<Api>(() => session?.forActivation() ?? (async () => { throw new Error("Money is not active."); }), [session, suspended]);
  const refresh = useCallback(() => refreshMoney(client), [client]);
  const settings = useSyncExternalStore(grant?.settings.subscribe ?? unwatched, () => grant?.settings.getCurrentResult());
  const format = useMemo(() => settings?.data && formatter(settings.data), [settings?.data]);
  const toast = useRef<string | null>(null);
  const notify = useCallback((message: string, undo?: () => void | Promise<void>) => {
    if (!session?.active()) return;
    toast.current = message;
    const { show, hide } = useToast.getState();
    show(message, undo && (async () => {
      hide();
      if (!session.active()) return;
      try { await undo(); } catch { show("Couldn’t undo the change."); }
    }));
  }, [session]);
  // what Money said goes with the access it was said under
  useEffect(() => () => {
    if (toast.current && useToast.getState().text === toast.current) useToast.getState().hide();
    toast.current = null;
  }, [session]);
  const checked = access?.state === "linked" && !!access.checkedSave;
  const checkedDelete = access?.state === "linked" && !!access.checkedDelete;
  const saveEntry = useCallback((row: Transaction, patch: TransactionPatch) => save(api, checked, row, patch), [api, checked]);
  const editEntry = useCallback((target: EditTarget) => {
    if (!session?.active()) return;
    const id = host.drafts.open(target);
    showEditor(id);
  }, [host, session]);
  const find = useCallback((text?: unknown) => {
    if (typeof text === "string" && text.trim()) host.find.start(text.trim());
    Keyboard.dismiss();
    if (!backToFind()) router.push("/find");
  }, [host]);
  const share = useCallback((kind: ExportKind) => {
    if (!grant || !owner || !grant.session.active()) return;
    const allowed = grant.session.guard();
    void shareExport(() => host.access.api.export(grant.context, kind, grant.session.signal, allowed), kind, grant.session.signal,
      { ...exportIO, say: notify }, () => allowed(grant.role));
  }, [grant, owner, host, notify]);
  const [bank, waitForBank] = useState<{ flow: string; expires: number }>();
  const followBank = useCallback(async (answer: { url: string; flow?: string }) => {
    const url = externalPage(answer.url);
    if (!owner || !url || !session?.active()) throw new Error("Can’t open this page.");
    const confirmed = await new Promise<boolean>(resolve => Alert.alert(`Continue to ${url.hostname}?`, "Close the bank or broker page to return to Money.", [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: "Continue", onPress: () => resolve(true) },
    ]));
    if (!confirmed || !session.active() || !await host.access.refresh() || !session.active()) return;
    await WebBrowser.openBrowserAsync(url.href, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
    await session.ready();
    if (answer.flow) {
      waitForBank({ flow: answer.flow, expires: Date.now() + 30 * 60_000 });
      notify("Waiting for bank confirmation");
    }
    await refresh();
  }, [owner, session, host, refresh, notify]);
  const result = useQuery({ queryKey: ["bank-return", bank?.flow], enabled: !!bank && !!grant && !suspended, refetchInterval: 2000, gcTime: 0,
    queryFn: ({ signal }) => api<{ link?: number; linked?: number; linkError?: string }>(
      `/connections/enable-banking/result?flow=${encodeURIComponent(bank!.flow)}`, undefined, signal) }, client);
  useEffect(() => waitForBank(undefined), [session]);
  // the open Money page, for what comes back from outside it
  const [front] = useState<{ current: { go(path: string): void; dirty(): boolean } | null }>({ current: null });
  useEffect(() => {
    if (!bank || !session?.active() || suspended) return;
    const answer = result.data;
    const expired = Date.now() >= bank.expires;
    if (!answer?.link && !answer?.linked && !answer?.linkError && !expired && !result.error) return;
    waitForBank(undefined);
    if (answer?.linkError || expired || result.error) {
      notify(answer?.linkError || "Bank link not confirmed. Try again in Connections.");
      return;
    }
    void refresh();
    if (answer?.linked) notify("Bank access renewed");
    if (answer?.link) {
      if (!front.current || front.current.dirty()) notify("Choose bank accounts in Connections");
      else front.current.go(`/settings?section=connections&map=${answer.link}#enable-banking`);
    }
  }, [bank, result.data, result.dataUpdatedAt, result.error, suspended, session, notify, refresh, front]);
  const context = unlinkContext(trouble) ?? unlinkContext(access);
  const unlink = useCallback(() => Alert.alert("Unlink Money?", "Unsaved Money changes will be lost. You can allow Money again in the owner’s Tern settings. Mail and Calendar stay paired.", [
    { text: "Cancel", style: "cancel" },
    { text: "Unlink", style: "destructive", onPress: async () => {
      if (context && await host.access.unlink(context) === false) Alert.alert("Couldn’t Confirm Unlink", "Try Unlink Money again when connected, or revoke this iPhone on the computer. Its approval may still be active.");
    } },
  ]), [context, host]);
  const common = useMemo(() => session && settings?.data && format ? {
    owner, settings: settings.data, format, api, refresh, share, notify, followBank, editEntry, saveEntry, find, unlink,
    checkedSave: checked, checkedDelete, active: session.active, suspended,
  } : null, [session, settings?.data, format, owner, api, refresh, share, notify, followBank, editEntry, saveEntry, find, unlink, checked, checkedDelete, suspended]);
  return { grant, access, suspended, trouble, common, front, linked: !!context, unlink, find, error: settings?.error, retry: settings?.refetch };
}

/** The latest unsaved Money edit waiting to be picked up again, for the bar over Mail, Calendar and Money. */
export function useParkedEdit() {
  const host = useMoneyHost();
  const { list } = useStore(host.drafts.store);
  const hidden = useStore(host.access.store, state => state.access?.state !== "linked" || state.suspended);
  const draft = hidden ? undefined : list.findLast(isParked);
  const resume = () => {
    if (!draft) return;
    showEditor(host.drafts.open(draft.row ? { row: draft.row, next: draft.next } : { accountId: draft.accountId }));
  };
  return draft && { draft, resume };
}

/** An entry's editor, once: reached again from Find opened over it, it's the same one. */
function showEditor(id: number | null) {
  const name = String(id ?? "new");
  Keyboard.dismiss();
  if (!backToEditor(name)) router.push({ pathname: "/edit-entry", params: { id: name } });
}

/** Which entries have an edit waiting, for the rows that mark them. */
export function useDraftIds() {
  const { list } = useStore(useMoneyHost().drafts.store);
  return useMemo(() => new Set(list.filter(isParked).map(draft => draft.id)), [list]);
}

/** Shows a section of Money from its first page, or goes back to that page when it's the section already open. */
export function showSection(to: string, same: (path: string) => boolean) {
  const stack = placeStates(rootState(), "money").stack;
  if (!stack?.key) return;
  const [first] = stack.routes;
  if (same((first.params as { path?: string } | undefined)?.path ?? "/")) {
    if (stack.routes.length > 1) dispatch({ type: "POP_TO_TOP", target: stack.key });
    return;
  }
  dispatch({ type: "RESET", target: stack.key, payload: { ...stack, index: 0, routes: [{ key: `money-${Date.now()}`, name: "index", params: { path: to, instant: "1" } }] } });
}
