import type { ExpoConfig } from "expo/config";

/**
 * The iOS build number. CI sets TERN_BUILD_NUMBER from the workflow's run number, so every upload to TestFlight
 * carries a higher CFBundleVersion than the one before it; local builds stay at 1.
 */
const buildNumber = process.env.TERN_BUILD_NUMBER || "1";

/** What iOS asks before Tern first uses the camera: the pairing code, and photos taken to attach. */
const CAMERA = "Tern uses the camera to scan its pairing code and to take photos you attach to mail.";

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
      NSCameraUsageDescription: CAMERA,
      // Save to Photos on a photo or video attachment: adding only, never reading the library
      NSPhotoLibraryAddUsageDescription: "Tern saves the photos and videos you choose to your library.",
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  plugins: [
    "expo-router",
    "expo-updates",
    // one scope for stored updates, whatever address the paired Tern has
    "./plugins/updates-scope",
    "./plugins/widgets",
    "expo-secure-store",
    "expo-web-browser",
    ["expo-camera", { cameraPermission: CAMERA, recordAudioAndroid: false }],
    // photos to attach come through the system's picker, which needs no access to the library; the camera scans the
    // pairing code and takes photos to attach, and there's no recording
    ["expo-image-picker", { photosPermission: "Tern attaches the photos you choose to the mail you write.", cameraPermission: CAMERA, microphonePermission: false }],
    // the launch screen is the app's own white or black (systemBackground), so its fade into the inbox shows no step
    [
      "expo-splash-screen",
      { image: "./assets/splash-icon.png", imageWidth: 96, backgroundColor: "#ffffff", dark: { image: "./assets/splash-icon-dark.png", backgroundColor: "#000000" } },
    ],
    ["expo-build-properties", { ios: { deploymentTarget: "17.0" } }],
  ],
  experiments: { typedRoutes: true },
};

export default config;
