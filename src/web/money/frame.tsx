import { useLayoutEffect, useRef, useState } from "react";
import { type Access, application, executeOperation, status, unavailable } from "./client";
import { operationHandler } from "./operations";

export type FrameProps = {
  context: string;
  paused: boolean;
  open?: number;
  deny: (next: Access) => void;
  find: () => void;
  navigation: (back: (() => void) | null, editor?: { editorId?: number | null; dirty?: boolean }) => void;
};

const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;

export function startMessage(open?: number) {
  if (open === undefined) return { type: "start" };
  if (!Number.isSafeInteger(open) || open < 1) throw new Error("Invalid transaction");
  return { type: "start", open };
}

export function readyPort(event: MessageEvent, child: Window | null) {
  if (!child || event.source !== child || event.origin !== "null" || event.data?.type !== "florin:ready" || Object.keys(event.data).length !== 1 || event.ports.length !== 1) return null;
  return event.ports[0];
}

export function MoneyFrame({ context, open, deny, find, navigation, paused }: FrameProps) {
  const container = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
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
    frame.title = "Money · Florin";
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
      navigation(null);
      if (reason) deny(reason);
    }
    async function check() {
      if (hold.current) await hold.current;
      if (signal.aborted || hold.current) return false;
      const grant = await status(signal).catch(() => unavailable);
      if (signal.aborted) return false;
      if (grant.state === "linked" && grant.context === context) {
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
      if (!await check()) return;
      const handle = operationHandler(context, signal, check, executeOperation,
        (message) => channel.postMessage(message), () => stop(unavailable));
      channel.onmessageerror = () => stop(unavailable);
      channel.onmessage = ({ data }) => {
        if (signal.aborted) return;
        if (data?.type === "find") return hold.current ? undefined : find();
        if (data?.type === "navigation" && typeof data.canGoBack === "boolean") {
          navigation(data.canGoBack ? () => port?.postMessage({ type: "back" }) : null, data);
          return;
        }
        if (data?.type === "request") return void handle(data);
        stop(unavailable);
      };
      channel.postMessage(startMessage(open));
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
      frame.srcdoc = `<!doctype html>${policy}${html}`;
      container.current?.appendChild(frame);
    }).catch(() => stop(unavailable));
    return () => stop();
  }, [context, open, deny, navigation, find]);
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={container} inert={paused} className={paused ? "h-full opacity-0" : "h-full"} />
      {(loading || paused) && <div role="status" className="absolute inset-0 grid place-items-center bg-background text-[13px] text-muted-foreground">{paused ? "Checking Money access…" : "Opening Money…"}</div>}
    </div>
  );
}
