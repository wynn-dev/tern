import { extractExpoPathFromURL } from "expo-router/build/fork/extractPathFromURL";
import { useIncomingPair } from "@/lib/incoming";
import { leaveThen } from "@/lib/leave";
import { openPlace, placeAt } from "@/lib/nav";
import { routePairLink } from "@/lib/pairing";
import { useSession } from "@/lib/session";
import { useWidgetLink, widgetLink } from "@/lib/widget-links";

/** A link's place in the app, read as the router reads it, whichever of the app's schemes it came by
 * (`tern://calendar?x`, `tern:/calendar`, `dev.wynn.tern://calendar` → `/calendar…`). */
const inApp = (path: string) => `/${extractExpoPathFromURL([], path)}`;

/** Every link the system opens the app with goes through here before the router sees it (expo-router's native intent). */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const widget = widgetLink(path);
    if (widget !== undefined) {
      const { loaded, pairing } = useSession.getState();
      if (widget && (!loaded || pairing)) useWidgetLink.setState({ pending: widget });
      return initial ? "/" : null;
    }
    const r = routePairLink(path, { initial, paired: !!useSession.getState().pairing });
    if (r.hold) useIncomingPair.getState().hold(r.hold);
    if (r.path == null || initial) return r.path;
    // a link arriving while the app's open: a sheet over it closes first (lib/leave), then a place comes to the front as
    // it was left, and anything else opens over it
    const to = inApp(r.path);
    leaveThen(() => {
      const place = placeAt(to);
      if (place) return openPlace(place);
      const { router } = require("expo-router") as typeof import("expo-router");
      router.navigate(to as Parameters<typeof router.navigate>[0]);
    });
    return null;
  } catch {
    return path;
  }
}
