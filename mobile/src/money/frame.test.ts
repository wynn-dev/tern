import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { deliver, localDocument, ownerMessage, requestSequence, wrapper } from "./frame";
import { clearExports, shareExport, type ExportIO } from "./export";
import { transport } from "./transport";

test("isolated local document: a single ready port, exact item, Back, no markup or globals from the child", () => {
  const bundle = "<!doctype html><script>window.childOnly=true;</script>";
  const html = wrapper(bundle, 71);
  expect(html).not.toContain(bundle);
  expect(html).not.toContain("allow-same-origin");
  expect(html).toContain("width=device-width, initial-scale=1, viewport-fit=cover");
  expect(html).not.toMatch(/maximum-scale|user-scalable|overflow:hidden/);
  expect(html).toContain("default-src 'none'");
  expect(html).not.toContain("/transactions");
  expect(() => wrapper(bundle, -1)).toThrow();
  const messages: unknown[] = [];
  const native: string[] = [];
  let removed = false;
  let closed = false;
  const frame = { srcdoc: "", contentWindow: {}, setAttribute: (name: string, value: string) => {
    expect([name, value]).toEqual(["sandbox", "allow-scripts allow-forms"]);
    expect(html).toContain("form-action 'none'");
  }, remove: () => { removed = true; } };
  const handlers: Record<string, (event?: unknown) => void> = {};
  const window = {
    addEventListener(name: string, cb: () => void) { handlers[name] = cb; },
    ReactNativeWebView: { postMessage: (value: string) => native.push(value) },
  };
  const document = { createElement: () => frame, body: { appendChild: () => {} } };
  const code = html.split("<body><script>")[1].split("</script>")[0];
  runInNewContext(code, { window, document, crypto });
  handlers.load();
  expect(frame.srcdoc).toBe(bundle);
  expect(window).not.toHaveProperty("childOnly");
  const port = { postMessage: (m: unknown) => messages.push(m), close: () => { closed = true; } };
  const valid = { data: { type: "florin:ready" }, source: frame.contentWindow, origin: "null", ports: [port] };
  handlers.message({ ...valid, source: {} });
  handlers.message({ ...valid, origin: "https://example.invalid" });
  handlers.message({ ...valid, ports: [port, port] });
  expect(messages).toEqual([]);
  handlers.message(valid); handlers.message(valid);
  expect(messages).toEqual([{ type: "start", open: 71 }]);
  expect(native.map(v => JSON.parse(v).data.type)).toEqual(["wrapper", "ready"]);
  for (const value of [true, false]) {
    runInNewContext(deliver({ type: "suspend", value }), { window });
    expect(frame).toMatchObject({ inert: value });
    expect(removed || closed).toBe(false);
    expect(messages).toHaveLength(1);
  }
  runInNewContext(deliver({ type: "back" }), { window });
  expect(messages.at(-1)).toEqual({ type: "back" });
  runInNewContext(deliver({ type: "close" }), { window });
  expect(closed && removed).toBe(true);
});

test("the Money wrapper follows the keyboard viewport without resizing the child for pinch zoom", () => {
  const html = wrapper("<p>test</p>");
  const handlers: Record<string, () => void> = {};
  const viewport = {
    height: 597, scale: 1, offsetTop: 0,
    addEventListener(name: string, handler: () => void) { handlers[name] = handler; },
  };
  const window = {
    visualViewport: viewport,
    addEventListener(name: string, handler: () => void) { handlers[`window:${name}`] = handler; },
    ReactNativeWebView: { postMessage() {} },
  };
  const frame = { style: {}, setAttribute() {} };
  const document = { createElement: () => frame, body: { appendChild() {} } };
  runInNewContext(html.split("<body><script>")[1].split("</script>")[0], { window, document, crypto });
  handlers["window:load"]();
  expect(frame.style).toMatchObject({ height: "597px", top: "0px" });
  viewport.height = 221;
  handlers.resize();
  viewport.offsetTop = 315;
  handlers.scroll();
  expect(frame.style).toMatchObject({ height: "221px", top: "315px" });
  viewport.scale = 2;
  viewport.height = 110;
  viewport.offsetTop = 50;
  handlers.resize();
  handlers.scroll();
  expect(frame.style).toMatchObject({ height: "221px", top: "315px" });
  viewport.scale = 1;
  viewport.height = 587;
  viewport.offsetTop = 0;
  handlers["window:resize"]();
  expect(frame.style).toMatchObject({ height: "587px", top: "0px" });
  expect(frame.style).not.toHaveProperty("width");
});

test("only increasing positive safe request IDs, scoped to one frame", () => {
  const accept = requestSequence();
  for (const id of [-1, 0, 0.1, "1", Number.MAX_SAFE_INTEGER + 1]) expect(accept(id)).toBe(false);
  expect(accept(1)).toBe(true);
  expect(accept(1)).toBe(false);
  expect(accept(3)).toBe(true);
  expect(accept(2)).toBe(false);
  expect(requestSequence()(1)).toBe(true);
});

test("WebView navigation is local only", () => {
  expect(localDocument("about:blank")).toBe(true);
  expect(localDocument("about:srcdoc")).toBe(true);
  for (const url of ["http://127.0.0.1:7420", "file:///", "https://example.invalid/", "tern://pair", "data:text/html,test"]) expect(localDocument(url)).toBe(false);
});

test("bundle only via context-bound POST to Tern, as inert no-store text", async () => {
  const server = "http://127.0.0.1:7420";
  let content = "text/plain; charset=utf-8";
  const api = transport(server, async (url, init) => {
    expect(url).toBe(`${server}/api/money/app`);
    expect(init).toMatchObject({ method: "POST", body: '{"context":"context"}', redirect: "error", credentials: "omit" });
    return new Response("synthetic document", { headers: { "content-type": content, "cache-control": "private, no-store" } });
  }, () => {}, "synthetic");
  const ctl = new AbortController();
  expect(await api.app("context", ctl.signal)).toBe("synthetic document");
  content = "text/html";
  await expect(api.app("context", ctl.signal)).rejects.toThrow();
  ctl.abort();
  await expect(api.app("context", ctl.signal)).rejects.toThrow();
});

test("the start message names a role only for an owner", () => {
  expect(wrapper("<p>x</p>", 7, "owner")).toContain(JSON.stringify({ type: "start", role: "owner", open: 7 }));
  expect(wrapper("<p>x</p>", undefined, "ledger")).toContain(JSON.stringify({ type: "start" }));
  expect(wrapper("<p>x</p>", 7, "ledger", "baa1cf4984ca")).toContain(JSON.stringify({ type: "start", code: "baa1cf4984ca", open: 7 }));
  expect(wrapper("<p>x</p>", undefined, "owner", "baa1cf4984ca")).toContain(JSON.stringify({ type: "start", role: "owner" }));
  expect(wrapper("<p>x</p>", undefined, "ledger", "</script><b>")).toContain(JSON.stringify({ type: "start" }));
});

test("only an owner's frame may leave for an https page or ask for an export", () => {
  const external = { type: "external", url: "https://bank.example/authorize?state=1" };
  expect(ownerMessage(external, "owner")).toEqual({ type: "external", url: new URL(external.url) });
  expect(ownerMessage(external, "ledger")).toBeNull();
  for (const url of ["http://bank.example/", "https://u:p@bank.example/", "https://localhost/", "javascript:alert(1)", 7]) expect(ownerMessage({ type: "external", url }, "owner")).toBeNull();
  expect(ownerMessage({ type: "export", kind: "database" }, "owner")).toEqual({ type: "export", kind: "database" });
  for (const message of [{ type: "export", kind: "mail" }, { type: "export", kind: "database", path: "/" }, { ...external, target: "_self" }]) expect(ownerMessage(message, "owner")).toBeNull();
  expect(ownerMessage({ type: "export", kind: "database" }, "ledger")).toBeNull();
});

function fakeIO(share: () => Promise<unknown> = async () => {}) {
  const log: string[] = [];
  let present = false;
  const io: ExportIO = {
    folder: () => ({ get exists() { return present; }, delete() { present = false; log.push("delete"); }, create() { present = true; log.push("create"); } }),
    file: name => ({ uri: `file:///cache/money-export/${name}`, exists: present, delete() {}, async write(bytes) { log.push(`write ${name} ${bytes.length}`); } }),
    share: async uri => { log.push(`share ${uri}`); return share(); },
    say: text => log.push(`say ${text}`),
    fail: text => log.push(`fail ${text}`),
  };
  return { io, log, present: () => present };
}

test("an export lives in the app's cache only while the share sheet is open, shared or not", async () => {
  for (const outcome of [async () => {}, async () => { throw new Error("dismissed"); }]) {
    const { io, log, present } = fakeIO(outcome);
    await shareExport(async () => new Uint8Array([1, 2, 3]), "database", new AbortController().signal, io);
    expect(log.some(l => /^write money-\d{4}-\d{2}-\d{2}\.db 3$/.test(l))).toBe(true);
    expect(log.findIndex(l => l.startsWith("share"))).toBeLessThan(log.lastIndexOf("delete"));
    expect(present()).toBe(false);
  }
  const failed = fakeIO();
  await shareExport(async () => { throw new Error("403"); }, "transactions", new AbortController().signal, failed.io);
  expect(failed.log.some(l => l.startsWith("fail"))).toBe(true);
  expect(failed.log.some(l => l.startsWith("share") || l.startsWith("write"))).toBe(false);
  const closed = fakeIO();
  const ctl = new AbortController();
  await shareExport(async () => { ctl.abort(); return new Uint8Array(1); }, "transactions", ctl.signal, closed.io);
  expect(closed.log.some(l => l.startsWith("share") || l.startsWith("fail"))).toBe(false);
  const left = fakeIO();
  left.io.folder().create({ intermediates: true, idempotent: true });
  clearExports(left.io);
  expect(left.present()).toBe(false);
});
