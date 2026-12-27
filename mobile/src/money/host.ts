import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createStore } from "zustand/vanilla";
import type { Settings } from "../../../money/src/shared/types";
import { createAccess, grantKey } from "./access";
import { createDrafts, isParked } from "./drafts";
import { createFind } from "./find";
import type { Role } from "./operation";
import { moneySession, refreshMoney, type Session } from "./session";
import type { transport } from "./transport";

/** How often access is checked while Money shows, and so how old a check may be before Money is hidden for a new one. */
const CHECK = 3000;

export type Grant = { key: string; context: string; role: Role; session: Session; client: QueryClient; settings: QueryObserver<Settings> };

/**
 * Money for one pairing: its access, its data, its unsaved edits and Find. It lives above every screen, so moving between
 * Mail, Calendar and Money, or folding the phone, ends nothing. What it holds for one grant of access goes as that ends.
 */
export function createHost(api: ReturnType<typeof transport>) {
  const access = createAccess(api);
  const drafts = createDrafts();
  const find = createFind(access);
  const grants = createStore<{ grant?: Grant }>(() => ({}));
  /** The path of the Money page last in front, for the sidebar beside it. */
  const at = createStore<{ path: string }>(() => ({ path: "/" }));
  let shown = 0;
  let foreground = true;
  let running = false;
  let ended = false;
  let visit = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let close: (() => void) | undefined;

  function settleGrant() {
    const { access: now } = access.store.getState();
    const key = grantKey(now);
    const { grant } = grants.getState();
    if ((grant?.key ?? null) === key) return;
    if (grant) {
      close?.();
      close = undefined;
      drafts.clear();
      grant.client.clear();
    }
    if (now?.state !== "linked" || !key) return grants.setState({ grant: undefined });
    const client = new QueryClient({ defaultOptions: { queries: {
      retry: false, staleTime: 15_000, gcTime: 30 * 60_000, networkMode: "always", refetchOnWindowFocus: false,
    } } });
    const session = moneySession(access, now.context, now.role, () => { void refreshMoney(client); });
    close = session.watch();
    // watched from above every screen, where useQuery would stay with the first client it had
    const settings = new QueryObserver<Settings>(client, { queryKey: ["/settings"], enabled: session.active, notifyOnChangeProps: ["data", "error"],
      queryFn: ({ signal }) => session.api<Settings>("/settings", undefined, signal) });
    grants.setState({ grant: { key, context: now.context, role: now.role, session, client, settings } });
  }
  const stops = [
    access.store.subscribe((state, last) => {
      settleGrant();
      const { grant } = grants.getState();
      if (grant && last.suspended && !state.suspended) void refreshMoney(grant.client);
    }),
    drafts.store.subscribe(() => settle()),
  ];

  // Checked while a Money screen shows, and while an unsaved edit waits elsewhere in Tern: it goes with its access
  function settle() {
    const on = !ended && foreground && (shown > 0 || drafts.store.getState().list.some(isParked));
    if (on === running) return;
    running = on;
    const current = ++visit;
    clearTimeout(timer);
    if (on) {
      const next = () => { if (current === visit) timer = setTimeout(() => void access.refresh().then(next), CHECK); };
      void access.resume().then(next);
    } else if (foreground && !ended) timer = setTimeout(access.suspend, CHECK);
    else access.suspend();
  }
  return {
    access, drafts, find, grants, at,
    /** A screen with Money on it is in front, until the returned function runs. */
    show() {
      shown++;
      queueMicrotask(settle);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        shown--;
        queueMicrotask(settle);
      };
    },
    foreground(on: boolean) {
      if (foreground === on) return;
      foreground = on;
      if (on) return settle();
      if (running) settle();
      else { clearTimeout(timer); access.suspend(); }
    },
    end() {
      ended = true;
      settle();
      clearTimeout(timer);
      access.exit();
      find.end();
      drafts.clear();
      for (const stop of stops) stop();
    },
  };
}
export type Host = ReturnType<typeof createHost>;
