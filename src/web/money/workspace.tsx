import { ArrowLeftIcon, MenuIcon, SearchIcon, WalletIcon } from "lucide-react";
import { Dialog as Sheet } from "radix-ui";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { editorSelection } from "@/components/editor";
import { goingTo } from "@/hooks/keyboard";
import { formatRoute } from "@/lib/route";
import { moneyNavigation, onMoneyRoute } from "./navigation";
import { useStore } from "@/lib/store";
import { type Access, status, unavailable, unlink } from "./client";
import { toast } from "@/lib/toast";
import { clearMoney, onMoneyClear } from "./lifecycle";
import { type FrameProps, MoneyFrame, type Place } from "./frame";
import { Find } from "./find";
import { AccessPanel } from "./access";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Sidebar } from "@/components/sidebar";
import { controls, shell, useNarrow, type MoneyShell } from "./shell";

export type MoneySurface = ComponentType<FrameProps>;

// Where an Escape began, read before any dialog closes on it: by the time it bubbles up,
// a dialog that closed has taken its target out of the page, and with it the dialog around it.
const LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const layered = new WeakSet<Event>();
if (typeof window !== "undefined") window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && e.target instanceof Element && e.target.closest(LAYERS)) layered.add(e);
}, true);
/** Whether this Escape is for a dialog or menu over Money (Settings, the narrow menu), not Money. */
const overLayer = (e: Event) => layered.has(e) || (e.target instanceof Element && !!e.target.closest(LAYERS));
type Target = { id: number; context: string };
type Layer = { find: boolean; money: boolean; target?: Target; revision?: number };

export function WorkspaceButton({ action }: { action: "find" | "money" }) {
  const actions = useContext(controls);
  if (!actions) return null;
  return (
    <Button variant="ghost" size="sm" className="w-full justify-start gap-2 px-2 text-[13px] font-normal" onClick={actions[action]}
      onMouseDown={(event) => { if (document.activeElement?.matches(".composer-body")) event.preventDefault(); }}>
      {action === "find" ? <><SearchIcon /> Find <kbd className="ml-auto">{navigator.platform.includes("Mac") ? "⌘⇧F" : "Ctrl ⇧ F"}</kbd></> : <><WalletIcon /> Money <kbd className="ml-auto">G M</kbd></>}
    </Button>
  );
}

export function Workspace({ enabled, children, surface = MoneyFrame }: { enabled: boolean; children: ReactNode; surface?: MoneySurface }) {
  const [layer, setLayer] = useState<Layer | null>(() => enabled && onMoneyRoute() ? { money: true, find: false } : null);
  const account = useStore((s) => s.account);
  const [suspended, setSuspended] = useState(false);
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
  const active = enabled && window.top === window;
  // the link Settings can unlink: Money's, while it's open and its access is known
  const [link, setLink] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ id: number | null; dirty: boolean }>();
  const [pending, setPending] = useState<(() => void) | null>(null);
  const guard = useCallback((action: () => void) => {
    if (!editor?.dirty) return action();
    setLayer(old => old && { ...old, find: false });
    setPending(() => action);
  }, [editor]);
  const leave = useCallback(() => {
    setPending(null);
    setLayer(null);
    moneyNavigation.exit(formatRoute(useStore.getState()));
  }, []);
  const [internalBack, setInternalBack] = useState<(() => void) | null>(null);
  const navigation = useCallback<FrameProps["navigation"]>((action, metadata) => {
    setInternalBack(() => action);
    setPending(null);
    const id = metadata?.editorId;
    const valid = id === null || (typeof id === "number" && Number.isSafeInteger(id) && id > 0);
    setEditor(!metadata ? undefined : valid && typeof metadata.dirty === "boolean" ?
      { id, dirty: metadata.dirty } : { id: null, dirty: true });
  }, []);
  const back = useCallback(() => guard(() => {
    if (internalBack) return internalBack();
    setLayer(null);
    moneyNavigation.exit(formatRoute(useStore.getState()), true);
  }), [internalBack, guard]);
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
  const find = useCallback(() => {
    remember();
    setLayer((old) => ({ money: false, ...old, find: true }));
  }, []);
  const money = useCallback(() => {
    remember();
    moneyNavigation.enter();
    setLayer({ money: true, find: false });
  }, []);
  useLayoutEffect(() => active ? onMoneyClear(leave) : undefined, [active, leave]);
  const priorAccount = useRef(account);
  useLayoutEffect(() => {
    if (!active || priorAccount.current !== account) leave();
    priorAccount.current = account;
  }, [active, account, leave]);
  useLayoutEffect(() => {
    if (!layer) {
      previous.current?.();
      previous.current = null;
    }
  }, [layer]);
  useEffect(() => {
    if (!active) return;
    const hide = () => {
      if (document.hidden) setPending(null);
      if (!document.hidden || !layer?.find) return;
      if (layer.money) setLayer({ ...layer, find: false });
      else leave();
    };
    const exit = () => flushSync(leave);
    const pop = (event: PopStateEvent) => {
      if (layer?.money && editor?.dirty) {
        event.stopImmediatePropagation();
        if (!onMoneyRoute()) moneyNavigation.enter();
        guard(leave);
        return;
      }
      setLayer(onMoneyRoute() ? { money: true, find: false } : null);
    };
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.isComposing || e.defaultPrevented || pending || layer?.find || target.closest('[role="menu"]')) return;
      const editing = target.closest('input, textarea, select, [contenteditable="true"]');
      const shortcut = (e.metaKey || e.ctrlKey) && !e.altKey && (e.shiftKey && e.key.toLowerCase() === "f" || layer?.money && e.key.toLowerCase() === "k");
      const dialog = target.closest('[role="dialog"]');
      if (dialog && !(shortcut && dialog.querySelector('.composer-body'))) return;
      const go = !layer && !editing && !e.ctrlKey && !e.metaKey && !e.altKey && goingTo() && e.key === "m";
      if (!shortcut && !go) return;
      e.preventDefault();
      e.stopPropagation();
      if (go) money(); else find();
    };
    const shield = (e: KeyboardEvent) => {
      if (!layer) return;
      e.stopPropagation();
      if (e.key === "Escape" && !layer.find && !pending && !overLayer(e)) back();
    };
    document.addEventListener("keydown", shield);
    window.addEventListener("keydown", key, true);
    window.addEventListener("pagehide", exit);
    window.addEventListener("popstate", pop, true);
    if (editor?.dirty) window.addEventListener("beforeunload", unload);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("keydown", shield);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pagehide", exit);
      window.removeEventListener("popstate", pop, true);
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active, layer, find, money, leave, back, editor, guard, pending]);
  return (
    <controls.Provider value={active ? { find, money, ...(layer?.money && { guard }), ...(link && { unlink: () => void disconnect(link) }) } : null}>
      <div className="h-full" inert={active && layer?.money}>{children}</div>
      {active && layer && <Overlay key={layer.revision ?? 0} layer={layer} account={account} setLayer={setLayer} leave={leave} goBack={back} inside={!!internalBack} navigation={navigation} find={find} setLink={setLink} suspended={suspended} surface={surface} guard={guard} editorId={editor?.id} />}
      {active && layer && pending && <Dialog open onOpenChange={() => setPending(null)}>
        <DialogContent className="sm:max-w-sm" onEscapeKeyDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
          <DialogTitle>Discard unsaved Money changes?</DialogTitle>
          <DialogDescription>Leaving this view will lose any unsaved changes.</DialogDescription>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button variant="outline">Keep editing</Button></DialogClose>
            <Button variant="destructive" onClick={() => { setPending(null); pending(); }}>Discard changes</Button>
          </div>
        </DialogContent>
      </Dialog>}
    </controls.Provider>
  );
}

function Overlay({ layer, account, setLayer, leave, goBack, inside, navigation, find, setLink, suspended, surface: Surface, guard, editorId }: {
  guard: (action: () => void) => void; editorId?: number | null; inside: boolean;
  navigation: FrameProps["navigation"]; find: () => void;
  setLink: (context: string | null) => void; suspended: boolean;
  layer: Layer; account: string | null; setLayer: (layer: Layer | null) => void; leave: () => void; goBack: () => void; surface?: MoneySurface;
}) {
  const [access, setAccess] = useState<Access | null>(suspended ? unavailable : null);
  const root = useRef<HTMLDivElement>(null);
  const draft = useStore((s) => !!s.compose);
  const resume = () => {
    leave();
    useStore.getState().minimizeCompose(false);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer-body[contenteditable="true"]')?.focus());
  };
  const deny = useCallback((next: Access) => setAccess(next.state === "linked" ? unavailable : next), []);
  const blocked = access !== null && access.state !== "linked";
  const [visit, setVisit] = useState(0);
  const [verified, setVerified] = useState(0);
  const paused = !blocked && (document.hidden || verified !== visit);
  const [place, setPlace] = useState<Place | null>(null);
  const narrow = useNarrow();
  const [menu, setMenu] = useState(false);
  // the drawer hands the keyboard back: to Money after choosing a place, else to its button
  const chose = useRef<"money" | "elsewhere" | null>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const choose = () => {
    if (menu) chose.current = "money";
    setMenu(false);
  };
  // Find opened from the drawer takes the keyboard; the drawer gets out of its way
  useEffect(() => {
    if (!layer.find) return;
    setMenu((open) => {
      if (open) chose.current = "elsewhere";
      return false;
    });
  }, [layer.find]);
  useLayoutEffect(() => {
    const visibility = () => flushSync(() => setVisit((previous) => previous + 1));
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  // arriving in Money, the keyboard lands on Money itself: Tab goes in, Shift+Tab to Tern's sidebar
  useLayoutEffect(() => {
    if (layer.money && !layer.find) root.current?.querySelector<HTMLElement>('section[aria-label="Money"]')?.focus();
  }, [layer.money, layer.find]);
  useLayoutEffect(() => {
    if (blocked && layer.target) setLayer({ ...layer, target: undefined });
  }, [blocked, layer, setLayer]);
  useLayoutEffect(() => {
    if (blocked || document.hidden) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let checking = false;
    const check = async () => {
      if (checking || controller.signal.aborted) return;
      checking = true;
      clearTimeout(timer);
      const next = await status(controller.signal).catch(() => unavailable);
      checking = false;
      if (controller.signal.aborted) return;
      setVerified(visit);
      setAccess((old) => {
        if (old && old.state !== "linked") return old;
        const expected = layer.target?.context ?? old?.context;
        if (next.state === "linked" && expected && next.context !== expected) return { state: "revoked" };
        if (next.state === "linked" && old?.state === "linked" && next.role !== old.role) return { state: "revoked" };
        return next;
      });
      if (next.state === "linked") timer = setTimeout(check, 3000);
    };
    const offline = () => setAccess(unavailable);
    window.addEventListener("focus", check);
    window.addEventListener("offline", offline);
    void check();
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("offline", offline);
      controller.abort();
      clearTimeout(timer);
    };
  }, [blocked, layer.target, visit]);

  const unlinkContext = access?.state === "linked" ? access.context : access?.state === "unavailable" ? access.unlinkContext : undefined;
  const linkable = layer.money && unlinkContext && !paused ? unlinkContext : null;
  useLayoutEffect(() => {
    setLink(linkable);
    return () => setLink(null);
  }, [linkable, setLink]);
  const showMoney = () => {
    moneyNavigation.enter();
    setLayer({ money: true, find: false, revision: (layer.revision ?? 0) + 1 });
  };
  const linked = access?.state === "linked" && !paused;
  // every way out of a place asks first about an unsaved edit, and folds the narrow menu
  const away = (action: () => void) => {
    choose();
    guard(action);
  };
  const moneyShell: MoneyShell = {
    section: linked ? (place?.section ?? null) : null,
    linked,
    page: linked ? (place?.page ?? null) : null,
    go: (to) => {
      choose();
      // While access is rechecked Money keeps its place and its edit: nothing to reopen yet
      if (!linked) return paused ? undefined : showMoney();
      // Only the open report or part of Settings is surely where Money is already;
      // a section's row also leaves whatever is open inside it.
      if (place && to !== place.page) guard(() => place.go(to));
    },
    mail: (view) => away(() => {
      const state = useStore.getState();
      if (state.view !== view) {
        state.setView(view);
        return leave();
      }
      setLayer(null);
      moneyNavigation.exit(formatRoute(state), true);
    }),
    compose: () => away(() => {
      leave();
      useStore.getState().openCompose();
    }),
    resume: draft ? () => away(resume) : undefined,
    // the narrow bar carries Back itself, beside the menu
    back: linked && inside && !narrow ? () => { choose(); goBack(); } : undefined,
  };
  return (
    <>
      {layer.money && <div ref={root} className="fixed inset-0 z-40 flex bg-background"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !layer.find && !overLayer(e.nativeEvent)) goBack();
        }}>
        <shell.Provider value={moneyShell}>
          {narrow ? <Sheet.Root open={menu} onOpenChange={setMenu}>
            <Sheet.Portal>
              <Sheet.Overlay className="fixed inset-0 z-50 bg-black/30 duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
              <Sheet.Content ref={drawer} aria-describedby={undefined}
                onOpenAutoFocus={(e) => {
                  e.preventDefault();
                  const rows = drawer.current;
                  (rows?.querySelector<HTMLElement>('[aria-current="page"]') ?? rows?.querySelector<HTMLElement>("nav button, aside button:not(:disabled)"))?.focus();
                }}
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  const into = chose.current;
                  chose.current = null;
                  // Find, or a question about unsaved changes, keeps the keyboard
                  if (into === "elsewhere" || document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')) return;
                  (into ? root.current?.querySelector<HTMLElement>('section[aria-label="Money"]') : opener.current)?.focus();
                }}
                className="fixed inset-y-0 left-0 z-50 flex w-[min(280px,85vw)] bg-sidebar shadow-2xl outline-none duration-200 ease-(--ease-snap) data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:animate-in data-[state=open]:slide-in-from-left">
                <Sheet.Title className="sr-only">Tern</Sheet.Title>
                <Sidebar className="w-full" />
              </Sheet.Content>
            </Sheet.Portal>
          </Sheet.Root> : <Sidebar />}
        </shell.Provider>
        <section aria-label="Money" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          {narrow && <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
            {linked && inside && <IconButton label="Back" kbd="Esc" onClick={goBack}><ArrowLeftIcon /></IconButton>}
            <IconButton ref={opener} label="Menu" data-money-menu aria-expanded={menu} onClick={() => setMenu(true)}><MenuIcon /></IconButton>
            <span className="flex items-center gap-1.5 pl-1 text-[13.5px] font-medium"><WalletIcon className="size-[15px]" /> Money</span>
            <IconButton label="Find" className="ml-auto" onClick={find}><SearchIcon /></IconButton>
          </div>}
          {access?.state === "linked" && Surface ? <Surface paused={paused} open={layer.target?.id} context={access.context} role={access.role} code={access.role === "ledger" ? access.code : undefined} deny={deny} find={find} navigation={navigation} place={setPlace} /> :
            <AccessPanel access={access} suspended={suspended} retry={showMoney} />}
        </section>
      </div>}
      {layer.find && !paused && <Find access={access} account={account} deny={deny} leave={select => guard(() => { leave(); select(); })} showMoney={showMoney}
        close={() => layer.money ? setLayer({ ...layer, find: false }) : leave()}
        open={(id, context) => {
          if (layer.money && editorId === id && access?.state === "linked" && access.context === context) {
            setVisit(previous => previous + 1);
            setLayer({ ...layer, find: false });
            return;
          }
          guard(() => {
            moneyNavigation.enter();
            setLayer({ money: true, find: false, target: { id, context }, revision: (layer.revision ?? 0) + 1 });
          });
        }} />}
    </>
  );
}
