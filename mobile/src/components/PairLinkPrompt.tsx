import * as Device from "expo-device";
import { router } from "expo-router";
import { useEffect } from "react";
import { Alert } from "react-native";
import { switchPairing, useToast } from "@/lib/client";
import { haptic } from "@/lib/haptics";
import { useIncomingPair } from "@/lib/incoming";
import { offersServer } from "@/lib/pairing";
import { useSession } from "@/lib/session";

/** `mymac.tail1234.ts.net:7420`, without the scheme. */
const host = (server: string) => server.replace(/^https?:\/\//, "");

/**
 * A pairing link opened while this phone is paired (a code scanned with the Camera, a link tapped): asks whether to
 * switch to that computer, instead of the link doing nothing. Mounted only while paired.
 */
export function PairLinkPrompt() {
  const offer = useIncomingPair((s) => s.offer);
  useEffect(() => {
    if (!offer) return;
    useIncomingPair.getState().drop();
    const current = useSession.getState().pairing?.server;
    if (!current) return;
    if (offersServer(offer, current)) {
      Alert.alert("Already Paired", `This iPhone is already paired with ${host(current)}.`);
      return;
    }
    const go = async () => {
      useIncomingPair.getState().ask(false);
      useToast.getState().show(`Pairing with ${host(offer.urls[0]!)}…`);
      try {
        const server = await switchPairing(offer, Device.deviceName ?? Device.modelName ?? "iPhone");
        // a sheet open over the old computer's mail (a reply, Settings) goes with it
        if (router.canDismiss()) router.dismissAll();
        haptic.success();
        useToast.getState().show(`Paired with ${host(server)}`);
      } catch (e) {
        useToast.getState().hide();
        haptic.error();
        Alert.alert("Couldn't Switch", `${e instanceof Error ? e.message : String(e)}\n\nThis iPhone is still paired with ${host(current)}.`);
      }
    };
    useIncomingPair.getState().ask(true);
    // a link can come from anywhere (a web page, a message): say where it pairs before it does, as the Pair screen does
    Alert.alert(
      "Switch to Another Tern?",
      `This iPhone is paired with ${host(current)}. Pair it with this Tern instead?\n\n${offer.urls.map(host).join("\n")}\n\nPair only with a Tern you run: it gets the mail you read and write in this app.`,
      [
        { text: "Cancel", style: "cancel", onPress: () => useIncomingPair.getState().ask(false) },
        { text: "Switch", isPreferred: true, onPress: () => void go() },
      ],
    );
  }, [offer]);
  return null;
}
