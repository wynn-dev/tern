/**
 * The app's code and the Tern it talks to come from the same place (the phone takes its code from Tern as an
 * over-the-air update), but for a while they can still disagree: Tern was updated and this phone hasn't restarted
 * since, or the new code needs native changes that only a new TestFlight build brings, or the phone was updated
 * (TestFlight) before the computer. This says which, from what GET /api/app reports.
 */

import type { Pairing } from "./session";

/** The version of Tern's API this code speaks: src/server/updates-phone.ts's API_VERSION when it was written. */
export const APP_API = 1;

/** What GET /api/app answers. A Tern from before it existed answers something else (its web page): `api` missing. */
export type AppInfo = { api?: unknown; update?: { id: string; runtimeVersion: string } | null };

export type Compat =
  | { kind: "ok" }
  /** Tern on the computer is older: it may not know what this app asks for. */
  | { kind: "server-older" }
  /** This app is older than Tern: a restart loads Tern's newer code (`restart`), or else a new build is needed. */
  | { kind: "app-older"; restart: boolean };

/** `me`: this app's runtime (native code) and the update it's running, null when it runs the code it was built with. */
export function compatibility(info: AppInfo | null, me: { runtimeVersion: string | null; updateId: string | null }): Compat {
  if (!info) return { kind: "ok" };
  const api = typeof info.api === "number" ? info.api : 0;
  if (api < APP_API) return { kind: "server-older" };
  if (api > APP_API) {
    const u = info.update;
    const restart = !!u && !!me.runtimeVersion && u.runtimeVersion === me.runtimeVersion && u.id !== me.updateId;
    return { kind: "app-older", restart };
  }
  return { kind: "ok" };
}

/** What to tell the person, or null when all is well. Plain words: they act on it. */
export function compatMessage(c: Compat): { title: string; body: string } | null {
  switch (c.kind) {
    case "ok":
      return null;
    case "server-older":
      return {
        title: "Update Tern on your computer",
        body: "Tern on your computer is older than this app, so some things may not work. Update it from Tern's Settings › Updates.",
      };
    case "app-older":
      return c.restart
        ? { title: "A newer Tern app is ready", body: "Close Tern and open it again to start it. Until then some things may not work." }
        : {
            title: "Update the Tern app",
            body: "Tern on your computer is newer than this app, so some things may not work. Install the newest Tern from TestFlight.",
          };
  }
}

/** Where the paired Tern serves this app's updates, and the token that lets the phone fetch them. Null: unpaired. */
export function updatesOverride(p: Pairing | null): { updateUrl: string; requestHeaders: Record<string, string> } | null {
  if (!p?.server) return null;
  return { updateUrl: `${p.server}/api/app/update`, requestHeaders: p.token ? { Authorization: `Bearer ${p.token}` } : {} };
}
