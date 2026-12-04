import { expect, test } from "bun:test";
import config from "./app.config";

// Paired phones reach Tern by a Tailscale name or 100.x address over plain http. iOS ignores NSAllowsArbitraryLoads
// whenever NSAllowsLocalNetworking (or the media/web-content variants) sits beside it, and then blocks those with -1022.
test("plain http reaches any address, Tailscale's included", () => {
  const ats = config.ios?.infoPlist?.NSAppTransportSecurity as Record<string, unknown>;
  expect(ats).toEqual({ NSAllowsArbitraryLoads: true });
});

// iOS ends an app that asks for the camera or the photo library without saying why. The camera takes photos to attach
// as well as scanning the pairing code, and its question says both; Save to Photos asks to add, and says why.
test("the camera's and the photo library's questions are there, and say what each is for", () => {
  const plist = config.ios?.infoPlist as Record<string, string>;
  expect(plist.NSCameraUsageDescription).toMatch(/pairing code/);
  expect(plist.NSCameraUsageDescription).toMatch(/photos you attach/);
  expect(plist.NSPhotoLibraryAddUsageDescription).toMatch(/saves the photos and videos/);
  // the plugins write the same keys into Info.plist at prebuild: their camera question must be the same one
  const asked = (config.plugins ?? []).flatMap((p) => (Array.isArray(p) && (p[1] as { cameraPermission?: string })?.cameraPermission ? [(p[1] as { cameraPermission: string }).cameraPermission] : []));
  expect(asked.length).toBe(2);
  for (const a of asked) expect(a).toBe(plist.NSCameraUsageDescription);
});
