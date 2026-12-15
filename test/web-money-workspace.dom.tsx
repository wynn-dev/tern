import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalWindow } from "happy-dom";

const win = new GlobalWindow({ url: "http://127.0.0.1:17429/" });
const g = globalThis as Record<string, unknown>;
for (const k of Object.getOwnPropertyNames(win)) {
  if (k in globalThis && !/^(Event|EventTarget|\w+Event)$/.test(k)) continue;
  try { g[k] = (win as unknown as Record<string, unknown>)[k]; } catch {}
}
Object.assign(g, { window: win, document: win.document, navigator: win.navigator, location: win.location, history: win.history, IS_REACT_ACT_ENVIRONMENT: true });
const { act, useEffect, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, onlineManager } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("../src/web/components/ui/tooltip");
const { Workspace, WorkspaceButton } = await import("../src/web/money/workspace");
const { NarrowBar, NarrowDrawer, Sidebar } = await import("../src/web/components/sidebar");
const { MoneySection, SettingsDialog } = await import("../src/web/components/settings");
const { PhoneSection } = await import("../src/web/components/phone");
const { clearMoney } = await import("../src/web/money/lifecycle");
const { useStore } = await import("../src/web/lib/store");
const linked = { state: "linked", context: "synthetic-a" };
const hit = { kind: "transaction", id: 401, title: "Synthetic lunch", date: "2026-12-10", amount: -3450, currency: "EUR" };
let root: ReturnType<typeof createRoot>;
// Tern's sidebar asks for accounts and counts; nothing here waits on them
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
let access: object;
let opened: (number | undefined)[];
let mounted: boolean;
let revoke: () => void;
let report: (metadata: { editorId?: number | null; dirty?: boolean }) => void;
// as Money reports with somewhere of its own to go back to
let navigate: (back: () => void, metadata: { editorId?: number | null; dirty?: boolean }) => void;
let place: (where: import("../src/web/money/frame").Place | null) => void;
function Probe({ open, deny, paused, navigation, place: placed }: import("../src/web/money/frame").FrameProps) {
  useEffect(() => {
    place = where => placed?.(where);
    opened.push(open);
    mounted = true;
    revoke = () => deny({ state: "revoked" });
    report = metadata => navigation(null, metadata);
    navigate = (back, metadata) => navigation(back, metadata);
    return () => { mounted = false; navigation(null); };
  }, []);
  return <input data-editor="" inert={paused} />;
}
const render = (enabled = true) => act(async () => {
  root.render(<QueryClientProvider client={queries}><TooltipProvider><Workspace enabled={enabled} surface={Probe}>
    <WorkspaceButton action="find" /><WorkspaceButton action="money" /><textarea defaultValue="keep my draft" />
    <div contentEditable suppressContentEditableWarning tabIndex={0} className="composer-body">How about then?</div>
    <MoneySection /><SettingsDialog />
  </Workspace></TooltipProvider></QueryClientProvider>);
});
async function setup(state: object = linked) {
  access = state;
  opened = [];
  mounted = false;
  g.fetch = async (path: string) => Response.json(path === "/api/money/status" ? access : { mail: [], calendar: [], money: { ...linked, items: [hit] } });
  const el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  await render();
}
const click = (name: string, exact = false) => act(async () => {
  const button = [...document.querySelectorAll("button")].find((b) => exact ? b.textContent.trim() === name : b.textContent.trim().startsWith(name));
  expect(button).toBeDefined();
  button!.click();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "hidden");
  history.replaceState(null, "", "/");
  useStore.setState({ account: null, settingsOpen: false });
  queries.clear();
});
afterAll(() => void win.happyDOM.close());

test("an initial transport miss recovers without a retry button, but a lost grant closes Money immediately", async () => {
  const missing = { state: "unavailable", reason: "transport" };
  await setup(missing);
  await click("Money");
  expect(mounted).toBe(false);
  access = linked;
  await act(async () => { await Bun.sleep(550); });
  expect(mounted).toBe(true);
  access = missing;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(mounted).toBe(false);
});

test("Phone settings offer one named permission and disclose the scope before starting a personal pairing", async () => {
  const phone = { id: "this-phone", name: "Personal iPhone", createdAt: Date.now(), lastSeen: Date.now() };
  const calls: [string, unknown][] = [];
  g.fetch = async (path: string, init: RequestInit) => {
    calls.push([path, init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json(path.endsWith("/pair") ? { urls: [], expiresAt: Date.now() + 600000 } : { ok: true });
  };
  const el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  const show = async (canAllowMoney: boolean, personal = false) => {
    queries.setQueryData(["devices"], { canAllowMoney, personal, devices: [{ ...phone, money: canAllowMoney ? personal : undefined }] });
    await act(async () => root.render(<QueryClientProvider client={queries}><TooltipProvider><PhoneSection /></TooltipProvider></QueryClientProvider>));
  };
  await show(false);
  expect(document.body.innerText).not.toContain("Allow Money");
  expect(document.body.innerText).toContain("Mail and Calendar");
  await show(true);
  expect(document.body.innerText).toContain("viewing and editing your ledger");
  expect(document.querySelector('[aria-label="Allow Money on Personal iPhone"]')).not.toBeNull();
  await click("Allow Money");
  await click("Pair a phone");
  expect(calls).toEqual([["/api/devices/this-phone/money", undefined], ["/api/devices/pair", { money: true }]]);
  await click("Done");
  await show(false, true);
  expect(document.body.innerText).toContain("Money isn’t available in this session");
  expect(document.body.innerText).not.toContain("Allow full Money access");
  await show(true, true);
  expect(document.body.innerText).toContain("including settings, bank connections, exports and assistant tokens");
  expect(document.body.innerText).toContain("Money ledger only");
  expect(document.body.innerText).toContain("Paired ");
  await click("Allow full Money access");
  await click("Pair a phone");
  await click("Done");
  await click("Mail and Calendar only");
  expect(calls.slice(2)).toEqual([["/api/devices/this-phone/money", { includeSettings: true }],
    ["/api/devices/pair", { money: true, includeSettings: true }], ["/api/devices/pair", { money: false }]]);
});

test("a revoked personal sign-in stays closed without another approval or retry prompt", async () => {
  await setup({ state: "revoked", personal: true });
  await click("Money");
  expect(mounted).toBe(false);
  expect(document.body.innerText).toContain("Money is off for this session");
  expect(document.body.innerText).not.toMatch(/tern money|Check again|Try again/i);
});

test("no surface without an explicit valid grant; retry after approval, revoke, preserve draft", async () => {
  await setup({ state: "unlinked" });
  const draft = document.querySelector("textarea");
  await click("Money");
  expect(document.body.innerText).toContain("Money isn’t linked");
  expect(opened).toEqual([]);
  access = linked;
  await click("Check again");
  expect(opened).toEqual([undefined]);
  await act(async () => revoke());
  expect(mounted).toBe(false);
  expect(document.body.innerText).toContain("Money access ended");
  await click("Inbox");
  expect(document.querySelector("textarea")).toBe(draft);
  expect(draft?.value).toBe("keep my draft");
});

test("a Find detour through Money restores the draft selection, not just focus", async () => {
  await setup();
  const editor = document.querySelector<HTMLElement>(".composer-body")!;
  const selection = document.getSelection()!;
  editor.focus();
  selection.setBaseAndExtent(editor.firstChild!, 10, editor.firstChild!, 14);
  await search();
  selection.removeAllRanges();
  await act(async () => document.querySelector<HTMLElement>("[cmdk-item]")!.click());
  expect(opened).toEqual([hit.id]);
  await click("Inbox");
  expect(document.activeElement).toBe(editor);
  expect(selection.toString()).toBe("then");
});

test("loss of Tern session, account change and page exit discard the provider", async () => {
  await setup();
  await click("Money");
  expect(mounted).toBe(true);
  await render(false);
  expect(mounted).toBe(false);
  expect(document.querySelector("button")).toBeNull();
  await render();
  await click("Money");
  await act(async () => { useStore.setState({ account: "work" }); });
  expect(mounted).toBe(false);
  await click("Money");
  await act(async () => { window.dispatchEvent(new Event("pagehide")); });
  expect(mounted).toBe(false);
  expect(opened).toHaveLength(3);
});

async function search() {
  await click("Find");
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "lunch");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 220)); });
}

async function selectHit(next: object) {
  await setup();
  await search();
  const row = document.querySelector<HTMLElement>("[role=option]")!;
  expect(row.textContent).toContain(hit.title);
  access = next;
  await act(async () => row.click());
  expect(document.querySelector("[cmdk-input]")).toBeNull();
  expect(document.body.innerText).not.toContain(hit.title);
  expect(useStore.getState().query).toBe("");
  expect(location.pathname + location.search).toBe("/money");
  expect(history.state).toEqual({ ternMoney: true });
}

test("selecting a Money hit rechecks the context and sends only the numeric target to the frame adapter", async () => {
  await selectHit(linked);
  expect(opened).toEqual([401]);
});

test("a different owner before open never receives the old transaction", async () => {
  await selectHit({ state: "linked", context: "synthetic-b" });
  expect(opened).toEqual([]);
  expect(document.body.innerText).toContain("Money access ended");
});

const reselect = async () => {
  await search();
  await act(async () => document.querySelector<HTMLElement>('[data-value="money-0"]')!.click());
};

test("reselecting the active editor keeps unsaved changes and revalidates the grant", async () => {
  await selectHit(linked);
  const editor = document.querySelector<HTMLInputElement>("[data-editor]")!;
  editor.value = "unfinished memo";
  await act(async () => report({ editorId: hit.id, dirty: true }));
  await reselect();
  expect(opened).toEqual([hit.id]);
  expect(editor.isConnected).toBe(true);
  expect(editor.value).toBe("unfinished memo");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  access = { ...linked, context: "synthetic-b" };
  await reselect();
  expect(mounted).toBe(false);
  expect(document.body.innerText).toContain("Money access ended");
});

test("different, new and legacy editors need explicit discard; a closed sheet reopens normally", async () => {
  await selectHit(linked);
  for (const metadata of [{ editorId: 99, dirty: true }, { editorId: null, dirty: true }, {}]) {
    await act(async () => report(metadata));
    await reselect();
    await click("Keep editing");
    expect(opened).toEqual([hit.id]);
  }
  await reselect();
  await click("Discard changes");
  expect(opened).toEqual([hit.id, hit.id]);
  await act(async () => report({ editorId: null, dirty: false }));
  await reselect();
  expect(opened).toHaveLength(3);
});

test("Resume draft, Back and browser history guard edits, but revocation never waits for confirmation", async () => {
  await selectHit(linked);
  await act(async () => {
    useStore.getState().openCompose({ subject: "Parked" });
    useStore.getState().minimizeCompose(true);
    report({ editorId: hit.id, dirty: true });
  });
  await click("Resume draft");
  expect(useStore.getState().composeMinimized).toBe(true);
  await click("Keep editing");
  await click("Inbox");
  await click("Keep editing");
  await act(async () => {
    history.replaceState(null, "", "/");
    window.dispatchEvent(new Event("popstate"));
  });
  expect(location.pathname).toBe("/money");
  await click("Keep editing");
  await click("Resume draft");
  expect(mounted).toBe(true);
  await act(async () => revoke());
  expect(mounted).toBe(false);
  expect(document.body.innerText).not.toContain("Discard changes");
  await click("Resume draft");
  expect(useStore.getState().composeMinimized).toBe(false);
  await act(async () => useStore.getState().closeCompose());
});


function delayRequest(path: string) {
  const base = fetch;
  const signals: AbortSignal[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  g.fetch = async (url: string, opts: RequestInit) => {
    if (url === path) {
      signals.push(opts.signal!);
      await gate;
    }
    return base(url, opts);
  };
  return { signals, release };
}

test("Calendar Find keeps focus and early typing when the initial status is unavailable", async () => {
  await setup({ state: "unavailable" });
  await act(async () => useStore.getState().setView("calendar"));
  const { signals, release } = delayRequest("/api/money/status");
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, bubbles: true }));
  });
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  expect(signals).toHaveLength(1);
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "planning");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => release());
  expect(document.body.innerText).toContain("Money is unavailable");
  expect(document.querySelector<HTMLInputElement>("[cmdk-input]")?.value).toBe("planning");
  expect(document.activeElement === input).toBe(true);
  await act(async () => useStore.getState().setView("inbox"));
});

test("sign-out cancels a pending status check and ignores its late success", async () => {
  await setup();
  const { signals, release } = delayRequest("/api/money/status");
  await click("Money");
  expect(signals).toHaveLength(1);
  await render(false);
  expect(signals[0].aborted).toBe(true);
  await act(async () => release());
  expect(opened).toEqual([]);
  expect(location.pathname).toBe("/");
});

test("unlink retires both in-flight searches; a late response cannot restore any rows", async () => {
  await setup();
  const { signals, release } = delayRequest("/api/search");
  await search();
  expect(signals).toHaveLength(2);
  await act(async () => clearMoney());
  expect(signals.every((s) => s.aborted)).toBe(true);
  expect(document.querySelector("[cmdk-input]")).toBeNull();
  await click("Find");
  await act(async () => release());
  expect(document.querySelector<HTMLInputElement>("[cmdk-input]")?.value).toBe("");
  expect(document.querySelector("[role=option]")).toBeNull();
});

test("revocation while searching inside Money removes the surface and cancels both providers", async () => {
  await setup();
  await click("Money");
  const { signals, release } = delayRequest("/api/search");
  await search();
  expect(signals).toHaveLength(2);
  await act(async () => revoke());
  expect(mounted).toBe(false);
  expect(signals.every((s) => s.aborted)).toBe(true);
  await act(async () => release());
  expect(document.querySelector<HTMLInputElement>("[cmdk-input]")?.value).toBe("");
  expect(document.querySelector("[role=option]")).toBeNull();
});


test("the Unlink action clears before confirmation and stays closed when revocation fails", async () => {
  await setup();
  await click("Money");
  const base = fetch;
  g.fetch = (url: string, options: RequestInit) => url === "/api/money/unlink" ? Response.json({ state: "unavailable" }, { status: 503 }) : base(url, options);
  const { signals, release } = delayRequest("/api/money/unlink");
  await click("Unlink this browser…");
  expect(signals).toHaveLength(0);
  await click("Unlink this browser", true);
  expect(signals).toHaveLength(1);
  expect(signals[0].aborted).toBe(false);
  expect(mounted).toBe(false);
  expect(location.pathname).toBe("/");
  await act(async () => release());
  await click("Money");
  expect(document.body.innerText).toContain("Unlinking hasn’t been confirmed");
  expect(mounted).toBe(false);
});


test("Escape from Find inside Money closes only Find, not the underlying Money view", async () => {
  await setup();
  await click("Money");
  await click("Find");
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  await act(async () => { input.dispatchEvent(escape); });
  expect(document.querySelector("[cmdk-input]")).toBeNull();
  expect(mounted).toBe(true);
  expect(location.pathname).toBe("/money");
});


test("Money offers a private return to the same minimized draft", async () => {
  await setup({ state: "unlinked" });
  await act(async () => {
    useStore.getState().openCompose({ subject: "Private draft subject" });
    useStore.getState().minimizeCompose(true);
  });
  const draft = useStore.getState().compose;
  await click("Money");
  expect(document.querySelector('section[aria-label="Money"]')?.textContent).not.toContain(draft!.subject);
  await click("Resume draft");
  expect(useStore.getState().compose).toBe(draft);
  expect(useStore.getState().composeMinimized).toBe(false);
  expect(document.querySelector('section[aria-label="Money"]')).toBeNull();
  await act(async () => useStore.getState().closeCompose());
});


test("returning focus rechecks an open Find without a Money frame", async () => {
  await setup();
  await search();
  expect(document.body.innerText).toContain(hit.title);
  access = { state: "linked", context: "synthetic-b" };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(document.body.innerText).not.toContain(hit.title);
  expect(document.querySelector<HTMLInputElement>("[cmdk-input]")?.value).toBe("");
  expect(document.body.innerText).toContain("Money access ended");
});

const visibility = (hidden: boolean) => act(async () => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
});

test("rapid tab changes suspend Money and discard Find until the same grant is verified", async () => {
  await setup();
  await click("Money");
  const editor = document.querySelector<HTMLInputElement>("[data-editor]")!;
  editor.value = "unfinished memo";
  await search();
  expect(document.body.innerText).toContain(hit.title);
  await visibility(true);
  expect(document.body.innerText).not.toContain(hit.title);
  expect(document.querySelector("[cmdk-input]")).toBeNull();
  expect(editor.hasAttribute("inert")).toBe(true);
  const first = delayRequest("/api/money/status");
  await visibility(false);
  await visibility(true);
  expect(first.signals[0].aborted).toBe(true);
  const current = delayRequest("/api/money/status");
  await visibility(false);
  await act(async () => first.release());
  expect(editor.hasAttribute("inert")).toBe(true);
  await act(async () => current.release());
  expect(editor.hasAttribute("inert")).toBe(false);
  expect(document.querySelector<HTMLInputElement>("[data-editor]")?.value).toBe("unfinished memo");
  expect(opened).toHaveLength(1);
  await visibility(true);
  access = { state: "linked", context: "synthetic-b" };
  await visibility(false);
  expect(mounted).toBe(false);
  expect(document.body.innerText).toContain("Money access ended");
});

test("offline drops the embedded surface immediately and offers Retry without reapproval", async () => {
  await setup();
  await click("Money");
  expect(mounted).toBe(true);
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  expect(mounted).toBe(false);
  expect(document.body.innerText).toContain("Money is unavailable");
  await click("Try again");
  expect(mounted).toBe(true);
});

test("approval names only Tern's own commands, and an owner upgrade ends the ledger grant first", async () => {
  await setup({ state: "unlinked", code: "ab1234567890" });
  await click("Money");
  expect(document.body.innerText).toContain("tern money approve ab1234567890");
  expect(document.body.innerText).toContain("tern money owner ab1234567890");
  expect(document.body.innerText).not.toMatch(/florin/i);
  access = linked;
  await click("Check again");
  expect(mounted).toBe(true);
  access = { ...linked, role: "owner" };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await visibility(true);
  await visibility(false);
  expect(mounted).toBe(false);
  expect(document.body.innerText).toContain("Money access ended");
});

test("a Money that couldn't start points to tern money status and keeps Mail working", async () => {
  await setup({ state: "unavailable", reason: "adoption" });
  await click("Money");
  expect(document.body.innerText).toContain("Money needs attention");
  expect(document.body.innerText).toContain("tern money status");
  expect(document.querySelector("textarea")?.value).toBe("keep my draft");
  expect(opened).toEqual([]);
});

const sidebar = () => document.querySelector<HTMLElement>("aside")!;
const row = (name: string) => [...sidebar().querySelectorAll("button")].find((b) => b.textContent.trim() === name || name === "Back" && b.textContent.trim().startsWith("Back"));

test("Money's places sit in Tern's sidebar; leaving an unsaved edit for another place asks first", async () => {
  await setup();
  await click("Money");
  // Mail's folders step aside; Money's places wait until Money says where it is
  expect(row("Sent")).toBeUndefined();
  expect(row("Budget")?.disabled).toBe(true);
  const sent: string[] = [];
  const go = (to: string) => void sent.push(to);
  await act(async () => place({ section: "/", page: null, go }));
  expect(row("Money")?.getAttribute("aria-current")).toBe("page");
  expect(row("Budget")?.disabled).toBe(false);
  expect(row("Net worth")).toBeUndefined();
  await act(async () => row("Budget")!.click());
  expect(sent).toEqual(["/budget"]);
  // Reports lists its reports under it, the open one current; the parent leads back
  await act(async () => place({ section: "/reports", page: "/reports/spending", go }));
  expect(row("Spending")?.getAttribute("aria-current")).toBe("page");
  expect(row("Reports")?.getAttribute("aria-current")).toBeNull();
  expect(sidebar().querySelector('[role="group"][aria-label="Reports"]')).not.toBeNull();
  await act(async () => report({ editorId: 7, dirty: true }));
  await act(async () => row("Spending")!.click());
  expect(sent).toEqual(["/budget"]);
  expect(document.body.innerText).not.toContain("Discard");
  await act(async () => row("Cash flow")!.click());
  await click("Keep editing");
  expect(sent).toEqual(["/budget"]);
  await act(async () => row("Settings")!.click());
  await click("Discard");
  expect(sent).toEqual(["/budget", "/settings"]);
  // a Money that never says where it is gets no places to go
  await act(async () => place(null));
  expect(row("Budget")?.disabled).toBe(true);
});

test("Escape inside a dialog over Money closes the dialog, not Money", async () => {
  await setup();
  await click("Money");
  const section = document.querySelector<HTMLElement>('section[aria-label="Money"]')!;
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  section.append(dialog);
  await act(async () => { dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(mounted).toBe(true);
  await act(async () => { section.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(mounted).toBe(false);
});

test("Unlink sits in Tern's Settings only while Money is open and linked", async () => {
  await setup();
  expect(document.body.innerText).not.toContain("Unlink this browser");
  await click("Money");
  expect(document.body.innerText).toContain("Unlink this browser");
  await act(async () => revoke());
  expect(document.body.innerText).not.toContain("Unlink this browser");
});

test("a narrow window folds Tern's sidebar into a drawer with the same places", async () => {
  const media = g.matchMedia;
  g.matchMedia = (query: string) => ({ matches: query.includes("768"), addEventListener() {}, removeEventListener() {} });
  try {
    await setup();
    await click("Money");
    expect(document.querySelector("aside")).toBeNull();
    const menu = document.querySelector<HTMLButtonElement>('[aria-label="Menu"]')!;
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    const sent: string[] = [];
    await act(async () => place({ section: "/budget", page: null, go: (to) => void sent.push(to) }));
    await act(async () => menu.click());
    expect(document.querySelector('[role="dialog"] aside')).not.toBeNull();
    // the keyboard lands where Money is, and goes back to the button when nothing is chosen
    expect(document.activeElement).toBe(row("Budget")!);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(document.querySelector('[role="dialog"] aside')).toBeNull();
    expect(document.activeElement).toBe(menu);
    expect(mounted).toBe(true);
    await act(async () => menu.click());
    await act(async () => row("Accounts")!.click());
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(sent).toEqual(["/accounts"]);
    expect(document.querySelector('[role="dialog"] aside')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('section[aria-label="Money"]'));
    // Find from the drawer closes it, and keeps the keyboard in Find
    await act(async () => menu.click());
    await act(async () => [...sidebar().querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Find"))!.click());
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(document.querySelector('[role="dialog"] aside')).toBeNull();
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(document.querySelector("[cmdk-input]"));
  } finally {
    g.matchMedia = media;
  }
});

test("a narrow Money bar goes to Mail or Calendar in one click, back where they were, asking first about an unsaved edit", async () => {
  const media = g.matchMedia;
  g.matchMedia = (query: string) => ({ matches: query.includes("768"), addEventListener() {}, removeEventListener() {} });
  const bar = () => document.querySelector<HTMLElement>('section[aria-label="Money"] nav[aria-label="Tern"]');
  const to = (name: string) => [...bar()!.querySelectorAll("button")].find((b) => b.textContent.trim() === name)!;
  // the Money button outside Money, as the sidebar's row is
  const openMoney = () => act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("G M"))!.click());
  try {
    useStore.setState({ view: "sent", selected: "acct-a:thread-1" });
    await setup();
    await openMoney();
    expect(mounted).toBe(true);
    // the three, labelled, in the bar Money already had; Money is where you are
    expect([...bar()!.querySelectorAll("button")].map((b) => b.textContent.trim())).toEqual(["Mail", "Calendar", "Money"]);
    expect(to("Money").getAttribute("aria-current")).toBe("page");
    expect(to("Mail").getAttribute("aria-current")).toBeNull();
    // the drawer keeps Money's own places, not a second Mail, Calendar and Money
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Menu"]')!.click());
    const drawer = document.querySelector<HTMLElement>('[role="dialog"] aside')!;
    const names = [...drawer.querySelectorAll("nav button")].map((b) => b.textContent.trim());
    expect(names.some((n) => /^(Inbox|Calendar|Money)/.test(n))).toBe(false);
    expect(names.some((n) => n.startsWith("Find"))).toBe(true);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => new Promise((r) => setTimeout(r, 50)));

    // a page inside Money: Back takes Find's place (Find is in the menu too), the menu stays, and the three stay where they were
    const strip = () => [...bar()!.parentElement!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent.trim());
    expect(strip()).toEqual(["Menu", "Mail", "Calendar", "Money", "Find"]);
    let backs = 0;
    await act(async () => navigate(() => void backs++, { editorId: null, dirty: false }));
    expect(strip()).toEqual(["Menu", "Mail", "Calendar", "Money", "Back"]);
    // Settings' own parts are still a tap on the menu away
    await act(async () => document.querySelector<HTMLButtonElement>('section[aria-label="Money"] [aria-label="Menu"]')!.click());
    expect(document.querySelector('[role="dialog"] aside')).not.toBeNull();
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    // Money, where you already are, stays put
    const went: string[] = [];
    await act(async () => place({ section: "/settings", page: "/settings/general", go: (to) => void went.push(to) }));
    await act(async () => to("Money").click());
    expect(went).toEqual([]);
    // Money's front page is the menu's first place, for when there's no Back to it
    await act(async () => document.querySelector<HTMLButtonElement>('section[aria-label="Money"] [aria-label="Menu"]')!.click());
    const home = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] aside nav button')].find((b) => b.textContent.trim() === "Home")!;
    expect(home).toBeDefined();
    await act(async () => home.click());
    expect(went).toEqual(["/"]);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    await act(async () => document.querySelector<HTMLButtonElement>('section[aria-label="Money"] [aria-label="Back"]')!.click());
    expect(backs).toBe(1);

    // Mail: back to the folder and thread Money opened over
    await act(async () => to("Mail").click());
    expect(mounted).toBe(false);
    expect(useStore.getState()).toMatchObject({ view: "sent", selected: "acct-a:thread-1" });

    // Calendar, in one click, with an unsaved edit asked about first
    await openMoney();
    await act(async () => report({ editorId: 7, dirty: true }));
    await act(async () => to("Calendar").click());
    expect(document.body.innerText).toContain("Discard unsaved Money changes?");
    await click("Keep editing");
    expect(mounted).toBe(true);
    expect(useStore.getState().view).toBe("sent");
    await act(async () => to("Calendar").click());
    await click("Discard");
    expect(mounted).toBe(false);
    expect(useStore.getState().view).toBe("calendar");
    expect(location.pathname).toBe("/calendar");

    // from Calendar, Mail is where Mail was: the folder and the thread
    await openMoney();
    await act(async () => to("Mail").click());
    expect(mounted).toBe(false);
    expect(useStore.getState()).toMatchObject({ view: "sent", selected: "acct-a:thread-1" });
  } finally {
    g.matchMedia = media;
    useStore.setState({ view: "inbox", selected: null });
  }
});

test("a wide window keeps Mail, Calendar and Money in Tern's sidebar, with no second switcher", async () => {
  await setup();
  await click("Money");
  expect(document.querySelector('nav[aria-label="Tern"]')).toBeNull();
  for (const name of ["Inbox", "Calendar", "Money"]) expect(row(name)).toBeDefined();
});

test("Escape that closes Tern's Settings over Money leaves Money where it is", async () => {
  await setup();
  await click("Money");
  // as a dialog does: it closes on Escape before the key reaches Money, taking its target out of the page
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  const button = document.createElement("button");
  dialog.append(button);
  document.body.append(dialog);
  const close = (e: KeyboardEvent) => { if (e.key === "Escape") button.remove(); };
  document.addEventListener("keydown", close, true);
  try {
    await act(async () => { button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  } finally {
    document.removeEventListener("keydown", close, true);
  }
  expect(mounted).toBe(true);
  expect(location.pathname).toBe("/money");
});

test("the Money row waits while access is rechecked; the edit stays and nothing reopens", async () => {
  await setup();
  await click("Money");
  await act(async () => place({ section: "/transactions", page: null, go: () => {} }));
  const editor = document.querySelector<HTMLInputElement>("[data-editor]")!;
  editor.value = "unfinished memo";
  await act(async () => report({ editorId: null, dirty: true }));
  await visibility(true);
  const check = delayRequest("/api/money/status");
  await visibility(false);
  await act(async () => row("Money")!.click());
  expect(document.body.innerText).not.toContain("Discard");
  await act(async () => check.release());
  expect(opened).toHaveLength(1);
  expect(mounted).toBe(true);
  expect(document.querySelector<HTMLInputElement>("[data-editor]")?.value).toBe("unfinished memo");
});

test("removing the mail account Money is open for asks about an unsaved Money edit first", async () => {
  const id = "synthetic-account";
  const email = "someone@example.test";
  // an earlier test went offline, which holds mutations back
  onlineManager.setOnline(true);
  await setup();
  queries.setQueryData(["accounts"], { accounts: [{ id, email, color: "#888", status: "ok" }], counts: { accounts: { [id]: { inbox: 0, inboxUnread: 0, needsReply: 0, drafts: 0, categories: {} } }, categories: {} }, labels: [] });
  await act(async () => useStore.setState({ account: id }));
  await click("Money");
  await act(async () => report({ editorId: null, dirty: true }));
  const removed: string[] = [];
  const base = fetch;
  g.fetch = async (url: string, opts?: RequestInit) => {
    if (opts?.method === "DELETE") return removed.push(url), Response.json({});
    return base(url, opts);
  };
  const ask = g.confirm;
  g.confirm = () => true;
  try {
    await act(async () => useStore.setState({ settingsOpen: true }));
    const remove = () => act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="Remove ${email}"]`)!.click());
    await remove();
    expect(document.body.innerText).toContain("Discard unsaved Money changes?");
    await click("Keep editing");
    expect(removed).toEqual([]);
    expect(mounted).toBe(true);
    expect(useStore.getState().account).toBe(id);
    await remove();
    await click("Discard changes");
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(removed).toEqual([`/api/accounts/${id}`]);
    expect(useStore.getState().account).toBeNull();
    expect(mounted).toBe(false);
  } finally {
    g.confirm = ask;
  }
});

test("a trip to Mail or Calendar comes back to Money's last place, on the same link only", async () => {
  await setup();
  await click("Money");
  const went: string[] = [];
  const at = (section: string) => act(async () => place({ section, page: null, go: (to) => void went.push(to) } as never));
  await at("/transactions");
  await act(async () => row("Calendar")!.click());
  expect(mounted).toBe(false);
  await click("Money");
  await at("/");
  expect(went).toEqual(["/transactions"]);
  // once: it doesn't send Money back there again
  await at("/");
  expect(went).toEqual(["/transactions"]);

  // a link that changed in between starts Money at its own Home
  await at("/transactions");
  await act(async () => row("Calendar")!.click());
  access = { state: "linked", context: "synthetic-b" };
  await click("Money");
  await at("/");
  expect(went).toEqual(["/transactions"]);
  useStore.setState({ view: "inbox", selected: null });
});

test("Back in Tern's sidebar goes back through Money's own pages, asking about an unsaved edit", async () => {
  await setup();
  await click("Money");
  await act(async () => place({ section: "/reports", page: "/reports/spending", go: () => {} }));
  expect(row("Back")).toBeUndefined();
  let backs = 0;
  await act(async () => navigate(() => void backs++, { editorId: null, dirty: true }));
  await act(async () => row("Back")!.click());
  await click("Keep editing");
  expect(backs).toBe(0);
  await act(async () => row("Back")!.click());
  await click("Discard changes");
  expect(backs).toBe(1);
  expect(mounted).toBe(true);
});

// Tern's one bar from Mail and Calendar, as app.tsx lays it out phone-wide: the bar, and the sidebar in its drawer
function NarrowMail() {
  const [menu, setMenu] = useState(false);
  return (
    <>
      <NarrowBar menu={menu} onMenu={() => setMenu(true)} />
      <NarrowDrawer open={menu} onOpenChange={setMenu}><Sidebar className="w-full" drawer /></NarrowDrawer>
    </>
  );
}
async function setupNarrow(widths: string[]) {
  g.matchMedia = (query: string) => ({ matches: widths.some((w) => query.includes(w)), addEventListener() {}, removeEventListener() {} });
  access = linked;
  opened = [];
  mounted = false;
  g.fetch = async (path: string) => Response.json(path === "/api/money/status" ? access : {});
  const el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root.render(<QueryClientProvider client={queries}><TooltipProvider><Workspace enabled surface={Probe}><NarrowMail /></Workspace></TooltipProvider></QueryClientProvider>));
}
const narrowBar = () => document.querySelector<HTMLElement>('nav[aria-label="Tern"]')!;
const destination = (name: string) => [...narrowBar().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent.trim()) === name)!;
const here = () => narrowBar().querySelector('[aria-current="page"]')?.textContent.trim();
const wideMedia = g.matchMedia;

test("from Mail and Calendar the bar goes to each of the three in one click, and the one you're in keeps its place", async () => {
  try {
    useStore.setState({ view: "sent", selected: "acct-a:thread-1", query: "budget" });
    await setupNarrow(["768"]);
    expect([...narrowBar().querySelectorAll("button")].map((b) => b.textContent.trim())).toEqual(["Mail", "Calendar", "Money"]);
    expect(here()).toBe("Mail");
    // Mail, already here: the folder and the open thread stay
    await act(async () => destination("Mail").click());
    expect(useStore.getState()).toMatchObject({ view: "sent", selected: "acct-a:thread-1" });

    await act(async () => destination("Calendar").click());
    expect(useStore.getState().view).toBe("calendar");
    expect(here()).toBe("Calendar");
    // and back: the same folder, thread and search
    await act(async () => destination("Mail").click());
    expect(useStore.getState()).toMatchObject({ view: "sent", selected: "acct-a:thread-1", query: "budget" });
    expect(here()).toBe("Mail");

    await act(async () => destination("Money").click());
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect(document.querySelector('section[aria-label="Money"]')).not.toBeNull();
    expect(mounted).toBe(true);
    // Money's own bar, in the same place, says where you are now
    const moneyBar = document.querySelector('section[aria-label="Money"] nav[aria-label="Tern"]')!;
    expect(moneyBar.querySelector('[aria-current="page"]')?.textContent.trim()).toBe("Money");
  } finally {
    g.matchMedia = wideMedia;
    useStore.setState({ view: "inbox", selected: null });
  }
});

test("the drawer holds the folders and Find, not a second Calendar and Money", async () => {
  try {
    await setupNarrow(["768"]);
    const menu = document.querySelector<HTMLButtonElement>('[aria-label="Menu"]')!;
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    await act(async () => menu.click());
    const rows = [...document.querySelectorAll('[role="dialog"] aside nav button')].map((b) => b.textContent.trim());
    expect(rows.some((n) => n.startsWith("Find"))).toBe(true);
    expect(rows.some((n) => n.startsWith("Inbox"))).toBe(true);
    expect(rows.some((n) => n.startsWith("Sent"))).toBe(true);
    expect(rows.some((n) => /^(Calendar|Money)/.test(n))).toBe(false);
    // the keyboard lands on where you are
    expect(document.activeElement?.textContent.trim().startsWith("Inbox")).toBe(true);
  } finally {
    g.matchMedia = wideMedia;
    useStore.setState({ view: "inbox", selected: null });
  }
});

test("below 360px the three are equal slots of words that stay put as you switch", async () => {
  try {
    await setupNarrow(["768", "360"]);
    const slots = () => [...narrowBar().querySelectorAll("button")].map((b) => ({ name: b.textContent.trim(), label: b.getAttribute("aria-label"), icons: b.querySelectorAll("svg").length, cls: b.className.split(" ").filter((c) => !/^(text-foreground|hover:)/.test(c)).join(" ") }));
    const before = slots();
    expect(before.map((s) => s.name)).toEqual(["Mail", "Calendar", "Money"]);
    for (const slot of before) {
      expect(slot.label).toBeNull();
      expect(slot.icons).toBe(0);
      expect(slot.cls).toContain("flex-1 basis-0");
    }
    expect(here()).toBe("Mail");
    await act(async () => destination("Calendar").click());
    expect(here()).toBe("Calendar");
    // the one you're in shows by a background behind it, never a different size or weight
    expect(slots()).toEqual(before);
  } finally {
    g.matchMedia = wideMedia;
    useStore.setState({ view: "inbox", selected: null });
  }
});
