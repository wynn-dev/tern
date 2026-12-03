import type { ExpoConfig } from "expo/config";

/**
 * The iOS build number. CI sets TERN_BUILD_NUMBER from the workflow's run number, so every upload to TestFlight
 * carries a higher CFBundleVersion than the one before it; local builds stay at 1.
 */
const buildNumber = process.env.TERN_BUILD_NUMBER || "1";

const config: ExpoConfig = {
  name: "Tern",
  slug: "tern",
  scheme: "tern",
  version: "1.0.0",
  orientation: "default",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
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
    "expo-secure-store",
    "expo-web-browser",
    ["expo-camera", { cameraPermission: "Tern scans the pairing code that Tern's Settings shows.", recordAudioAndroid: false }],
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
