import { Stack } from "expo-router";
import { closeFind } from "@/lib/nav";

/** Out of Find in one tap from anything open in it, back to what it was opened over. (The bar takes only its own items, so it's called, not rendered.) */
export const closeFindButton = (hidden = false) =>
  <Stack.Toolbar.Button key="close" hidden={hidden} icon="xmark" accessibilityLabel="Close Find" onPress={closeFind} />;
