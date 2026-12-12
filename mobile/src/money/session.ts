import type { Pairing } from "@/lib/session";
import { protectedServer, transport } from "./transport";

export function endMoneyAccess(pairing: Pairing | null) {
  if (!pairing?.token || !pairing.deviceId || !protectedServer(pairing.server)) return;
  const { server, token } = pairing;
  void import("expo/fetch").then(({ fetch }) => transport(server, fetch, () => {}, token).logout()).catch(() => {});
}
