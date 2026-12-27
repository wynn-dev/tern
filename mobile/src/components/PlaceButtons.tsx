import { Stack } from "expo-router";
import { haptic } from "@/lib/haptics";
import { openPlace } from "@/lib/nav";
import { PLACES, type TernPlace } from "@/lib/places";

/**
 * Mail, Calendar and Money, one tap each, for a screen of the place `here`: the first group of its bar on all three, the
 * same three in the same order and the same place, so a thumb finds each where it was. The place you're in is filled and
 * selected, and tapped again goes back to its first screen, as a tab does. (The bar takes only its own items as
 * children, no fragment or component, so they come as a list.)
 */
export const placeButtons = (here: TernPlace, hidden = false) =>
  PLACES.map((p) => (
    <Stack.Toolbar.Button
      key={p.place}
      hidden={hidden}
      icon={p.place === here ? p.on : p.icon}
      selected={p.place === here}
      accessibilityLabel={p.title}
      onPress={() => {
        haptic.select();
        openPlace(p.place, p.place === here);
      }}
    />
  ));
