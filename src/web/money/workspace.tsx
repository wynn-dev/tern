import { SearchIcon, WalletIcon } from "lucide-react";
import { useCallback, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState, type ComponentType, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { editorSelection } from "@/components/editor";
import { GOTO, goingTo, goTo } from "@/hooks/keyboard";
import { formatRoute } from "@/lib/route";
import { cn } from "@/lib/utils";
import { moneyNavigation, onMoneyRoute } from "./navigation";
import { useStore } from "@/lib/store";
import { type Access, forgetApplication, status, unavailable, unlink } from "./client";
import { toast } from "@/lib/toast";
import { clearMoney, onMoneyClear } from "./lifecycle";
import { type FrameProps, MoneyFrame, type Place } from "./frame";
import { Find } from "./find";
import { AccessPanel } from "./access";
import { type Destination, MONEY_GOTO } from "./sections";
import { NarrowBar, NarrowDrawer, Sidebar } from "@/components/sidebar";
import type { DraftNote } from "../../shared/money-place";
import { controls, shell, useNarrow, type MoneyShell } from "./shell";

export type MoneySurface = ComponentType<FrameProps>;

/**
 * What is over Mail and Calendar. `money`: "open" in view, "kept" out of sight
 * and out of reach behind them, with its place and unsaved edits in memory.
 */
type Layer = { money: "open" | "kept" | null; find: boolean; query?: string };

export function WorkspaceButton({ action }: { action: "find" | "money" }) {
  const actions = useContext(controls);
  if (!actions) return null;
  return (
    <Button variant="ghost" size="sm" className="w-full justify-start gap-2 px-2 text-[13px] font-normal" onClick={() => actions[action]()}
      onMouseDown={(event) => { if (document.activeElement?.matches(".composer-body")) event.preventDefault(); }}>
      {action === "find" ? <><SearchIcon /> Find <kbd className="ml-auto">{navigator.platform.includes("Mac") ? "⌘⇧F" : "Ctrl ⇧ F"}</kbd></> : <><WalletIcon /> Money <kbd className="ml-auto">G M</kbd></>}
    </Button>
  );
}

const mailAddress = () => formatRoute(useStore.getState());

export function Workspace({ enabled, children, surface = MoneyFrame }: { enabled: boolean; children: ReactNode; surface?: MoneySurface }) {
  const [layer, setLayer] = useState<Layer | null>(() => enabled && onMoneyRoute() ? { money: "open", find: false } : null);
  const open = layer?.money === "open";
  const account = useStore((s) => s.account);
  const [suspended, setSuspended] = useState(false);
  const active = enabled && window.top === window;
  // the link Settings can unlink: Money's, while it's here and its access is known
  const [link, setLink] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  // the link a Find result came from: Money opens for it, or not at all
  const [target, setTarget] = useState<string>();

  /** Mail or Calendar comes forward; Money waits behind it as it is. */
  const leave = useCallback(() => {
    moneyNavigation.leave(mailAddress());
    setLayer((old) => old?.money ? { money: "kept", find: false } : null);
  }, []);
  /** Money is closed, and with it everything unsaved in it. */
  const end = useCallback(() => {
    moneyNavigation.forget(mailAddress());
    setTarget(undefined);
    setPlace(null);
    setLayer(null);
  }, []);
  const disconnect = async (context: string) => {
    setSuspended(true);
    clearMoney();
    const result = await unlink(context);
    if (result === "unavailable") {
      toast.error("Money closed. Couldn’t confirm unlinking. Reload Tern to check access.");
      return;
    }
    setSuspended(false);
    if (result === "unlinked") toast.success("Money unlinked from this browser");
    else toast("Money access changed. Check again before unlinking.");
  };

  const previous = useRef<(() => void) | null>(null);
  const remember = () => {
    const origin = document.activeElement as HTMLElement | null;
    if (!origin || previous.current) return;
    const restore = origin.matches(".composer-body") ? editorSelection(origin) : undefined;
    previous.current = () => {
      if (!origin.isConnected || origin.closest("[inert]") || (restore && useStore.getState().composeMinimized)) return;
      origin.focus({ preventScroll: true });
      restore?.();
    };
  };
  const find = useCallback((query?: string) => {
    remember();
    setLayer((old) => ({ money: old?.money ?? null, find: true, query }));
  }, []);
  const money = useCallback((path?: string) => {
    if (!onMoneyRoute()) remember();
    moneyNavigation.enter(path);
    setLayer({ money: "open", find: false });
  }, []);
  /** To one of Money's sections, from anywhere: coming back to the one it was left in keeps what was open there. */
  const section = useCallback((to: Destination) => {
    if (open && place) place.go(to);
    else if (open || (place && (to === place.page || to === place.section))) money();
    else money(to);
  }, [open, place, money]);
  /** Straight back to an unsaved edit, on the list it was opened from when that is still there. */
  const openDraft = useCallback(({ id }: DraftNote) => {
    const at = moneyNavigation.at?.path ?? "/";
    const [page, search] = at.split("?");
    const wanted = String(id ?? "new");
    // left with it open, in an account's own list too: that very place, filters and all
    if (new URLSearchParams(search).get("open") === wanted) return money();
    const params = new URLSearchParams(page === "/transactions" ? search : "");
    params.set("open", wanted);
    money(`/transactions?${params}`);
  }, [money]);
  const mail = useCallback<MoneyShell["mail"]>((view, restore) => {
    const state = useStore.getState();
    if (restore) restore();
    else if (state.view !== view) state.setView(view);
    leave();
  }, [leave]);
  const compose = useCallback(() => {
    leave();
    useStore.getState().openCompose();
  }, [leave]);
  /** Tern's own keys, pressed in Money: the same ones as in Mail and Calendar. */
  const press = useCallback((key: string, going: boolean) => {
    const { set } = useStore.getState();
    if (going && Object.hasOwn(GOTO, key)) mail(GOTO[key]);
    else if (going && Object.hasOwn(MONEY_GOTO, key)) section(MONEY_GOTO[key]);
    else if (key === "c") compose();
    else if (key === ",") set({ settingsOpen: true });
    else if (key === "?") set({ helpOpen: true });
    else return false;
    return true;
  }, [mail, section, compose]);

  useLayoutEffect(() => active ? onMoneyClear(() => {
    forgetApplication();
    end();
  }) : undefined, [active, end]);
  useLayoutEffect(() => {
    if (!active) end();
  }, [active, end]);
  // Find looks in the mail account chosen when it opened
  const searched = useRef(account);
  useLayoutEffect(() => {
    if (searched.current !== account) setLayer((old) => old?.money ? { ...old, find: false } : null);
    searched.current = account;
  }, [account]);
  const covering = open || !!layer?.find;
  useLayoutEffect(() => {
    if (covering) return;
    previous.current?.();
    previous.current = null;
  }, [covering]);
  useEffect(() => {
    if (!active) return;
    const hide = () => {
      if (document.hidden) setLayer((old) => old?.find ? (old.money ? { ...old, find: false } : null) : old);
    };
    // a page kept for Back by the browser holds nothing of Money; its address opens it afresh
    const exit = () => flushSync(() => {
      setPlace(null);
      setLayer(null);
    });
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted && onMoneyRoute()) setLayer({ money: "open", find: false });
    };
    const pop = () => {
      moneyNavigation.popped();
      setLayer((old) => onMoneyRoute() ? { money: "open", find: false } : old?.money ? { money: "kept", find: false } : null);
    };
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.isComposing || e.defaultPrevented || layer?.find || target.closest('[role="menu"]')) return;
      const editing = target.closest('input, textarea, select, [contenteditable="true"]');
      const command = (e.metaKey || e.ctrlKey) && !e.altKey;
      const shortcut = command && (e.shiftKey && e.key.toLowerCase() === "f" || open && e.key.toLowerCase() === "k");
      const dialog = target.closest('[role="dialog"]');
      if (dialog && !(shortcut && dialog.querySelector('.composer-body'))) return;
      const plain = !editing && !command && !e.altKey;
      const going = plain && goingTo();
      if (shortcut) find();
      else if (going && e.key === "m") open ? section("/") : money();
      else if (going && Object.hasOwn(MONEY_GOTO, e.key)) section(MONEY_GOTO[e.key]);
      else if (open && plain && e.key === "g") goTo();
      else if (!open || !plain || !press(e.key, going)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    // Mail's own keys stay out of Money and Find
    const shield = (e: KeyboardEvent) => covering && e.stopPropagation();
    document.addEventListener("keydown", shield);
    window.addEventListener("keydown", key, true);
    window.addEventListener("pagehide", exit);
    window.addEventListener("pageshow", shown);
    window.addEventListener("popstate", pop, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("keydown", shield);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pagehide", exit);
      window.removeEventListener("pageshow", shown);
      window.removeEventListener("popstate", pop, true);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active, open, covering, layer?.find, find, money, section, press]);
  // only closing the tab or reloading loses an unsaved edit, so only that asks
  const dirty = !!place?.dirty;
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty]);
  return (
    <controls.Provider value={active ? { find: () => find(), money: () => money(), inMoney: open, go: section, drafts: place?.drafts ?? [], openDraft, ...(link && { unlink: () => void disconnect(link) }) } : null}>
      <div className="h-full" inert={active && open}>{children}</div>
      {active && layer && <Overlay layer={layer} account={account} place={place} report={setPlace} target={target} lose={() => setTarget(undefined)} actions={{ go: section, mail, compose }}
        find={find} press={press} money={money} leave={leave} setLink={setLink} suspended={suspended} surface={surface}
        close={() => setLayer((old) => old?.money ? { ...old, find: false } : null)}
        drop={() => {
          setPlace(null);
          setTarget(undefined);
          setLayer((old) => old?.find ? { money: null, find: true } : null);
        }}
        openEntry={(id, context) => {
          setTarget(context);
          money(`/transactions?open=${id}`);
        }} />}
    </controls.Provider>
  );
}

type Linked = Extract<Access, { state: "linked" }>;
/** `link`: the access Money opened with, held through a bad connection until Tern says otherwise. `over`: nothing more to ask until someone tries again. */
type Grant = { access: Access | null; link: Linked | null; over: boolean; checked: number };
type Answer = { next: Access; visit?: number; expected?: string; final?: boolean } | "retry";

function settle(old: Grant, answer: Answer): Grant {
  if (answer === "retry") return { access: null, link: null, over: false, checked: old.checked };
  if (old.over) return old;
  const { next, visit = old.checked, expected, final } = answer;
  if (next.state === "linked") {
    const same = (old.link?.context ?? expected ?? next.context) === next.context && (old.link?.role ?? next.role) === next.role;
    if (same) return { access: next, link: old.link ?? next, over: false, checked: visit };
    return { access: { state: "revoked" }, link: null, over: true, checked: visit };
  }
  // out of reach is not lost: Money stays, covered, and is asked about again
  if (next.state === "unavailable" && !final) return { ...old, access: next, checked: visit };
  return { access: next, link: null, over: true, checked: visit };
}

const POLL = { open: 3000, kept: 15_000, unreachable: 5000 };

function Overlay({ layer, account, place, report, target, lose, actions, find, press, money, leave, close, drop, openEntry, setLink, suspended, surface: Surface }: {
  layer: Layer; account: string | null; place: Place | null; report: (place: Place | null) => void; target?: string;
  /** Access ended, so the link a Find result asked for no longer counts: the next check stands on its own. */
  lose: () => void;
  actions: Pick<MoneyShell, "go" | "mail" | "compose">;
  find: (query?: string) => void; press: (key: string, going: boolean) => void; money: (path?: string) => void;
  /** To Mail or Calendar, Money kept. */
  leave: () => void;
  /** Find closes. */
  close: () => void;
  /** Money goes, with nothing behind to keep. */
  drop: () => void;
  openEntry: (id: number, context: string) => void;
  setLink: (context: string | null) => void; suspended: boolean; surface: MoneySurface;
}) {
  const open = layer.money === "open";
  const kept = layer.money === "kept";
  const [{ access, link, over, checked }, dispatch] = useReducer(settle,
    suspended ? { access: unavailable, link: null, over: true, checked: 0 } : { access: null, link: null, over: false, checked: 0 });
  const root = useRef<HTMLDivElement>(null);
  const composing = useStore((s) => !!s.compose);
  const deny = useCallback((next: Access) => dispatch({ next: next.state === "linked" ? unavailable : next, final: true }), []);
  const unanswered = useCallback((next: Access) => dispatch({ next }), []);
  const [visit, setVisit] = useState(0);
  // each return to Money is a visit of its own, and shows nothing until its access is checked
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setVisit(visit + 1);
  }
  const paused = document.hidden || checked !== visit || access?.state !== "linked";
  const linked = !!link && !paused;
  // a link Find already had isn't enough to start Money on: only one checked since it was opened
  const started = useRef(false);
  started.current = !!link && !!layer.money && (started.current || linked);
  const narrow = useNarrow();
  const [menu, setMenu] = useState(false);
  // the drawer hands the keyboard back: to Money after choosing a place, else to its button
  const chose = useRef<"money" | "elsewhere" | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const choose = () => {
    if (menu) chose.current = "money";
    setMenu(false);
  };
  const focusMoney = () => {
    const section = root.current?.querySelector<HTMLElement>('section[aria-label="Money"]');
    section?.focus();
    // while Money is covered this does nothing; it takes the keyboard itself once it is back in view
    section?.querySelector<HTMLElement>("iframe")?.focus();
  };
  // Find and Settings opened from the drawer take the keyboard; the drawer gets out of their way
  const settings = useStore((state) => state.settingsOpen);
  useEffect(() => {
    if (!layer.find && !settings && open) return;
    setMenu((open) => {
      if (open) chose.current = "elsewhere";
      return false;
    });
  }, [layer.find, settings, open]);
  useLayoutEffect(() => {
    const visibility = () => flushSync(() => setVisit((previous) => previous + 1));
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  // arriving in Money, the keyboard is Money's: its own keys work at once, and Shift+Tab goes to Tern's sidebar
  useLayoutEffect(() => {
    if (open && !layer.find) focusMoney();
  }, [open, layer.find]);
  // Settings and the shortcuts list hand it back too, however they were opened
  const dialog = useStore((state) => state.settingsOpen || state.helpOpen);
  const covering = useRef(dialog);
  useEffect(() => {
    if (covering.current && !dialog && open) focusMoney();
    covering.current = dialog;
  }, [dialog, open]);
  const expected = useRef(target);
  expected.current = target;
  useLayoutEffect(() => {
    if (over || document.hidden) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let checking = false;
    const retries = access === null ? [500, 1500] : [];
    const check = async () => {
      if (checking || controller.signal.aborted) return;
      checking = true;
      clearTimeout(timer);
      const next: Access = await status(controller.signal).catch(() => unavailable);
      checking = false;
      if (controller.signal.aborted) return;
      if (next.state === "unavailable" && next.reason === "transport" && retries.length) {
        timer = setTimeout(check, retries.shift());
        return;
      }
      retries.length = 0;
      dispatch({ next, visit, expected: expected.current });
      timer = setTimeout(check, kept ? POLL.kept : next.state === "linked" ? POLL.open : POLL.unreachable);
    };
    const offline = () => dispatch({ next: unavailable, visit });
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener("offline", offline);
    void check();
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", offline);
      controller.abort();
      clearTimeout(timer);
    };
  }, [over, visit, kept]);
  const lost = over && !suspended;
  const unsaved = useRef(false);
  if (place) unsaved.current = place.dirty;
  useLayoutEffect(() => {
    if (!lost) return;
    if (unsaved.current) toast("Money closed. Its unsaved changes are gone.");
    unsaved.current = false;
    // nothing of where it was: the next access may be another ledger
    moneyNavigation.forget();
    lose();
  }, [lost]);
  // Money with no access to keep isn't kept
  const gone = kept && !link && access !== null;
  useLayoutEffect(() => {
    if (gone) drop();
  }, [gone]);

  const unlinkContext = access?.state === "linked" ? access.context : access?.state === "unavailable" ? access.unlinkContext : undefined;
  const linkable = layer.money && unlinkContext && (checked === visit || kept) ? unlinkContext : null;
  useLayoutEffect(() => {
    setLink(linkable);
    return () => setLink(null);
  }, [linkable, setLink]);
  const retry = () => {
    if (!link) dispatch("retry");
    setVisit((previous) => previous + 1);
  };
  const after = <A extends unknown[]>(action: (...args: A) => void) => (...args: A) => {
    choose();
    action(...args);
  };
  const moneyShell: MoneyShell = {
    section: linked ? (place?.section ?? null) : null,
    linked,
    page: linked ? (place?.page ?? null) : null,
    // while access is checked again Money keeps its place; without access, its row asks again
    go: after((to) => linked ? actions.go(to) : over ? retry() : undefined),
    mail: after(actions.mail),
    compose: after(actions.compose),
    resume: composing ? after(() => {
      leave();
      useStore.getState().minimizeCompose(false);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer-body[contenteditable="true"]')?.focus());
    }) : undefined,
  };
  return (
    <>
      {layer.money && <div ref={root} inert={kept} className={cn("fixed inset-0 z-40 flex bg-background", kept && "invisible")} onKeyDown={(e) => e.stopPropagation()}>
        <shell.Provider value={moneyShell}>
          {narrow ? <NarrowDrawer open={menu} onOpenChange={setMenu}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              const into = chose.current;
              chose.current = null;
              // Find and Settings keep the keyboard
              if (into === "elsewhere" || document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')) return;
              if (into) focusMoney();
              else opener.current?.focus();
            }}>
            <div className="flex w-full" onClickCapture={(e) => { if ((e.target as HTMLElement).closest("nav button")) choose(); }}>
              <Sidebar className="w-full" drawer />
            </div>
          </NarrowDrawer> : kept ? <div className="w-(--nav-width) shrink-0" /> : <Sidebar />}
          <section aria-label="Money" tabIndex={-1} className="relative flex min-w-0 flex-1 flex-col outline-none">
            {narrow && <NarrowBar menu={menu} opener={opener} onMenu={() => setMenu(true)} />}
            {link && started.current && <Surface paused={paused} hidden={kept} context={link.context} role={link.role} code={link.role === "ledger" ? link.code : undefined} deny={deny} find={find} press={press} report={report} />}
            {access?.state !== "linked" && !(link && !access) && <div className={cn("flex min-h-0", link ? "absolute inset-x-0 bottom-0 z-10 bg-background" : "flex-1", link && (narrow ? "top-12" : "top-0"))}>
              <AccessPanel access={access} suspended={suspended} kept={!!link} retry={retry} />
            </div>}
          </section>
        </shell.Provider>
      </div>}
      {layer.find && !(link && checked !== visit) && !document.hidden && <Find initial={layer.query} access={access} account={account} deny={unanswered} close={close}
        leave={(select) => {
          select();
          leave();
        }}
        showMoney={() => {
          money();
          retry();
        }}
        open={(id, context) => {
          openEntry(id, context);
          setVisit((previous) => previous + 1);
        }} />}
    </>
  );
}
