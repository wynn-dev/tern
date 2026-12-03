import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import { fetchUpdateQuietly, pointUpdatesAt } from "./updates";

/** This phone's pairing with a Tern server. The token lives in the Keychain, this device only. */
export type Pairing = { server: string; token: string | null; deviceId: string | null };

const KEY = "tern.pairing";
const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

type SessionState = {
  loaded: boolean;
  pairing: Pairing | null;
  /** Why the last pairing ended (the server forgot this phone), for the pairing screen to say. */
  ended: string | null;
  load: () => Promise<void>;
  save: (p: Pairing) => Promise<void>;
  forget: (why?: string) => Promise<void>;
};

export const useSession = create<SessionState>((set) => ({
  loaded: false,
  pairing: null,
  ended: null,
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
    set({ loaded: true, pairing });
  },
  async save(p) {
    await SecureStore.setItemAsync(KEY, JSON.stringify(p), opts);
    pointUpdatesAt(p);
    set({ pairing: p, ended: null });
    // just paired: fetch this Tern's version of the app now, for the next launch
    void fetchUpdateQuietly();
  },
  async forget(why) {
    await SecureStore.deleteItemAsync(KEY, opts).catch(() => {});
    pointUpdatesAt(null);
    set({ pairing: null, ended: why ?? null });
  },
}));
