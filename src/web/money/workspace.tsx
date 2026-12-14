import { ArrowLeftIcon, PenLineIcon, SearchIcon, WalletIcon } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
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
import { type FrameProps, MoneyFrame } from "./frame";
import { Find } from "./find";
import { AccessPanel, UnlinkButton } from "./access";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export type MoneySurface = ComponentType<FrameProps>;
type Target = { id: number; context: string };
type Layer = { find: boolean; money: boolean; target?: Target; revision?: number };
const controls = createContext<{ find: () => void; money: () => void } | null>(null);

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
      if (e.key === "Escape" && !layer.find && !pending) back();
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
    <controls.Provider value={active ? { find, money } : null}>
      <div className="h-full" inert={active && layer?.money}>{children}</div>
      {active && layer && <Overlay key={layer.revision ?? 0} layer={layer} account={account} setLayer={setLayer} leave={leave} goBack={back} inside={!!internalBack} navigation={navigation} find={find} disconnect={disconnect} suspended={suspended} surface={surface} guard={guard} editorId={editor?.id} />}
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

function Overlay({ layer, account, setLayer, leave, goBack, inside, navigation, find, disconnect, suspended, surface: Surface, guard, editorId }: {
  guard: (action: () => void) => void; editorId?: number | null;
  inside: boolean; navigation: FrameProps["navigation"]; find: () => void;
  disconnect: (context: string) => void; suspended: boolean;
  layer: Layer; account: string | null; setLayer: (layer: Layer) => void; leave: () => void; goBack: () => void; surface?: MoneySurface;
}) {
  const [access, setAccess] = useState<Access | null>(suspended ? unavailable : null);
  const back = useRef<HTMLButtonElement>(null);
  const calendar = useStore((s) => s.view === "calendar");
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
  useLayoutEffect(() => {
    const visibility = () => flushSync(() => setVisit((previous) => previous + 1));
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  useLayoutEffect(() => { if (layer.money && !layer.find) back.current?.focus(); }, [layer.money, layer.find]);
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
  const showMoney = () => {
    moneyNavigation.enter();
    setLayer({ money: true, find: false, revision: (layer.revision ?? 0) + 1 });
  };
  return (
    <>
      {layer.money && <section aria-label="Money" className="fixed inset-0 z-40 flex flex-col bg-background"
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape" && !layer.find) goBack(); }}>
        <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b bg-sidebar px-3 py-1.5">
          <Button ref={back} variant="ghost" size="sm" className="focus-visible:ring-1 focus-visible:ring-brand" onClick={goBack}><ArrowLeftIcon /> {inside ? "Back" : calendar ? "Back to Calendar" : "Back to Mail"}</Button>
          <h1 className="flex items-center gap-2 border-l pl-4 text-sm font-semibold"><WalletIcon className="size-4" />Money</h1>
          <div className="ml-auto flex items-center gap-2">
            {draft && <Button variant="secondary" size="sm" onClick={() => guard(resume)}><PenLineIcon /> Resume draft</Button>}
            <div><WorkspaceButton action="find" /></div>
          </div>
          {unlinkContext && !paused && <UnlinkButton key={unlinkContext} confirm={() => disconnect(unlinkContext)} />}
        </header>
        {access?.state === "linked" && Surface ? <Surface paused={paused} open={layer.target?.id} context={access.context} role={access.role} code={access.role === "ledger" ? access.code : undefined} deny={deny} find={find} navigation={navigation} /> :
          <AccessPanel access={access} suspended={suspended} retry={showMoney} />}
      </section>}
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
