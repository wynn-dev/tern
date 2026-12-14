export const localDocument = (url: string) => url === "about:blank" || url === "about:srcdoc";

export function requestSequence() {
  let last = 0;
  return (id: unknown): id is number => {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= last) return false;
    last = id;
    return true;
  };
}

import type { Role } from "./operation";
import type { ExportKind } from "./transport";

export type Scheme = "light" | "dark";

/**
 * Money's page as Tern hosts it on the phone, its classes there before its first paint: Tern's resolved theme, and
 * `host-shell host-phone`, so Money draws iOS's surfaces with no bar or tabs of its own (Tern draws those natively).
 * Money sets the same classes once it starts; a Money too old to know them ignores them.
 */
export function hosted(bundle: string, scheme: Scheme) {
  const classes = `${scheme === "dark" ? "dark " : ""}host-shell host-phone`;
  const tag = /<html\b([^>]*)>/i.exec(bundle);
  if (!tag) {
    // after any doctype, which must come first or the page falls into quirks mode
    const doctype = /^\s*<!doctype[^>]*>/i.exec(bundle)?.[0] ?? "";
    return `${doctype}<html class="${classes}">${bundle.slice(doctype.length)}`;
  }
  const attributes = tag[1].replace(/\sclass\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/i, "");
  return bundle.slice(0, tag.index) + `<html${attributes} class="${classes}">` + bundle.slice(tag.index + tag[0].length);
}

export function wrapper(bundle: string, open?: number, role: Role = "ledger", code?: string, scheme?: Scheme) {
  if (open !== undefined && (!Number.isSafeInteger(open) || open < 1)) throw new Error("Invalid selection");
  const listed = role === "ledger" && typeof code === "string" && /^[a-f0-9]{12}$/.test(code) ? code : undefined;
  // Tern draws Money's navigation, Back and theme natively; without a scheme, Money draws its own as before. Under
  // Money (as the keyboard shrinks it) the page is iOS's ground, following the system as Tern on the phone does, so a
  // theme changed while Money is open leaves no strip of the old one
  const host = scheme === "light" || scheme === "dark" ? { shell: "host", back: "host", theme: scheme } : undefined;
  const source = JSON.stringify(host ? hosted(bundle, host.theme) : bundle).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; frame-src about:; form-action 'none'; base-uri 'none'">
<style>html,body,iframe{border:0;margin:0;display:block;width:100%;height:100%;color-scheme:light dark}${host ? "html{background:#fff}@media (prefers-color-scheme:dark){html{background:#000}}" : ""}</style>
<body><script>
window.addEventListener('load', () => {
  const tag = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  const send = data => window.ReactNativeWebView.postMessage(JSON.stringify({tag, data}));
  send({type:'wrapper'});
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox','allow-scripts allow-forms');
  frame.referrerPolicy = 'no-referrer';
  frame.title = 'Money';
  const viewport = window.visualViewport;
  // Tern says when iOS's keyboard shows or hides: with none, Money takes the whole page, whatever a viewport measured
  // mid-fold still says
  let keyboard = null;
  let resize = () => {};
  if (viewport) {
    frame.style.position = 'fixed';
    resize = () => {
      if (keyboard === false) { frame.style.height = '100%'; frame.style.top = '0px'; return; }
      if (viewport.scale !== 1 || viewport.height <= 0) return;
      frame.style.height = viewport.height + 'px';
      frame.style.top = viewport.offsetTop + 'px';
    };
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    window.addEventListener('resize', resize);
    resize();
  }
  let port;
  const close = () => { if (port) port.close(); frame.remove(); };
  window.addEventListener('pagehide', close, {once:true});
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== 'null' || port ||
        event.data?.type !== 'florin:ready' || event.ports.length !== 1) return;
    port = event.ports[0];
    port.onmessage = ({data}) => send(data);
    port.onmessageerror = () => send({type:'error'});
    window.ternMoney = message => {
      if (message.type === 'close') close();
      else if (message.type === 'suspend') frame.inert = message.value;
      else if (message.type === 'viewport') { keyboard = message.keyboard === true; resize(); }
      else port.postMessage(message);
    };
    send({type:'ready'});
    port.postMessage(${JSON.stringify({ type: "start", ...(role === "owner" && { role }), ...(listed && { code: listed }), open, ...host })});
  });
  frame.srcdoc = ${source};
  document.body.appendChild(frame);
}, {once:true});
</script>`;
}

/**
 * Where an owner's Money may send the person: a bank's or broker's own page,
 * over https, with no credentials in the address. Tern asks first.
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

/** Tern's own messages from an owner's Money: leave for a bank, or export. */
export function ownerMessage(data: unknown, role: Role) {
  if (role !== "owner" || !data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;
  const keys = Object.keys(message).sort().join();
  if (message.type === "external" && keys === "type,url") {
    const url = externalPage(message.url);
    return url && { type: "external", url } as const;
  }
  if (message.type === "export" && keys === "kind,type" && (message.kind === "transactions" || message.kind === "database")) {
    return { type: "export", kind: message.kind as ExportKind } as const;
  }
  return null;
}

export function deliver(value: object) {
  return `window.ternMoney?.(JSON.parse(${JSON.stringify(JSON.stringify(value))}));true;`;
}
