export const localDocument = (url: string) => url === "about:blank" || url === "about:srcdoc";

export function requestSequence() {
  let last = 0;
  return (id: unknown): id is number => {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= last) return false;
    last = id;
    return true;
  };
}

export function wrapper(bundle: string, open?: number) {
  if (open !== undefined && (!Number.isSafeInteger(open) || open < 1)) throw new Error("Invalid selection");
  const source = JSON.stringify(bundle).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; frame-src about:; form-action 'none'; base-uri 'none'">
<style>html,body,iframe{border:0;margin:0;display:block;width:100%;height:100%;color-scheme:light dark}</style>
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
  if (viewport) {
    frame.style.position = 'fixed';
    const resize = () => {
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
      else port.postMessage(message);
    };
    send({type:'ready'});
    port.postMessage(${JSON.stringify({ type: "start", open })});
  });
  frame.srcdoc = ${source};
  document.body.appendChild(frame);
}, {once:true});
</script>`;
}

export function deliver(value: object) {
  return `window.ternMoney?.(JSON.parse(${JSON.stringify(JSON.stringify(value))}));true;`;
}
