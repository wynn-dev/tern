import * as Updates from "expo-updates";
import { useEffect } from "react";
import { Alert, AppState } from "react-native";
import { compatibility, compatMessage, updatesOverride, type AppInfo } from "./compat";
import type { Pairing } from "./session";

/**
 * Over-the-air updates: the app's JavaScript comes from the paired Tern (src/server/updates-phone.ts), signed in CI.
 * expo-updates asks on every launch without waiting for the answer, and starts a new update on the next launch. A
 * download that fails, or doesn't match its signature or hashes, is dropped; an update that crashes before its first
 * screen is rolled back to the code before it. Nothing here can stop the app from starting: every call is
 * best-effort, and an error only means the phone keeps the code it has.
 */

/** Points expo-updates at this pairing's Tern (or, unpaired, at nothing). Kept for later launches too. */
export function pointUpdatesAt(p: Pairing | null) {
  if (!Updates.isEnabled) return; // a development build, served by Metro
  try {
    Updates.setUpdateURLAndRequestHeadersOverride(updatesOverride(p));
  } catch (e) {
    console.warn("[updates] couldn't point updates at Tern", e);
  }
}

/** Looks for an update now and downloads it for the next launch. Never reloads: the person's screen stays as it is. */
export async function fetchUpdateQuietly() {
  if (!Updates.isEnabled) return;
  try {
    const check = await Updates.checkForUpdateAsync();
    if (check.isAvailable) await Updates.fetchUpdateAsync();
  } catch {
    // offline, Tern asleep, or a check already under way: the next one will do
  }
}

const HOUR = 60 * 60_000;

/**
 * While paired: fetches updates when the app comes back after an hour or more (a phone may not relaunch the app
 * for days), and once per launch asks Tern whether this code and Tern's API agree, saying what to do if not.
 */
export function useAppUpdates(pairing: Pairing | null) {
  useEffect(() => {
    if (!pairing) return;
    let last = Date.now();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active" && Date.now() - last > HOUR) {
        last = Date.now();
        void fetchUpdateQuietly();
      }
    });
    return () => sub.remove();
  }, [pairing]);

  useEffect(() => {
    if (!pairing) return;
    let cancelled = false;
    // Defer the compatibility check past cold launch so it doesn't compete with initial mail paint.
    const timer = setTimeout(() => {
      if (cancelled) return;
      void appInfo(pairing).then((info) => {
        const msg = compatMessage(compatibility(info, { runtimeVersion: Updates.runtimeVersion, updateId: Updates.isEmbeddedLaunch ? null : Updates.updateId }));
        if (msg && !cancelled) Alert.alert(msg.title, msg.body);
      });
    }, 2_500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pairing]);
}

/** GET /api/app, or null when Tern can't be reached (that's said elsewhere). A Tern too old to have it answers no `api`. */
async function appInfo(p: Pairing): Promise<AppInfo | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(`${p.server}/api/app`, { headers: p.token ? { authorization: `Bearer ${p.token}` } : {}, signal: ctl.signal });
    if (res.status === 401 || res.status >= 500) return null;
    return ((await res.json().catch(() => ({}))) as AppInfo) ?? {};
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
