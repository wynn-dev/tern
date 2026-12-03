import { create } from "zustand";
import type { PairingOffer } from "./pairing";

/**
 * A pairing link that arrived while this phone is paired, waiting for the app to ask whether to switch to it. While
 * it's asking (`asking`), another link is let go: the same code opened twice would otherwise ask twice, the second
 * time about a pairing the first answer already changed.
 */
export const useIncomingPair = create<{
  offer: PairingOffer | null;
  asking: boolean;
  hold: (o: PairingOffer) => void;
  drop: () => void;
  ask: (asking: boolean) => void;
}>((set) => ({
  offer: null,
  asking: false,
  hold: (offer) => set((s) => (s.asking ? s : { offer })),
  drop: () => set({ offer: null }),
  ask: (asking) => set({ asking }),
}));
