import { useLayoutEffect, useRef, useState } from "react";
import { ExternalLinkIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import { type Access, type ExportKind, application, executeOperation, exportLedger, status, unavailable } from "./client";
import { operationHandler, type Role } from "./operations";
import { type Destination, isPage, isSection, type Page, type Section } from "./sections";
import { useTheme, type Theme } from "@/hooks/theme";

/** Where Money is, and how Tern's sidebar takes it elsewhere: only once Money said it can. */
export type Place = { section: Section; page: Page | null; go: (to: Destination) => void };

export type FrameProps = {
  context: string;
  role?: Role;
  code?: string;
  paused: boolean;
  open?: number;
  deny: (next: Access) => void;
  find: () => void;
  navigation: (back: (() => void) | null, editor?: { editorId?: number | null; dirty?: boolean }) => void;
  /** Money's place for the sidebar; null while it starts, closes, or is a Money too old to be told where to go. */
  place?: (place: Place | null) => void;
};

const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;

export function startMessage(open?: number, role: Role = "ledger", code?: string) {
  const listed = role === "ledger" && typeof code === "string" && /^[a-f0-9]{12}$/.test(code) ? code : undefined;
  const start = { type: "start", ...(role === "owner" && { role }), ...(listed && { code: listed }) };
  if (open === undefined) return start;
  if (!Number.isSafeInteger(open) || open < 1) throw new Error("Invalid transaction");
  return { ...start, open };
}

/**
 * Tern draws Money's places in its sidebar and Money follows Tern's theme.
 * A Money too old to know these words ignores them and keeps its own bar.
 */
export function shellStart(start: object, theme: Theme) {
  return { ...start, shell: "host", theme } as const;
}

/** Money's page in Tern's theme from its first paint, before `start` arrives. */
export function themedSource(html: string, theme: Theme) {
  return html.replace(/<html( lang="[a-z-]+")?>/i, (_, lang = "") => `<html${lang} class="host-shell${theme === "dark" ? " dark" : ""}">`);
}

/** A Money that reports its place can be sent to another; an older one, never. */
export function reportedSection(data: { section?: unknown }) {
  return isSection(data.section) ? data.section : null;
}

/** Which of a section's pages is open (a report, a part of Settings), when Money says. */
export function reportedPage(data: { page?: unknown }) {
  return isPage(data.page) ? data.page : null;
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

export function MoneyFrame({ context, role = "ledger", code, open, deny, find, navigation, paused, place }: FrameProps) {
  const container = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const themed = useRef(theme);
  themed.current = theme;
  // Tern's theme changes live, without reopening Money, once Money has said it follows
  const follow = useRef<((theme: Theme) => void) | null>(null);
  useLayoutEffect(() => follow.current?.(theme), [theme]);
  const placed = useRef(place);
  placed.current = place;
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
  useLayoutEffect(() => {
    const controller = new AbortController();
    navigation(null, {});
    const { signal } = controller;
    const frame = document.createElement("iframe");
    frame.title = "Money";
    frame.className = "h-full w-full border-0";
    frame.sandbox.add("allow-scripts", "allow-forms");
    frame.referrerPolicy = "no-referrer";
    let port: MessagePort | null = null;
    let loaded = false;
    const timeout = setTimeout(() => stop(unavailable), 12_000);
    function stop(reason?: Access) {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timeout);
      port?.close();
      port = null;
      frame.remove();
      follow.current = null;
      placed.current?.(null);
      navigation(null);
      if (reason) deny(reason);
    }
    async function check(method?: string) {
      if (hold.current) await hold.current;
      if (signal.aborted || hold.current) return false;
      if (method === "GET") return true;
      const grant = await status(signal).catch(() => unavailable);
      if (signal.aborted) return false;
      if (grant.state === "linked" && grant.context === context && grant.role === role) {
        if (hold.current) await hold.current;
        return !signal.aborted && !hold.current;
      }
      stop(grant.state === "linked" ? { state: "revoked" } : grant);
      return false;
    }
    const ready = async (event: MessageEvent) => {
      if (signal.aborted || port) return;
      const channel = readyPort(event, frame.contentWindow);
      if (!channel) return;
      port = channel;
      if (!await check("GET")) return;
      const handle = operationHandler(context, signal, check, executeOperation,
        (message) => channel.postMessage(message), () => stop(unavailable), role);
      let exporting = false;
      channel.onmessageerror = () => stop(unavailable);
      channel.onmessage = ({ data }) => {
        if (signal.aborted) return;
        if (data?.type === "find") return hold.current ? undefined : find();
        if (data?.type === "navigation" && typeof data.canGoBack === "boolean") {
          navigation(data.canGoBack ? () => port?.postMessage({ type: "back" }) : null, data);
          const section = reportedSection(data);
          if (section && !follow.current) {
            let sent = themed.current;
            follow.current = (next) => {
              if (next !== sent) port?.postMessage({ type: "theme", value: (sent = next) });
            };
            follow.current(themed.current);
          }
          placed.current?.(section && { section, page: reportedPage(data), go: (to) => port?.postMessage({ type: "go", to }) });
          return;
        }
        if (data?.type === "request") return void handle(data);
        const owner = ownerMessage(data, role);
        if (owner?.type === "external") return void check().then((ok) => ok && !signal.aborted && setLeaving(owner.url));
        if (owner?.type === "export") {
          if (exporting) return;
          exporting = true;
          toast("Preparing the export…");
          void check().then((ok) => { if (ok) return exportLedger(context, owner.kind, signal); })
            .catch(() => signal.aborted || toast.error("Couldn’t export the ledger. Try again."))
            .finally(() => { exporting = false; });
          return;
        }
        stop(unavailable);
      };
      channel.postMessage(shellStart(startMessage(open, role, code), themed.current));
      clearTimeout(timeout);
      setLoading(false);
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
  }, [context, role, code, open, deny, navigation, find]);
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={container} inert={paused} className={paused ? "h-full opacity-0" : "h-full"} />
      {(loading || paused) && <div role="status" className="absolute inset-0 grid place-items-center bg-background text-[13px] text-muted-foreground">{paused ? "Checking Money access…" : "Opening Money…"}</div>}
      <Dialog open={!!leaving && !paused} onOpenChange={(next) => { if (!next) setLeaving(null); }}>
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
