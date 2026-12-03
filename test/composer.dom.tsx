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
const drafts = await import("../src/web/lib/drafts");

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
/** What opening a draft from Drafts answers, and the drafts saved. */
let gmailDraft: Record<string, unknown> = {};
const saves: Record<string, unknown>[] = [];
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
  // Settings › Phone lists the paired phones
  if (path === "/api/devices") return json({ devices: [] });
  if (path === "/api/drafts/open") return json({ draft: gmailDraft });
  if (init?.method === "PUT" && path.startsWith("/api/drafts/")) saves.push(JSON.parse(String(init.body)));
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
  saves.length = 0;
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

// a draft as Gmail's web client writes it: a colour, an inline image, a table
const GMAIL_HTML = '<div dir="ltr">Hi Dana,<div><br></div><div><span style="color:rgb(255,0,0)">Budget is final</span></div><div><img src="cid:ii_logo" alt="logo.png" width="120"></div><table><tr><td>Q1</td><td>$40k</td></tr></table></div>';
const fromGmail = (html?: string) => ({ id: crypto.randomUUID(), accountId: "a", mode: "new", to: "dana@x.io", cc: "", bcc: "", subject: "Budget", text: "Hi Dana,\n\nBudget is final\n\nQ1 $40k", html, original: { html, text: "Hi Dana,\n\nBudget is final\n\nQ1 $40k" } });
/** The saves of the draft opened from Gmail: another test's draft may still be saving. */
const mine = () => saves.filter((x) => (x.draft as { id?: string }).id === gmailDraft.id);
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

test("a draft written in Gmail, opened and closed untouched, isn't saved, so Gmail's copy stays as it was", async () => {
  accounts.accounts[0].signature = "Best,\nSam";
  try {
    await render();
    for (const html of [GMAIL_HTML, undefined]) {
      gmailDraft = fromGmail(html);
      await act(async () => drafts.openFromDrafts("a", { messageId: "dm1" }));
      expect(useStore.getState().compose?.id).toBe(gmailDraft.id as string);
      // shown cut down, as the composer writes; a plain one without this account's signature
      expect(document.body.innerHTML).not.toContain("Best,");
      await wait(drafts.SAVE_MS + 100);
      expect(drafts.unsavedEdits()).toBe(false);
      await act(async () => useStore.getState().putAwayCompose());
      await wait(20);
      expect(mine()).toEqual([]);
    }
  } finally {
    delete (accounts.accounts[0] as { signature?: string }).signature;
  }
});

test("a new message, reply or forward on an account with a signature isn't saved to Drafts until something is written", async () => {
  accounts.accounts[0].signature = "Best,\nSam";
  try {
    await render();
    await act(async () => useStore.getState().openCompose({ accountId: "a" }));
    expect(document.body.innerHTML).toContain("Best,");
    // the signature the editor put in as it opened isn't an edit
    expect(drafts.unsavedEdits()).toBe(false);
    await wait(drafts.SAVE_MS + 100);
    expect(saves).toEqual([]);
    await act(async () => useStore.getState().putAwayCompose());
    await wait(20);
    expect(saves).toEqual([]);
  } finally {
    delete (accounts.accounts[0] as { signature?: string }).signature;
  }
});

test("switching From on an untouched new message swaps the signature and doesn't save a signature-only draft", async () => {
  (accounts.accounts[0] as Record<string, unknown>).signature = "Best,\nSam";
  (accounts.accounts[1] as Record<string, unknown>).signature = "Sam at B";
  try {
    await render();
    await act(async () => useStore.getState().openCompose({ accountId: "a" }));
    expect(drafts.unsavedEdits()).toBe(false);
    await key(fromButton() as unknown as Element, "Enter");
    await flush();
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.includes("me2@x.io"))! as unknown as HTMLElement;
    await act(async () => item.click());
    await flush();
    expect(fromButton().textContent).toContain("me2@x.io");
    expect(document.querySelector("[contenteditable]")?.textContent).toContain("Sam at B");
    // nothing written: only the From and its signature changed
    await act(() => new Promise<void>((r) => setTimeout(r, drafts.SAVE_MS + 100)));
    expect(saves).toEqual([]);
    expect(drafts.unsavedEdits()).toBe(false);
  } finally {
    delete (accounts.accounts[0] as Record<string, unknown>).signature;
    delete (accounts.accounts[1] as Record<string, unknown>).signature;
  }
});

test("a Gmail draft keeps Gmail's body when only its subject or recipients change, and the editor's once the body is edited", async () => {
  await render();
  gmailDraft = fromGmail(GMAIL_HTML);
  await act(async () => drafts.openFromDrafts("a", { messageId: "dm1" }));
  const editor = document.querySelector("[contenteditable]") as unknown as HTMLElement;
  expect(editor.innerHTML).not.toContain("<img");
  // the subject changed: what's saved still has Gmail's image, colour and table
  const field = [...document.querySelectorAll("input")].find((i) => i.value === "Budget")! as unknown as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(field, "Budget for Q1");
    field.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
  });
  expect(drafts.unsavedEdits()).toBe(true);
  await wait(drafts.SAVE_MS + 100);
  expect(mine()).toHaveLength(1);
  expect(mine()[0].subject).toBe("Budget for Q1");
  expect(mine()[0].html).toBe(GMAIL_HTML);
  expect(drafts.unsavedEdits()).toBe(false);
  // the body typed in: from then on it's the composer's
  await act(async () => {
    editor.innerHTML = "<div>Budget is final, signed off</div>";
    editor.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
  });
  await act(async () => useStore.getState().putAwayCompose());
  await wait(20);
  expect(mine()).toHaveLength(2);
  expect(mine()[1].html).toBe("<div>Budget is final, signed off</div>");
  expect((mine()[1].draft as { original?: unknown }).original).toBeUndefined();
});

test("Esc keeps an address still being typed in To, with the rest of the draft", async () => {
  await render();
  await act(async () => useStore.getState().openCompose({ id: "esc1", accountId: "a" }));
  const to = document.querySelector("input[role=combobox]") as unknown as HTMLInputElement;
  const set = (x: HTMLInputElement, v: string) => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(x, v);
    x.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
  };
  await act(async () => set(to, "alice@x.io"));
  await act(async () => void to.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as unknown as Event));
  await wait(20);
  const put = saves.filter((x) => (x.draft as { id?: string }).id === "esc1");
  expect(put).toHaveLength(1);
  expect(put[0].to).toBe("alice@x.io");
});
