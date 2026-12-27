import { createStore } from "zustand/vanilla";
import { searchInput } from "@/lib/searchInput";
import { grantKey, type createAccess } from "./access";
import type { Groups, Scope } from "./transport";

type State = { text: string; scope: Scope; results: { [K in keyof Groups]?: Groups[K] | null } };

/** Find's search across Mail, Calendar and Money. Money is asked only with access Tern has confirmed, and never remembered past it. */
export function createFind(access: ReturnType<typeof createAccess>) {
  const { api } = access;
  const initial = (): State => ({ text: "", scope: "all", results: {} });
  const store = createStore<State>(initial);
  const { getState: get, setState: set } = store;
  let query: AbortController | undefined;
  let money: AbortController | undefined;

  function clear() {
    input.stop();
    query?.abort();
    money?.abort();
    set(initial(), true);
  }
  async function ask(group: keyof Groups, q: string, signal: AbortSignal) {
    const start = access.store.getState();
    const context = start.access?.state === "linked" && !start.suspended ? start.access.context : undefined;
    if (group === "money" && !context) return;
    try {
      const result = await api.search(group, q, signal, context);
      if (signal.aborted) return;
      if (result.status) access.report(result.status);
      else set({ results: { ...get().results, [group]: result[group] } });
    } catch {
      if (signal.aborted) return;
      if (group === "money") access.report({ state: "unavailable" });
      else set({ results: { ...get().results, [group]: null } });
    }
  }
  function askMoney(q: string) {
    money?.abort();
    money = new AbortController();
    return ask("money", q, money.signal);
  }
  async function run(q: string) {
    query?.abort();
    money?.abort();
    if (!q) return;
    query = new AbortController();
    const { signal } = query;
    const { scope } = get();
    await Promise.all((scope === "all" ? ["mail", "calendar", "money"] as const : [scope]).map(group =>
      group === "money" ? askMoney(q) : ask(group, q, signal)));
  }
  const input = searchInput(q => { void run(q); });
  const stop = access.store.subscribe((state, last) => {
    const [was, is] = [grantKey(last.access), grantKey(state.access)];
    if (was && was !== is) return clear();
    if (state.suspended && !last.suspended) money?.abort();
    const { text, scope, results } = get();
    if (is && !state.suspended && (!was || last.suspended) && text.trim() && scope !== "mail" && scope !== "calendar" && !results.money) void askMoney(text.trim());
  });
  function edit(text: string, scope = get().scope) {
    query?.abort();
    money?.abort();
    set({ text, scope, results: {} });
    input.typed(text);
  }
  return {
    store, edit, clear,
    scope(scope: Scope) {
      const current = get();
      edit(current.scope === "all" || current.scope === scope ? current.text : "", scope);
    },
    /** Starts Find off with something already in it (a receipt's payee), searched at once. */
    start(text: string) {
      clear();
      set({ text });
      input.submitted(text);
    },
    submit() { input.submitted(get().text); },
    /** Whether a Money result can still open: Tern is asked again first. */
    async open(id: number) {
      const { results } = get();
      if (!results.money?.some(t => t.id === id)) return false;
      return await access.refresh() && get().results.money === results.money;
    },
    end() { stop(); clear(); },
  };
}
