import { requireOptionalNativeModule } from "expo";
import { useSyncExternalStore } from "react";

type Native = {
  isEnabled(): Promise<boolean>;
  addListener(event: "onChange", listener: (e: { enabled: boolean }) => void): { remove(): void };
};

/** ios/TernWithoutColorModule.swift; a build without it reads the setting as off. */
const native = requireOptionalNativeModule<Native>("TernWithoutColor");

let on = false;
const listeners = new Set<() => void>();
const set = (enabled: boolean) => {
  if (enabled === on) return;
  on = enabled;
  for (const l of listeners) l();
};
if (native) {
  void native.isEnabled().then(set, () => {});
  native.addListener("onChange", (e) => set(e.enabled));
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Is Differentiate Without Color on? Follows the setting as it changes. */
export const useWithoutColor = () => useSyncExternalStore(subscribe, () => on);
