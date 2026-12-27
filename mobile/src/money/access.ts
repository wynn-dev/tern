import { createStore } from "zustand/vanilla";
import { unlinkContext, type Access, type transport } from "./transport";

/**
 * This phone's access to Money, as Tern last said. While `suspended`, what Money shows is hidden and nothing is written:
 * the app was put away, or Tern didn't answer (`trouble` says how), and Tern hasn't confirmed the same access since.
 * What was open and typed is kept for that long, and dropped the moment Tern says the access is another or gone.
 */
export type AccessState = { access?: Access; suspended: boolean; trouble?: Extract<Access, { state: "unavailable" }> };

export const grantKey = (access?: Access) => access?.state === "linked" ? `${access.role}:${access.context}` : null;

export function createAccess(api: ReturnType<typeof transport>) {
  const store = createStore<AccessState>(() => ({ suspended: false }));
  const { getState: get, setState: set } = store;
  let active = false;
  let check: AbortController | undefined;
  let checking: Promise<boolean> | undefined;
  let unlinking: AbortController | undefined;

  /** Takes in what Tern said. True when it's the same access as before. */
  function report(next: Access) {
    const old = get().access;
    if (old?.state === "linked") {
      if (grantKey(next) === grantKey(old)) {
        set({ access: next, suspended: false, trouble: undefined });
        return true;
      }
      if (next.state === "unavailable" && (!next.unlinkContext || next.unlinkContext === old.context)) {
        set({ suspended: true, trouble: next });
        return false;
      }
    }
    set({ access: next, suspended: false, trouble: undefined });
    return false;
  }
  async function verify(signal: AbortSignal) {
    const status = await api.status(signal).catch(() => ({ state: "unavailable" }) as const);
    return !signal.aborted && report(status);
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
  return {
    store, api, refresh,
    report(next: Access) { if (active) report(next); },
    resume() {
      active = true;
      return refresh();
    },
    suspend() {
      active = false;
      check?.abort();
      if (get().access?.state === "linked") set({ suspended: true });
      else set({ access: undefined, suspended: false, trouble: undefined });
    },
    exit() {
      active = false;
      check?.abort();
      unlinking?.abort();
      set({ access: undefined, suspended: false, trouble: undefined });
    },
    /** Ends this phone's access. Money closes at once, before Tern answers; undefined when something else ended it first. */
    async unlink(context: string) {
      const { access, trouble } = get();
      if (!active || !context || unlinkContext(trouble ?? access) !== context && unlinkContext(access) !== context) return;
      check?.abort();
      unlinking?.abort();
      const { signal } = (unlinking = new AbortController());
      set({ access: undefined, suspended: false, trouble: undefined });
      const confirmed = await api.unlink(context, signal).catch(() => false);
      if (unlinking?.signal === signal) unlinking = undefined;
      if (signal.aborted) return;
      set({ access: confirmed ? { state: "unlinked" } : { state: "unavailable", unlinkContext: context } });
      return confirmed;
    },
  };
}
