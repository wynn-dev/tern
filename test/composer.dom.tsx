// Run by composer-dom.test.ts in a process of its own (see a11y.dom.tsx): the composer's Send, Esc and files in a page.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalWindow } from "happy-dom";

const win = new GlobalWindow({ url: "http://localhost/" });
const g = globalThis as Record<string, unknown>;
for (const k of Object.getOwnPropertyNames(win)) {
  if (k in globalThis && !/^(Event|EventTarget|\w+Event)$/.test(k)) continue;
  try {
    g[k] = (win as unknown as Record<string, unknown>)[k];
  } catch {}
}
Object.assign(g, { window: win, document: win.document, navigator: win.navigator, location: win.location, history: win.history, IS_REACT_ACT_ENVIRONMENT: true });
for (let p = win.HTMLElement.prototype; p; p = Object.getPrototypeOf(p)) delete (p as { animate?: unknown }).animate;
g.EventSource = class {
  close() {}
};
g.confirm = () => true;
afterAll(() => void win.happyDOM.close());

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Composer } = await import("../src/web/components/composer");
const { SettingsDialog } = await import("../src/web/components/settings");
const { TooltipProvider } = await import("../src/web/components/ui/tooltip");
const { useStore } = await import("../src/web/lib/store");
const { undoLastSend } = await import("../src/web/lib/outbox");

/** Uploads, each answered by the test: `ok` or `fail`. */
const uploads: { fail: (status: number) => void; ok: (id: string) => void }[] = [];
g.XMLHttpRequest = class {
  status = 0;
  responseText = "";
  upload: { onprogress?: unknown } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  open() {}
  setRequestHeader() {}
  abort() {
    this.onabort?.();
  }
  send() {
    uploads.push({
      fail: (s) => {
        this.status = s;
        this.responseText = JSON.stringify({ error: "Too big" });
        this.onload?.();
      },
      ok: (id) => {
        this.status = 200;
        this.responseText = JSON.stringify({ id, filename: "a.txt", mimeType: "text/plain", size: 3 });
        this.onload?.();
      },
    });
  }
};

const posted: Record<string, unknown>[] = [];
/** The next send is refused, as the server refuses one it can't send (files over 25 MB, say). */
let refuse = false;
const patched: { path: string; body: unknown }[] = [];
const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
g.fetch = async (url: string, init?: RequestInit) => {
  const path = new URL(url, "http://localhost").pathname;
  if (path === "/api/send") {
    posted.push(JSON.parse(String(init!.body)));
    if (refuse) {
      refuse = false;
      return new Response(JSON.stringify({ error: "Attachments come to 30 MB; Gmail takes up to 25 MB" }), { status: 400, headers: { "content-type": "application/json" } });
    }
    return json({ id: "s1", sendAt: Date.now() + 5000 });
  }
  if (path === "/api/contacts") return json({ contacts: [] });
  if (init?.method === "PATCH") patched.push({ path, body: JSON.parse(String(init.body)) });
  return json({});
};

const accounts = {
  accounts: [
    { id: "a", email: "me@x.io", name: "", color: "red", status: "idle", error: null, connected: true },
    { id: "b", email: "me2@x.io", name: "", color: "blue", status: "idle", error: null, connected: true },
  ],
  counts: { accounts: {}, categories: {} },
  labels: [],
};

let unmount: (() => Promise<void>) | undefined;
async function render(what: "composer" | "settings" = "composer") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["accounts"], accounts);
  qc.setQueryData(["contacts"], []);
  qc.setQueryData(["session"], { authed: true, passwordRequired: false, demo: false });
  qc.setQueryData(["ai-status"], { enabled: false, claudePath: null, busy: false, lastError: null, lastErrorCode: null, classified: 0 });
  qc.setQueryData(["settings"], { google: { configured: true, clientId: "x" }, redirectUri: "http://localhost/oauth/callback", ai: { enabled: false, classifyModel: "", writeModel: "" } });
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  await act(async () => root.render(<QueryClientProvider client={qc}><TooltipProvider>{what === "composer" ? <Composer /> : <SettingsDialog />}</TooltipProvider></QueryClientProvider>));
  unmount = async () => {
    await act(async () => root.unmount());
    el.remove();
  };
}
beforeEach(() => {
  uploads.length = 0;
  posted.length = 0;
  refuse = false;
  useStore.setState({ compose: null, account: null });
});
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  useStore.getState().closeCompose();
});

/** The open panel's Send: the last one, past any panel still animating away. */
const sendButton = () => [...document.querySelectorAll("button")].findLast((b) => /Send|Attaching/.test(b.textContent ?? ""))! as unknown as HTMLButtonElement;
const fromButton = () => [...document.querySelectorAll("button")].findLast((b) => /me2?@x\.io/.test(b.textContent ?? ""))!;
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 10)));
const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }) as unknown as Event));

async function attach() {
  const input = document.querySelector('input[type="file"]') as unknown as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [new win.File(["abc"], "a.txt", { type: "text/plain" })], configurable: true });
  await act(async () => void input.dispatchEvent(new win.Event("change", { bubbles: true }) as unknown as Event));
}

test("a file that fails to upload while Send waits on it leaves Send usable once the file is removed", async () => {
  await act(async () => useStore.getState().openCompose({ to: "bo@x.io", subject: "Hi" }));
  await render();
  await attach();
  expect(uploads).toHaveLength(1);
  await act(async () => sendButton().click());
  expect(sendButton().textContent).toContain("Attaching");
  await act(async () => uploads[0].fail(413));
  await flush();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("didn't attach");
  const remove = document.querySelector('button[aria-label="Remove a.txt"]') as unknown as HTMLButtonElement;
  await act(async () => remove.click());
  await flush();
  expect(document.querySelector('button[aria-label="Remove a.txt"]')).toBeNull();
  expect(sendButton().textContent).not.toContain("Attaching");
  expect(sendButton().disabled).toBe(false);
  await act(async () => sendButton().click());
  expect(posted).toHaveLength(1);
});

test("a send waiting on a file that turns out to need a fix (no one to send to) doesn't hold Send", async () => {
  await act(async () => useStore.getState().openCompose({ to: "", subject: "Hi" }));
  await render();
  await attach();
  await act(async () => sendButton().click());
  expect(sendButton().textContent).not.toContain("Attaching");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Add someone");
});

test("Esc closes the From menu, not the draft", async () => {
  await act(async () => useStore.getState().openCompose({ to: "bo@x.io", subject: "Hi" }));
  await render();
  const trigger = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("me@x.io"))! as unknown as HTMLButtonElement;
  await key(trigger, "Enter");
  await flush();
  const menu = document.querySelector('[role="menu"]');
  expect(menu).not.toBeNull();
  const item = (document.activeElement as unknown as Element)?.closest('[role="menu"]') ? document.activeElement! : menu!;
  await key(item as unknown as Element, "Escape");
  await flush();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(useStore.getState().compose).not.toBeNull();
  // and Esc in the draft itself still closes it
  await key(document.querySelector('input:not([type="file"])') as unknown as Element, "Escape");
  expect(useStore.getState().compose).toBeNull();
});

test("a double-click on Send sends the message once", async () => {
  await act(async () => useStore.getState().openCompose({ to: "bo@x.io", subject: "Hi" }));
  await render();
  const button = sendButton();
  await act(async () => button.click());
  expect(button.isConnected).toBe(true);
  expect(useStore.getState().compose).toBeNull();
  // the second click of a double-click, as the panel animates away
  await act(async () => button.click());
  await flush();
  expect(posted).toHaveLength(1);
});

test("a signature typed in Settings is saved when Settings closes with Esc, which never blurs the field", async () => {
  patched.length = 0;
  useStore.setState({ settingsOpen: true });
  await render("settings");
  const add = [...document.querySelectorAll("button")].find((b) => b.textContent === "Add signature")! as unknown as HTMLButtonElement;
  await act(async () => add.click());
  const box = document.querySelector('textarea[aria-label="Signature for me@x.io"]') as unknown as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Best,\nSam");
    box.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
  });
  // closed at once, as Esc does: the field goes with no blur
  await act(async () => useStore.setState({ settingsOpen: false }));
  await flush();
  expect(patched).toEqual([{ path: "/api/accounts/a", body: { signature: "Best,\nSam" } }]);
});

test("a send the server refuses comes back saying why, and Send works again", async () => {
  refuse = true;
  await act(async () => useStore.getState().openCompose({ to: "bo@x.io", subject: "Hi" }));
  await render();
  await act(async () => sendButton().click());
  await flush();
  // back well inside the panel's exit animation, as a refusal is
  expect(useStore.getState().compose).not.toBeNull();
  expect(document.querySelector('[role="alert"]')?.textContent ?? "").toContain("Not sent: Attachments come to 30 MB");
  await act(async () => sendButton().click());
  await flush();
  expect(posted).toHaveLength(2);
});

test("Undo brings a new message back on the account it was sent from, whatever the sidebar shows by then", async () => {
  useStore.setState({ account: "b" });
  await act(async () => useStore.getState().openCompose({ to: "bo@x.io", subject: "Hi" }));
  await render();
  expect(fromButton().textContent).toContain("me2@x.io");
  await act(async () => sendButton().click());
  await flush();
  expect(posted[0].accountId).toBe("b");
  await act(async () => useStore.setState({ account: null }));
  await act(async () => void undoLastSend());
  await flush();
  expect(useStore.getState().compose?.accountId).toBe("b");
  expect(fromButton().textContent).toContain("me2@x.io");
  // and Send works on it again
  await act(async () => sendButton().click());
  await flush();
  expect(posted).toHaveLength(2);
  expect(posted[1].accountId).toBe("b");
});

test("a new message opened on account b still goes from b after the sidebar moves to All accounts", async () => {
  (accounts.accounts[1] as Record<string, unknown>).signature = "Sam at B";
  try {
    useStore.setState({ account: "b" });
    await act(async () => useStore.getState().openCompose({ to: "bo@x.io", subject: "Hi" }));
    await render();
    expect(fromButton().textContent).toContain("me2@x.io");
    expect(document.querySelector("[contenteditable]")?.textContent).toContain("Sam at B");
    // look at All accounts for a moment, as you would to find an address
    await act(async () => useStore.setState({ account: null }));
    await flush();
    expect(fromButton().textContent).toContain("me2@x.io");
    await act(async () => sendButton().click());
    await flush();
    expect(posted[0].accountId).toBe("b");
  } finally {
    delete (accounts.accounts[1] as Record<string, unknown>).signature;
  }
});

test("removing the file a send is waiting on stops the send, rather than sending without it", async () => {
  await act(async () => useStore.getState().openCompose({ to: "bo@x.io", subject: "Hi" }));
  await render();
  await attach();
  await act(async () => sendButton().click());
  expect(sendButton().textContent).toContain("Attaching");
  const remove = document.querySelector('button[aria-label="Remove a.txt"]') as unknown as HTMLButtonElement;
  await act(async () => remove.click());
  await flush();
  expect(posted).toHaveLength(0);
  expect(useStore.getState().compose).not.toBeNull();
  expect(sendButton().textContent).not.toContain("Attaching");
  await act(async () => sendButton().click());
  await flush();
  expect(posted).toHaveLength(1);
});
