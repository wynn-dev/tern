import { createStore } from "zustand/vanilla";
import { searchInput } from "@/lib/searchInput";
import { unlinkContext, type Access, type Groups, type Scope, type transport } from "./transport";

export type Screen = { kind: "find" } | { kind: "mail"; account: string; thread: string } | { kind: "money"; id?: number };
type State = {
  screen: Screen;
  text: string;
  scope: Scope;
  access?: Access;
  editor?: { id: number | null; dirty: boolean };
  suspended?: boolean;
  results: { [K in keyof Groups]?: Groups[K] | null };
};

export function createFind(api: ReturnType<typeof transport>, start: "money" | "find") {
  const initial = (): State => ({ screen: { kind: start }, text: "", scope: "all", results: {} });
  const store = createStore<State>(initial);
  const { getState: get, setState: set } = store;
  let check: AbortController | undefined;
  let checking: Promise<boolean> | undefined;
  let query: AbortController | undefined;
  let unlinking: AbortController | undefined;
  let active = false;
  let scroll = 0;
  let interrupted: string | undefined;

  function clear() {
    scroll = 0;
    interrupted = undefined;
    input.stop();
    query?.abort();
    check?.abort();
    unlinking?.abort();
    set(initial(), true);
  }
  function updateAccess(next: Access) {
    const old = get().access;
    if (old?.state === "linked" && next.state === "linked" && old.context === next.context && old.role === next.role) return true;
    if (old?.state === "linked" && next.state === "unavailable" && get().screen.kind !== "money" && get().scope !== "money") {
      interrupted = old.context;
      const { mail, calendar } = get().results;
      set({ access: next, results: { mail, calendar } });
      return false;
    }
    if (interrupted && next.state === "linked" && next.context === interrupted) {
      interrupted = undefined;
      set({ access: next });
      if (get().screen.kind === "find" && get().scope === "all") input.submitted(get().text);
      return false;
    }
    if (old?.state === "linked" || (old && next.state === "linked") || (interrupted && next.state !== "unavailable")) {
      clear();
    }
    set({ access: next });
    return false;
  }
  async function refresh() {
    if (!active || unlinking) return false;
    if (checking && !check?.signal.aborted) return checking;
    check = new AbortController();
    const { signal } = check;
    checking = verify(signal).finally(() => {
      if (check?.signal === signal) checking = undefined;
    });
    return checking;
  }
  async function verify(signal: AbortSignal) {
    const status = await api.status(signal).catch(() => ({ state: "unavailable" }) as const);
    if (signal.aborted) return false;
    const first = !get().access;
    const same = updateAccess(status);
    if (same && get().suspended) set({ suspended: false });
    if (first && status.state === "linked" && get().text.trim()) input.submitted(get().text);
    return same;
  }
  async function run(q: string) {
    query?.abort();
    if (!active || !q) return;
    query = new AbortController();
    const { signal } = query;
    const { scope, access } = get();
    const context = access?.state === "linked" ? access.context : undefined;
    const scopes = scope === "all" ? ["mail", "calendar", "money"] as const : [scope];
    await Promise.all(scopes.map(async (group) => {
      if (group === "money" && !context) return;
      try {
        const result = await api.search(group, q, signal, context);
        const current = get().access;
        if (signal.aborted || (group === "money" && (current?.state !== "linked" || current.context !== context))) return;
        if (result.status) updateAccess(result.status);
        else set({ results: { ...get().results, [group]: result[group] } });
      } catch {
        if (signal.aborted) return;
        if (group === "money") updateAccess({ state: "unavailable" });
        else set({ results: { ...get().results, [group]: null } });
      }
    }));
  }
  const input = searchInput(run);
  function edit(text: string, scope = get().scope) {
    if (!active) return;
    scroll = 0;
    query?.abort();
    set({ text, scope, results: {} });
    input.typed(text);
  }
  return {
    store, edit, refresh, api,
    position: () => scroll,
    remember(offset: number) {
      if (active && get().screen.kind === "find" && get().text) scroll = Math.max(0, offset);
    },
    editor({ editorId, dirty }: { editorId?: number | null; dirty?: boolean }) {
      if ((!active && !get().suspended) || get().screen.kind !== "money") return;
      const valid = editorId === null || (typeof editorId === "number" && Number.isSafeInteger(editorId) && editorId > 0);
      set({ editor: valid && typeof dirty === "boolean" ? { id: editorId, dirty } : undefined });
    },
    navigate(leave: () => void, confirm: (discard: () => void) => void) {
      if (get().suspended) return;
      const { screen, access, editor } = get();
      if (screen.kind !== "money" || access?.state !== "linked" || editor?.dirty === false) return leave();
      confirm(() => {
        const current = get();
        if (active && !current.suspended && current.screen === screen && current.access === access && current.editor === editor) leave();
      });
    },
    unavailable() { if (active || get().suspended) updateAccess({ state: "unavailable" }); },
    scope(scope: Scope) {
      const current = get();
      edit(current.scope === "all" || current.scope === scope ? current.text : "", scope);
    },
    submit() { input.submitted(get().text); },
    async resume() {
      active = true;
      const covered = !!get().access;
      await refresh();
      if (active && covered && get().screen.kind === "find" && get().text) input.submitted(get().text);
    },
    suspend() {
      active = false;
      if (get().screen.kind !== "money" || get().access?.state !== "linked") return clear();
      input.stop();
      query?.abort();
      check?.abort();
      set({ suspended: true });
    },
    cover() {
      active = false;
      input.stop();
      query?.abort();
      check?.abort();
      const { screen, access, editor } = get();
      if (screen.kind !== "money") set({ results: {} });
      else if (start === "money" && access?.state === "linked" && editor?.dirty === false) set({ suspended: true });
      else clear();
    },
    exit() { active = false; clear(); },
    async unlink(context: string) {
      if (!active || !context || unlinkContext(get().access) !== context) return;
      clear();
      unlinking = new AbortController();
      const { signal } = unlinking;
      const confirmed = await api.unlink(context, signal).catch(() => false);
      unlinking = undefined;
      if (signal.aborted || !active) return;
      set({ access: confirmed ? { state: "unlinked" } : { state: "unavailable", unlinkContext: context } });
      return confirmed;
    },
    async open(id: number) {
      const { results } = get();
      if (!results.money?.some(t => t.id === id)) return;
      if (await refresh() && get().results.money === results.money) {
        query?.abort();
        set({ screen: { kind: "money", id }, results: {} });
      }
    },
    read(account: string, thread: string) {
      if (!get().results.mail?.some(t => t.account_id === account && t.thread_id === thread)) return;
      query?.abort();
      set({ screen: { kind: "mail", account, thread }, results: {} });
    },
    back() {
      set({ screen: { kind: "find" }, editor: undefined });
      input.submitted(get().text);
    },
  };
}
