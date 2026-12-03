import { Alert } from "react-native";
import { api } from "@/lib/client";
import { offlineMessage, useConnection } from "@/lib/connection";
import { useSession } from "@/lib/session";

/**
 * Explains why the app is offline, with Try Again: an answer brings everything back at once. `settings`: where the
 * screen has no Settings button of its own while offline, the alert leads there instead. (Takes an object, so it can
 * be an onPress as is.)
 */
export function explainOffline(opts?: { settings?: () => void }) {
  const settings = opts?.settings;
  const server = useSession.getState().pairing?.server ?? "";
  Alert.alert("Can't Reach Tern", offlineMessage(server, useConnection.getState().lastSeen), [
    { text: "OK", style: "cancel" },
    ...(settings ? [{ text: "Settings", onPress: settings }] : []),
    { text: "Try Again", isPreferred: true, onPress: () => void api.reconnect().catch(() => {}) },
  ]);
}
