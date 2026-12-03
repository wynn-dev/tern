import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import { fetchUpdateQuietly, pointUpdatesAt } from "./updates";

/** This phone's pairing with a Tern server. The token lives in the Keychain, this device only. */
export type Pairing = { server: string; token: string | null; deviceId: string | null };

const KEY = "tern.pairing";
/**
 * The addresses of the Tern this phone was last paired with, the one that answered first: kept when the pairing
 * ends (unpaired here, or on the computer), so pairing with it again takes only the code it shows. No secret: the
 * key goes with the pairing.
 */
const LAST = "tern.last";
const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

type SessionState = {
  loaded: boolean;
  pairing: Pairing | null;
  /** Why the last pairing ended (the server forgot this phone), for the pairing screen to say. */
  ended: string | null;
  /** The last Tern's addresses, the one it was reached at first; empty before any pairing. */
  last: string[];
  load: () => Promise<void>;
  /** `urls`: every address the pairing offered, to try again in order when pairing with this Tern again. */
  save: (p: Pairing, urls?: string[]) => Promise<void>;
  forget: (why?: string) => Promise<void>;
};

export const useSession = create<SessionState>((set) => ({
  loaded: false,
  pairing: null,
  ended: null,
  last: [],
  async load() {
    let pairing: Pairing | null = null;
    try {
      const raw = await SecureStore.getItemAsync(KEY, opts);
      pairing = raw ? (JSON.parse(raw) as Pairing) : null;
    } catch {
      pairing = null;
    }
    // the app's updates come from the paired Tern (a reinstall keeps the Keychain's pairing but not where updates come from)
    pointUpdatesAt(pairing);
    let last: string[] = [];
    try {
      const raw = await SecureStore.getItemAsync(LAST, opts);
      last = raw ? (JSON.parse(raw) as string[]).filter((u) => typeof u === "string") : [];
    } catch {}
    // paired before addresses were kept: the pairing's own is the one to offer once it ends
    if (!last.length && pairing) last = [pairing.server];
    set({ loaded: true, pairing, last });
  },
  async save(p, urls = []) {
    await SecureStore.setItemAsync(KEY, JSON.stringify(p), opts);
    const last = [...new Set([p.server, ...urls])];
    await SecureStore.setItemAsync(LAST, JSON.stringify(last), opts).catch(() => {});
    pointUpdatesAt(p);
    set({ pairing: p, ended: null, last });
    // just paired: fetch this Tern's version of the app now, for the next launch
    void fetchUpdateQuietly();
  },
  // the last Tern's addresses stay: pairing with it again needs only a new code
  async forget(why) {
    await SecureStore.deleteItemAsync(KEY, opts).catch(() => {});
    pointUpdatesAt(null);
    set({ pairing: null, ended: why ?? null });
  },
}));
