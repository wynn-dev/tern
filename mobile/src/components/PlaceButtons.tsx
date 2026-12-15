import { Stack, useNavigation } from "expo-router";
import { useEffect, useState } from "react";
import { goPlace } from "@/lib/goPlace";
import { onMail, PLACES, type TernPlace } from "@/lib/places";
import type { StackState } from "@/lib/stack";

/**
 * Mail, Calendar and Money, one tap each, for the screen of the place `here`: `buttons()` are the first group of its
 * bar on all three, the same three in the same order and the same place, so a thumb finds each where it was; the place
 * you're in is filled and selected. (The bar takes only its own items as children, no fragment or component, so they
 * come as a list.) `onMail`: the screen sits straight on Mail, as a tap opened it (lib/places), kept up as the stack
 * changes under it.
 */
export function usePlaces(here: TernPlace) {
  const navigation = useNavigation();
  const state = () => navigation.getState() as StackState | undefined;
  const name = here === "mail" ? "index" : here;
  const [straight, setStraight] = useState(() => onMail(state(), name));
  useEffect(() => {
    setStraight(onMail(state(), name));
    return navigation.addListener("state", () => setStraight(onMail(state(), name)));
    // state() reads the navigation it closes over
  }, [navigation, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const buttons = (hidden = false) =>
    PLACES.map((p) => (
      <Stack.Toolbar.Button
        key={p.place}
        hidden={hidden}
        icon={p.place === here ? p.on : p.icon}
        selected={p.place === here}
        accessibilityLabel={p.title}
        onPress={() => goPlace(here, p.place, state()?.routes.map((r) => r.name) ?? [])}
      />
    ));
  return { onMail: straight, buttons };
}
