import { useLayoutEffect, useRef, useState } from "react";
import { ExternalLinkIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import { type Access, type ExportKind, application, executeOperation, exportLedger, status, unavailable } from "./client";
import { type Check, operationHandler, type Role } from "./operations";
import { isMove, type Move, moneyNavigation, type Step } from "./navigation";
import { type Destination, isPage, isSection, type Page, type Section } from "./sections";
import { type DraftNote, isLedgerDate } from "../../shared/money-place";
import { useTheme, type Theme } from "@/hooks/theme";

/** What Money last said: where it is, what is unsaved in it, and how to take it elsewhere. */
export type Place = {
  section: Section | null;
  page: Page | null;
  /** Entries with an unsaved edit, which Money keeps in memory while Mail or Calendar shows. */
  drafts: DraftNote[];
  /** Whether closing Money would lose something: one of those, or a form left open. */
  dirty: boolean;
  go: (to: Destination) => void;
};

export type FrameProps = {
  context: string;
  role?: Role;
  code?: string;
  /** Access is being checked again: Money is covered and can't be reached, and its calls wait. */
  paused: boolean;
  /** Mail or Calendar shows: Money keeps its place out of sight. */
  hidden: boolean;
  /** Money can't go on: access ended, or its page failed. */
  deny: (next: Access) => void;
  /** `query`: what to look for, such as the payee whose receipt someone wants. */
  find: (query?: string) => void;
  /** A key pressed in Money that belongs to all of Tern. `going`: G came just before. */
  press: (key: string, going: boolean) => void;
  /** What Money said; null while it starts and once it closes. */
  report: (place: Place | null) => void;
};

const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;

/**
 * How Money starts: with Tern's sidebar, theme and history instead of its own,
 * on the step the address bar is at.
 */
export function startMessage(step: Step, theme: Theme, role: Role = "ledger", code?: string) {
  const listed = role === "ledger" && typeof code === "string" && /^[a-f0-9]{12}$/.test(code) ? code : undefined;
  return {
    type: "start", shell: "host", history: "host", theme, path: step.path, key: step.key,
    ...(role === "owner" && { role }), ...(listed && { code: listed }),
  } as const;
}

/** Money's page in Tern's theme from its first paint, before `start` arrives. */
export function themedSource(html: string, theme: Theme) {
  return html.replace(/<html( lang="[a-z-]+")?>/i, (_, lang = "") => `<html${lang} class="host-shell${theme === "dark" ? " dark" : ""}">`);
}

/** Money's report of where it is and what is unsaved in it, taken field by field. */
export function readReport(data: Record<string, unknown>): Omit<Place, "go"> & { at?: Move } {
  const drafts = (Array.isArray(data.drafts) ? data.drafts.slice(0, 50) : []).flatMap((draft: Partial<DraftNote> | null) => {
    const id = draft?.id === null ? null : Number.isSafeInteger(draft?.id) && draft!.id! > 0 ? draft!.id! : undefined;
    return id === undefined || typeof draft?.title !== "string" ? [] : [{ id, title: draft.title.slice(0, 120), ...(isLedgerDate(draft.date) && { date: draft.date }) }];
  });
  return {
    section: isSection(data.section) ? data.section : null,
    page: isPage(data.page) ? data.page : null,
    drafts,
    dirty: data.dirty === true || drafts.length > 0,
    ...(isMove(data.at) && { at: data.at }),
  };
}

/**
 * Where an owner's Money may send the person: a bank's or broker's own page,
 * over https, with no credentials in the address. Tern asks first and opens it
 * in a new tab; Money waits for Tern to report the bank's answer.
 */
export function externalPage(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
    return url;
  } catch {
    return null;
  }
}

const exportKinds = new Set<unknown>(["transactions", "database"]);

/** Tern's own messages from an owner's Money: leave for a bank, or export. */
export function ownerMessage(data: unknown, role: Role) {
  if (role !== "owner" || !data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;
  const keys = Object.keys(message).sort().join();
  if (message.type === "external" && keys === "type,url") {
    const url = externalPage(message.url);
    return url && { type: "external", url } as const;
  }
  if (message.type === "export" && keys === "kind,type" && exportKinds.has(message.kind)) {
    return { type: "export", kind: message.kind as ExportKind } as const;
  }
  return null;
}

export function readyPort(event: MessageEvent, child: Window | null) {
  if (!child || event.source !== child || event.origin !== "null" || event.data?.type !== "florin:ready" || Object.keys(event.data).length !== 1 || event.ports.length !== 1) return null;
  return event.ports[0];
}

/** Whether the keyboard is nowhere in particular, so Money may take it: not in Tern's sidebar, a dialog or a menu. */
const idleFocus = () => {
  const at = document.activeElement;
  return !at || at === document.body || at.matches('section[aria-label="Money"], iframe');
};

export function MoneyFrame({ context, role = "ledger", code, paused, hidden, ...host }: FrameProps) {
  // what Tern does with Money's messages changes as it draws; the frame must outlive that, with the edits in it
  const tern = useRef(host);
  useLayoutEffect(() => { tern.current = host; });
  const container = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const themed = useRef(theme);
  themed.current = theme;
  const tell = useRef<((message: object) => void) | null>(null);
  // Tern's theme changes live, without reopening Money
  useLayoutEffect(() => tell.current?.({ type: "theme", value: theme }), [theme]);
  const [loading, setLoading] = useState(true);
  const [leaving, setLeaving] = useState<URL | null>(null);
  const hold = useRef<Promise<void> | null>(null);
  useLayoutEffect(() => {
    if (!paused) return;
    let resume: () => void;
    hold.current = new Promise<void>((resolve) => { resume = resolve; });
    return () => {
      hold.current = null;
      resume();
    };
  }, [paused]);
  const covered = paused || hidden;
  const inView = useRef(!covered);
  inView.current = !covered;
  // Out of view, Money's page takes no keys, whatever still had the focus in it. Back in view, on access just
  // checked, it reads again what may have changed and takes the keyboard back.
  useLayoutEffect(() => {
    tell.current?.({ type: covered ? "pause" : "resume" });
    if (covered || !tell.current) return;
    if (idleFocus()) container.current?.querySelector("iframe")?.focus();
  }, [covered]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const frame = document.createElement("iframe");
    frame.title = "Money";
    frame.className = "h-full w-full border-0";
    frame.sandbox.add("allow-scripts", "allow-forms");
    frame.referrerPolicy = "no-referrer";
    let port: MessagePort | null = null;
    let loaded = false;
    const post = (message: object) => port?.postMessage(message);
    const visit = (step: Step, was?: string) => post({ type: "visit", path: step.path, key: step.key, ...(was && { was }) });
    const timeout = setTimeout(() => stop(unavailable), 12_000);
    function stop(reason?: Access) {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timeout);
      port?.close();
      port = null;
      frame.remove();
      tell.current = null;
      moneyNavigation.visit = () => {};
      tern.current.report(null);
      if (reason) tern.current.deny(reason);
    }
    /** Reads wait while access is checked again; each write asks for itself, just before and just after. */
    async function check(write: boolean): Promise<Check> {
      if (!write) {
        while (hold.current && !signal.aborted) await hold.current;
        return signal.aborted ? "lost" : "ok";
      }
      const grant = await status(signal).catch(() => unavailable);
      if (signal.aborted) return "lost";
      if (grant.state === "linked" && grant.context === context && grant.role === role) return "ok";
      if (grant.state === "unavailable") return "unreachable";
      stop(grant.state === "linked" ? { state: "revoked" } : grant);
      return "lost";
    }
    const ready = async (event: MessageEvent) => {
      if (signal.aborted || port) return;
      const channel = readyPort(event, frame.contentWindow);
      if (!channel) return;
      port = channel;
      clearTimeout(timeout);
      if (await check(false) !== "ok") return;
      const handle = operationHandler(context, signal, check, executeOperation,
        (message) => channel.postMessage(message), () => stop(unavailable), role);
      const allowed = async () => (await check(true)) === "ok" && !signal.aborted;
      let exporting = false;
      channel.onmessageerror = () => stop(unavailable);
      channel.onmessage = ({ data }) => {
        if (signal.aborted) return;
        if (data?.type === "find") return inView.current ? tern.current.find(typeof data.query === "string" ? data.query.slice(0, 200) : undefined) : undefined;
        if (data?.type === "key" && typeof data.key === "string" && data.key.length === 1) {
          return inView.current ? tern.current.press(data.key, data.going === true) : undefined;
        }
        if (data?.type === "navigation") {
          const { at, ...place } = readReport(data);
          if (at) moneyNavigation.moved(at);
          return tern.current.report({ ...place, go: (to) => {
            post({ type: "go", to });
            frame.focus();
          } });
        }
        if (data?.type === "request") return void handle(data);
        const owner = ownerMessage(data, role);
        if (owner?.type === "external") return void allowed().then((ok) => ok && setLeaving(owner.url));
        if (owner?.type === "export") {
          if (exporting) return;
          exporting = true;
          toast("Preparing the export…");
          void allowed().then((ok) => { if (ok) return exportLedger(context, owner.kind, signal); })
            .catch(() => signal.aborted || toast.error("Couldn’t export the ledger. Try again."))
            .finally(() => { exporting = false; });
          return;
        }
        stop(unavailable);
      };
      channel.postMessage(startMessage(moneyNavigation.at ?? moneyNavigation.read(), themed.current, role, code));
      moneyNavigation.visit = visit;
      tell.current = post;
      if (!inView.current) post({ type: "pause" });
      setLoading(false);
      if (inView.current && idleFocus()) frame.focus();
    };
    window.addEventListener("message", ready, { signal });
    frame.onload = () => {
      if (loaded) stop(unavailable);
      loaded = true;
    };
    void application(context, signal).then((html) => {
      if (signal.aborted) return;
      frame.srcdoc = `<!doctype html>${policy}${themedSource(html, themed.current)}`;
      container.current?.appendChild(frame);
    }).catch(() => stop(unavailable));
    return () => {
      stop();
      setLeaving(null);
    };
  }, [context, role, code]);
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={container} inert={paused} className={paused ? "h-full opacity-0" : "h-full"} />
      {/* checking takes a moment at most, so it only says so when it takes longer */}
      {(loading || paused) && <div role="status" className="absolute inset-0 grid place-items-center bg-background text-[13px] text-muted-foreground">
        <span className="animate-in fade-in-0 fill-mode-backwards delay-500 duration-150">{paused ? "Checking Money access…" : "Opening Money…"}</span>
      </div>}
      <Dialog open={!!leaving && !covered} onOpenChange={(next) => { if (!next) setLeaving(null); }}>
        <DialogContent className="sm:max-w-sm" onKeyDown={(event) => event.stopPropagation()}>
          <DialogTitle>Continue to {leaving?.hostname}?</DialogTitle>
          <DialogDescription>It opens in a new tab. Finish there, then come back to this tab: Money completes the connection here.</DialogDescription>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button onClick={() => {
              if (leaving) window.open(leaving.href, "_blank", "noopener,noreferrer");
              setLeaving(null);
            }}><ExternalLinkIcon /> Continue</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
