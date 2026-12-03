import { Alert } from "react-native";
import { api } from "@/lib/client";
import { offlineMessage, useConnection } from "@/lib/connection";
import { useSession } from "@/lib/session";

/** Explains why the app is offline, with Try Again: an answer brings everything back at once. */
export function explainOffline() {
  const server = useSession.getState().pairing?.server ?? "";
  Alert.alert("Can't Reach Tern", offlineMessage(server, useConnection.getState().lastSeen), [
    { text: "OK", style: "cancel" },
    { text: "Try Again", isPreferred: true, onPress: () => void api.session().catch(() => {}) },
  ]);
}
