// The app's updates rely on fixes patched into expo-updates (patches/expo-updates@*.patch): the built-in code stays
// a fallback once the app points at its paired Tern, a crashing update rolls back to the last good one, and a build
// and an update of the same commit carry the same date. An upgrade of expo-updates must carry the patch over.
import { expect, test } from "bun:test";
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
  expect(read(`${ios}Database/UpdatesDatabase.swift`)).toContain("(scope_key = ?1 OR status = %li)");
  expect(read(`${ios}SelectionPolicy/LauncherSelectionPolicyFilterAware.swift`)).toContain(".filter { isThisBinarysEmbeddedUpdate($0) ||");
  expect(read(`${ios}SelectionPolicy/SelectionPolicyFactory.swift`)).toContain("LoaderSelectionPolicyFilterAware(config: config, embeddedUpdateId: embeddedUpdateId)");
  // the built-in code and an update compare by date
  const loader = read(`${ios}SelectionPolicy/LoaderSelectionPolicyFilterAware.swift`);
  expect(loader.match(/!isEmbedded\((newUpdate|launchedUpdate)\) &&/g)?.length).toBe(4);
  // the update kept for rolling back is one this build can run
  expect(read(`${ios}SelectionPolicy/ReaperSelectionPolicyFilterAware.swift`)).toContain("$0.runtimeVersion == launchedUpdate.runtimeVersion");
  // a build's built-in code is dated by its commit
  expect(read("utils/build/createManifestForBuildAsync.js")).toContain("process.env.EXPO_UPDATES_COMMIT_TIME");
});
