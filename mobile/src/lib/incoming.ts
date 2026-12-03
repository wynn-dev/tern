import { create } from "zustand";
import type { PairingOffer } from "./pairing";

/** A pairing link that arrived while this phone is paired, waiting for the app to ask whether to switch to it. */
export const useIncomingPair = create<{ offer: PairingOffer | null; hold: (o: PairingOffer) => void; drop: () => void }>((set) => ({
  offer: null,
  hold: (offer) => set({ offer }),
  drop: () => set({ offer: null }),
}));
