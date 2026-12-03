import type { ExpoConfig } from "expo/config";
import { type ConfigPlugin, withExpoPlist } from "expo/config-plugins";

/**
 * The iOS build number. CI sets TERN_BUILD_NUMBER from the workflow's run number, so every upload to TestFlight
 * carries a higher CFBundleVersion than the one before it; local builds stay at 1.
 */
const buildNumber = process.env.TERN_BUILD_NUMBER || "1";

/**
 * One scope for the app's stored updates, whatever address its Tern has. expo-updates otherwise scopes them by the
 * update URL's origin, and a phone that pairs again by another address (its Tailscale name, say) would leave the
 * update it has behind.
 */
const withOneUpdatesScope: ConfigPlugin = (c) =>
  withExpoPlist(c, (m) => {
    (m.modResults as Record<string, unknown>).EXUpdatesScopeKey = "tern";
    return m;
  });

const config: ExpoConfig = {
  name: "Tern",
  slug: "tern",
  scheme: "tern",
  version: "1.0.0",
  orientation: "default",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  // a hash of everything native (modules, config plugins, this config): JS-only changes keep it, so they reach phones
  // as over-the-air updates from the paired Tern, and only a change to it needs a new TestFlight build
  runtimeVersion: { policy: "fingerprint" },
  updates: {
    // each phone fetches from its own paired Tern: src/lib/updates.ts points it there at pairing. Until then this
    // address answers nothing, and the app runs the code it was built with.
    url: "http://tern.invalid/api/app/update",
    // looks on launch without waiting for the answer; a new update starts on the next launch
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 0,
    // updates are signed in CI with the key whose certificate this is; anything else is refused. The build carries
    // the certificate, so it's part of the fingerprint (fingerprint.config.js): a new one means a new TestFlight build
    codeSigningCertificate: "./updates/certificate.pem",
    codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
    // lets the app set the paired server's address at runtime; patches/expo-updates*.patch keeps the built-in
    // code as the fallback even so
    disableAntiBrickingMeasures: true,
  },
  ios: {
    bundleIdentifier: process.env.TERN_BUNDLE_ID || "dev.wynn.tern",
    buildNumber,
    supportsTablet: false,
    appleTeamId: process.env.APPLE_TEAM_ID || "G6U9X94K54",
    infoPlist: {
      // Tern talks to the user's own server, often by its LAN or Tailscale address over plain http. Arbitrary loads
      // alone: with NSAllowsLocalNetworking beside it, iOS ignores NSAllowsArbitraryLoads and lets plain http reach
      // only .local names and LAN addresses, so a Tailscale name or 100.x address fails before it's even tried.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: true },
      NSLocalNetworkUsageDescription: "Tern connects to your Tern server on your own network.",
      NSCameraUsageDescription: "Tern scans the pairing code that Tern's Settings shows.",
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  plugins: [
    "expo-router",
    "expo-updates",
    "expo-secure-store",
    "expo-web-browser",
    ["expo-camera", { cameraPermission: "Tern scans the pairing code that Tern's Settings shows.", recordAudioAndroid: false }],
    // photos to attach come through the system's picker, which needs no access to the library; the camera's wording
    // stays the pairing code's, and there's no recording
    ["expo-image-picker", { photosPermission: "Tern attaches the photos you choose to the mail you write.", cameraPermission: "Tern scans the pairing code that Tern's Settings shows.", microphonePermission: false }],
    // the launch screen is the app's own white or black (systemBackground), so its fade into the inbox shows no step
    [
      "expo-splash-screen",
      { image: "./assets/splash-icon.png", imageWidth: 96, backgroundColor: "#ffffff", dark: { image: "./assets/splash-icon-dark.png", backgroundColor: "#000000" } },
    ],
    ["expo-build-properties", { ios: { deploymentTarget: "17.0" } }],
  ],
  experiments: { typedRoutes: true },
};

export default withOneUpdatesScope(config);
