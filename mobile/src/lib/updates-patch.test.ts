// The app's updates rely on fixes patched into expo-updates (patches/expo-updates@*.patch): the built-in code stays
// a fallback once the app points at its paired Tern, an update stays launchable after the phone pairs again, a
// crashing update rolls back to the last good one, and a build and an update of the same commit carry the same date.
// An upgrade of expo-updates must carry the patch over. Needs mobile/'s packages installed (CI's test job does).
import { expect, test } from "bun:test";
import { createFingerprintAsync } from "expo/fingerprint";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const lib = join(root, "node_modules/expo-updates");
const read = (file: string) => readFileSync(join(lib, file), "utf8");

test("the patch is for the expo-updates the app installs", () => {
  const version = pkg.dependencies["expo-updates"];
  expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(JSON.parse(read("package.json")).version).toBe(version);
  expect(pkg.patchedDependencies[`expo-updates@${version}`]).toBe(`patches/expo-updates@${version}.patch`);
});

test("the installed expo-updates carries each fix", () => {
  const ios = "ios/EXUpdates/";
  // the built-in code is never ruled out by the paired Tern's URL
  expect(read(`${ios}UpdatesConfig.swift`)).not.toContain("getDisableAntiBrickingMeasures(fromDictionary: config) && configOverride != nil");
  // stored updates aren't tied to the address or key they were fetched with (pairing again changes both)
  expect(read(`${ios}SelectionPolicy/LauncherSelectionPolicyFilterAware.swift`)).not.toContain("$0.requestHeaders == config.requestHeaders");
  const loader = read(`${ios}SelectionPolicy/LoaderSelectionPolicyFilterAware.swift`);
  expect(loader).not.toContain("config.updateUrl");
  expect(loader).not.toContain("config.requestHeaders");
  // the update kept for rolling back is one this build can run
  expect(read(`${ios}SelectionPolicy/ReaperSelectionPolicyFilterAware.swift`)).toContain("$0.runtimeVersion == launchedUpdate.runtimeVersion");
  // a build's built-in code is dated by its commit
  expect(read("utils/build/createManifestForBuildAsync.js")).toContain("process.env.EXPO_UPDATES_COMMIT_TIME");
});

test("the update certificate is part of the fingerprint, so a new one ships in a TestFlight build", async () => {
  const { sources } = await createFingerprintAsync(root);
  expect(sources.some((s) => s.type === "file" && s.filePath === "updates/certificate.pem")).toBe(true);
}, 60_000);
