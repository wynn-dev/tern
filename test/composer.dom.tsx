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
  qc.setQueryData(["thread", "a:team"], { messages: [] });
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

test("Reply all on a minimized reply keeps its in-flight attachment and sends it once", async () => {
  useStore.setState({ selected: "a:team" });
  const actions = useStore.getState();
  const reply = { mode: "reply" as const, accountId: "a", threadId: "team", quote: "m", subject: "Plan", to: "lee@example.test" };
  actions.openCompose(reply);
  await render();
  await attach();
  await act(async () => actions.minimizeCompose(true));
  await act(async () => actions.openCompose({ ...reply, cc: "kim@example.test" }));
  await act(async () => uploads[0].ok("done"));
  await flush();
  expect(uploads).toHaveLength(1);
  expect(posted).toHaveLength(0);
  await act(async () => sendButton().click());
  await flush();
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ cc: "kim@example.test", attachments: [{ upload: "done" }] });
  await act(async () => useStore.setState({ selected: null }));
});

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

for (const esc of [true, false]) {
  test(`Undo during autosave keeps the original text ${esc ? "on Esc" : "through reload"}`, async () => {
    const id = esc ? "undo-esc" : "undo-open";
    const path = `/api/drafts/${id}`;
    const original = globalThis.fetch;
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const writes: string[] = [];
    let persisted: { text: string } | undefined;
    g.fetch = async (url: string, init?: RequestInit) => {
      if (url !== path && url !== path + "?now=1") return original(url, init);
      if (init?.method !== "PUT") return json({ draft: persisted });
      const { text, draft } = JSON.parse(String(init.body));
      writes.push(text);
      if (text === "B") {
        started.resolve();
        await pending.promise;
      }
      persisted = draft;
      return json({ ok: true });
    };
    try {
      useStore.getState().openCompose({ id, accountId: "a" });
      await render();
      const editor = document.querySelector<HTMLElement>("[contenteditable]")!;
      const type = (text: string) => act(async () => {
        editor.innerHTML = text;
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const save = () => drafts.saveNow(useStore.getState().compose!);
      await type("A");
      await act(async () => { await save(); });
      await type("B");
      let saving!: Promise<boolean>;
      await act(async () => {
        saving = save();
        await started.promise;
      });
      await type("A");
      if (esc) await key(editor, "Escape");
      await act(async () => {
        pending.resolve();
        await saving;
      });
      if (esc) {
        expect(useStore.getState().compose).toBeNull();
      } else {
        expect(document.body.innerText).toContain("Saving…");
        await wait(drafts.SAVE_MS + 100);
        expect(document.body.innerText).toContain("Saved");
        expect(drafts.unsavedEdits()).toBe(false);
        await act(async () => useStore.getState().closeCompose());
        await act(async () => drafts.restoreOpenDraft());
        expect(useStore.getState().compose?.text).toBe("A");
      }
      expect(writes).toEqual(["A", "B", "A"]);
      expect(persisted?.text).toBe("A");
    } finally {
      pending.resolve();
      g.fetch = original;
    }
  });
}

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

test("a lookup parks an inline reply, reconnect saves it and resume restores its search and selection", async () => {
  const original = g.fetch;
  try {
    useStore.setState({ selected: "a:proofs", view: "all", query: "proofs" });
    await act(async () => useStore.getState().openCompose({ mode: "reply", id: "north", accountId: "a", threadId: "proofs", to: "priya@example.test", html: "<div>Try Thursday?</div>" }));
    await render();
    const body = document.querySelector<HTMLElement>(".reply-dock .composer-body")!;
    const text = body.firstElementChild!.firstChild!;
    const selection = document.getSelection()!;
    await act(async () => {
      text.textContent = "Try Tuesday?";
      body.dispatchEvent(new Event("input", { bubbles: true }));
      selection.setBaseAndExtent(text, 4, text, 11);
    });
    g.fetch = async () => { throw new Error("offline"); };
    await act(async () => { await drafts.saveNow(useStore.getState().compose!); });
    expect(document.body.innerText).toContain("Not saved");
    await act(async () => useStore.getState().setQuery("tra"));
    await act(async () => useStore.getState().setQuery("travel"));
    await act(async () => useStore.getState().select("a:other"));
    expect(useStore.getState().composeMinimized).toBe(true);
    const show = document.querySelector<HTMLElement>('[title="Show the draft"]')!;
    await act(async () => void show.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }) as unknown as Event));
    expect(posted).toHaveLength(0);
    selection.removeAllRanges();
    g.fetch = original;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(saves).toHaveLength(1);
    expect(saves[0].text).toContain("Try Tuesday?");
    await act(async () => useStore.getState().minimizeCompose(false));
    expect(useStore.getState()).toMatchObject({ selected: "a:proofs", query: "proofs" });
    expect(document.querySelector(".reply-dock .composer-body")).toBe(body);
    expect(selection.toString()).toBe("Tuesday");
    await act(async () => useStore.setState({ selected: "a:other", query: "" }));
    await act(async () => useStore.getState().openCompose({ mode: "reply", accountId: "a", threadId: "other", to: "maya@example.test" }));
    expect(useStore.getState()).toMatchObject({ selected: "a:other", query: "", compose: { threadId: "other" } });
    expect(document.querySelector(".reply-dock:not([inert])")?.textContent).toContain("maya@example.test");
    expect(posted).toHaveLength(0);
  } finally {
    g.fetch = original;
    await act(async () => useStore.setState({ view: "inbox", query: "", selected: null }));
  }
});

test("Find time cancels at the caret or inserts only editable text into this same reply, without sending or booking", async () => {
  const original = g.fetch;
  const calls: string[] = [];
  let refreshing = false;
  let conflict = false;
  let hideSecondary = false;
  let granted = true;
  const refresh = Promise.withResolvers<void>();
  g.fetch = async (url: string, init?: RequestInit) => {
    const path = new URL(url, "http://localhost").pathname;
    calls.push(`${init?.method} ${path}`);
    if (path === "/api/accounts") return json({ accounts: [{ ...accounts.accounts[0], calendar: { granted, status: "idle" } }, { ...accounts.accounts[1], calendar: { granted: hideSecondary, status: "idle" } }] });
    if (path === "/api/calendars") return json({ calendars: [
      { kind: "primary", shown: 1, id: "my", account_id: "a", synced_at: Date.now() },
      ...(hideSecondary ? [{ kind: "primary", shown: 0, id: "other", account_id: "b", synced_at: null }] : []),
    ] });
    if (path === "/api/calendar/events") {
      if (refreshing) await refresh.promise;
      if (conflict) return json({ events: [{ summary: "Private checkup", account_id: "a", calendar_id: "my", busy: 1, start: 10, end: Date.now() + 21 * 86400_000 }] });
      return json({ events: [{ summary: "Private checkup", account_id: "a", calendar_id: "my", busy: 1, start: 10, end: 100 }] });
    }
    return (original as typeof fetch)(url, init);
  };
  try {
    useStore.setState({ selected: "a:t" });
    await act(async () => useStore.getState().openCompose({ mode: "reply", id: "coffee", accountId: "a", threadId: "t", to: "maya@example.test", subject: "Coffee?", html: "<div>How about then?</div><div><br></div><div data-signature>Sam</div>" }));
    await render();
    const editor = document.querySelector<HTMLElement>(".reply-dock [contenteditable]")!;
    const text = editor.firstElementChild!.firstChild!;
    const selection = document.getSelection()!;
    const range = document.createRange();
    range.setStart(text, 10);
    range.setEnd(text, 14);
    await act(async () => {
      selection.removeAllRanges();
      selection.addRange(range);
    });
    const open = async () => {
      await act(async () => void editor.dispatchEvent(new win.KeyboardEvent("keydown", { key: ";", ctrlKey: true, bubbles: true, cancelable: true }) as unknown as Event));
      await wait(35);
      expect(document.querySelector(".time-sheet")?.textContent).not.toContain("Private checkup");
      return document.querySelector<HTMLElement>('[role="grid"]')!;
    };
    const picker = await open();
    const undo = new win.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
    picker.dispatchEvent(undo as unknown as Event);
    expect(undo.defaultPrevented).toBe(true);
    const scope = document.getElementById(picker.getAttribute("aria-describedby")!);
    expect(scope?.textContent).toContain("Visible calendars you own only");
    expect(scope?.textContent).toContain("Not checked: me2@x.io (mail only)");
    expect(scope?.closest(".sr-only")).toBeNull();
    expect(scope?.querySelector("p")?.textContent).toContain("me2@x.io");
    await key(picker, "Escape");
    await wait(35);
    expect(document.activeElement).toBe(editor);
    expect(selection.toString()).toBe("then");
    refreshing = true;
    const grid = await open();
    // The same week's cached cells are visible, but none can be offered during revalidation.
    expect(grid.querySelectorAll('[role="gridcell"]')).toHaveLength(126);
    expect(grid.querySelector('[aria-disabled="false"]')).toBeNull();
    await key(grid, "Enter");
    expect(editor.firstElementChild?.textContent).toBe("How about then?");
    refresh.resolve();
    await wait(35);
    const slot = grid.querySelector<HTMLElement>('[role="gridcell"][aria-disabled="false"]')!;
    await act(async () => slot.click());
    // A conflicting appointment arrived after the picker opened but before confirmation.
    conflict = true;
    await key(grid, "Enter");
    await wait(35);
    expect(editor.firstElementChild?.textContent).toBe("How about then?");
    expect(document.querySelector(".time-sheet [role=status]")?.textContent).toContain("Busy");
    expect(document.querySelector(".time-sheet")?.textContent).not.toContain("Private checkup");
    conflict = false;
    await key(grid, "PageDown");
    await wait(35);
    const preview = document.querySelector(".time-sheet [role=status]")!.textContent!;
    expect(preview).toContain("UTC");
    expect(document.querySelector(".offer-preview")?.textContent).toContain(preview);
    expect(editor.textContent).not.toContain(preview);
    // The slot still has no conflict, but the calendar scope changed during confirmation.
    hideSecondary = true;
    await key(grid, "Enter");
    await wait(35);
    expect(editor.firstElementChild?.textContent).toBe("How about then?");
    expect(document.getElementById(grid.getAttribute("aria-describedby")!)?.querySelector("p")?.textContent).toContain("Not checked: me2@x.io (hidden)");
    await key(grid, "Enter");
    await wait(35);
    expect(document.activeElement).toBe(editor);
    expect(editor.firstElementChild?.textContent).toBe(`How about ${preview}?`);
    expect(editor.querySelector("[data-signature]")?.textContent).toBe("Sam");
    expect(useStore.getState().compose?.id).toBe("coffee");
    expect(posted).toHaveLength(0);
    granted = false;
    const findTime = document.querySelector<HTMLButtonElement>('.compose-actions [aria-haspopup="dialog"]')!;
    await act(async () => void findTime.dispatchEvent(new win.PointerEvent("pointermove", { pointerType: "mouse", bubbles: true }) as unknown as Event));
    await wait(400);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Find time");
    await open();
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBeUndefined();
    const sheet = document.querySelector(".time-sheet")!;
    expect(sheet.textContent).toContain("No calendar access for me@x.io");
    expect(sheet.querySelector('[role="grid"], h3')).toBeNull();
    expect(sheet.textContent).not.toContain("Insert time");
    const calendar = [...sheet.querySelectorAll("button")].find((b) => b.textContent === "Open Calendar to allow access")!;
    await act(async () => calendar.click());
    expect(useStore.getState()).toMatchObject({ view: "calendar", composeMinimized: true, compose: { id: "coffee" } });
    await act(async () => useStore.getState().minimizeCompose(false));
    expect(useStore.getState()).toMatchObject({ view: "inbox", selected: "a:t" });
    expect(editor.firstElementChild?.textContent).toBe(`How about ${preview}?`);
    expect(calls.some((c) => c.includes("/connect"))).toBe(false);
    expect(calls.filter((c) => c.includes("/api/calendar/events"))).toEqual(Array(6).fill("GET /api/calendar/events"));
  } finally {
    g.fetch = original;
    await act(async () => useStore.setState({ view: "inbox", selected: null }));
  }
});


test("inline Reply all opens compact and editing Cc keeps To, Bcc, body and subject intact", async () => {
  useStore.setState({ selected: "a:group" });
  await act(async () => useStore.getState().openCompose({
    mode: "reply", id: "group-reply", accountId: "a", threadId: "group", subject: "Re: Agenda",
    to: "priya@x.io", cc: "tomas@x.io, dana@x.io", bcc: "private@x.io", html: "<div>See you there.</div>",
  }));
  await render();
  const dock = document.querySelector<HTMLElement>(".reply-dock")!;
  const toggle = dock.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  const editor = dock.querySelector("[contenteditable]");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.textContent).toContain("Reply all to");
  expect(toggle.textContent).toContain("Bcc 1");
  expect(toggle.textContent).not.toContain("private@x.io");
  expect(toggle.title).not.toContain("private@x.io");
  expect(dock.querySelector("label input")).toBeNull();
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  await act(async () => dock.querySelector<HTMLButtonElement>('[aria-label="Remove tomas@x.io"]')!.click());
  await act(async () => toggle.click());
  expect(toggle.textContent).not.toContain("tomas@x.io");
  expect(toggle.textContent).toContain("dana@x.io");
  await act(async () => dock.querySelector<HTMLButtonElement>('[aria-label="Maximize"]')!.click());
  expect(dock.querySelector<HTMLInputElement>("label input")?.value).toBe("Re: Agenda");
  await act(async () => dock.querySelector<HTMLButtonElement>('[aria-label="Restore size"]')!.click());
  expect(dock.querySelector("[contenteditable]")).toBe(editor);
  expect(editor?.textContent).toBe("See you there.");
  await act(async () => useStore.getState().putAwayCompose());
  await wait(20);
  expect(saves.find((x) => (x.draft as { id: string }).id === "group-reply")).toMatchObject({
    to: "priya@x.io", cc: "dana@x.io", bcc: "private@x.io", subject: "Re: Agenda", text: "See you there.",
  });
  expect(posted).toHaveLength(0);
  await act(async () => useStore.setState({ selected: null }));
});
