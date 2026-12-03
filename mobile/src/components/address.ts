import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { ActionSheetIOS } from "react-native";
import { haptic } from "@/lib/haptics";
import { addressSheet } from "@/lib/address";

/** The address alone on the clipboard, as Mail's Copy Address puts it: no name, no angle brackets. */
export function copyAddress(email: string) {
  void Clipboard.setStringAsync(email);
  haptic.select();
}

/**
 * What can be done with an address a message or an event shows, as Mail's menu on a name: write to it, or copy it.
 * Titled with the name, the address under it.
 */
export function addressMenu(person: { name?: string | null; email: string }) {
  const sheet = addressSheet(person);
  ActionSheetIOS.showActionSheetWithOptions({ title: sheet.title, message: sheet.message, options: sheet.options.map((o) => o.label), cancelButtonIndex: sheet.options.length - 1 }, (i) => {
    const id = sheet.options[i]?.id;
    if (id === "copy") copyAddress(person.email);
    else if (id === "write") router.push({ pathname: "/compose", params: { mode: "new", mailto: `mailto:${encodeURIComponent(person.email)}` } });
  });
}
