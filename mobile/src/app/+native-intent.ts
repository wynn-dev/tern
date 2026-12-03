import { useIncomingPair } from "@/lib/incoming";
import { routePairLink } from "@/lib/pairing";
import { useSession } from "@/lib/session";

/** Every link the system opens the app with goes through here before the router sees it (expo-router's native intent). */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const r = routePairLink(path, { initial, paired: !!useSession.getState().pairing });
    if (r.hold) useIncomingPair.getState().hold(r.hold);
    return r.path;
  } catch {
    return path;
  }
}
