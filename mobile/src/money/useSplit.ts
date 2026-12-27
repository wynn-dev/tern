import { useNavigation, useRoute } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { withoutRoute } from "@/lib/stack";

type From = { path?: string; from?: string } | undefined;

/**
 * A list and the entry open from it: beside it unfolded (`wide`), on a screen of its own folded. Folding and unfolding
 * moves the open entry between the two without a slide, wherever in Tern you are, as Mail does with a thread.
 */
export function useSplit(wide: boolean) {
  const navigation = useNavigation();
  const route = useRoute();
  const [selected, set] = useState<number>();
  const now = useRef({ selected, wide });
  now.current.selected = selected;
  const page = useCallback((id: number, instant?: boolean) =>
    ({ name: route.name, params: { path: `/transactions/${id}`, from: route.key, ...(instant && { instant: "1" }) } }), [route.name, route.key]);
  const open = useCallback((id: number) => {
    // a search left with the keyboard in it gets it back from iOS at the next fold, from under whatever is over it
    Keyboard.dismiss();
    set(id);
    if (!now.current.wide) navigation.dispatch({ type: "PUSH", payload: page(id) });
  }, [navigation, page]);
  useEffect(() => {
    if (now.current.wide === wide) return;
    now.current.wide = wide;
    const state = navigation.getState();
    if (!state) return;
    const above = state.routes.find(r => (r.params as From)?.from === route.key);
    if (wide && above) navigation.reset(withoutRoute(state as Parameters<typeof withoutRoute>[0], above.key) as Parameters<typeof navigation.reset>[0]);
    if (!wide && now.current.selected && !above) {
      const at = state.routes.findIndex(r => r.key === route.key);
      const routes = [...state.routes.slice(0, at + 1), { key: `entry-${Date.now()}`, ...page(now.current.selected, true) }, ...state.routes.slice(at + 1)];
      navigation.reset({ ...state, routes, index: routes.length - 1 } as Parameters<typeof navigation.reset>[0]);
    }
  }, [wide, navigation, page, route.key]);
  // folded, Back from the entry closes it; unfolding took its screen away and keeps it open beside the list
  useEffect(() => navigation.addListener("focus", () => {
    if (!now.current.wide && !navigation.getState()?.routes.some(r => (r.params as From)?.from === route.key)) set(undefined);
  }), [navigation, route.key]);
  return { selected, open, close: useCallback(() => set(undefined), []) };
}
