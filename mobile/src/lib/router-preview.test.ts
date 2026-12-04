// A list row's long press (components/RowMenu.tsx) is Expo Router's own context menu, the one its Link previews use,
// imported from a file the router doesn't export publicly: `expo-router/build/link/preview/native`. A router upgrade
// may move or rename it, or change its native views, and the menu would then quietly not show (its components render
// nothing when their native views are missing). This fails first, naming what moved: find the new place (or a public
// export) and point RowMenu at it. Needs mobile/'s packages installed (CI's test job does).
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const MODULE = "expo-router/build/link/preview/native";
const router = join(root, "node_modules/expo-router");
const read = (file: string) => readFileSync(join(router, file), "utf8");

test("RowMenu imports the router's preview from the place this checks", () => {
  const menu = readFileSync(join(root, "src/components/RowMenu.tsx"), "utf8");
  expect(menu).toContain(`from "${MODULE}"`);
});

test("the router still has its preview module, with the three components RowMenu uses", () => {
  const js = join(router, "build/link/preview/native.js");
  expect(existsSync(js)).toBe(true);
  expect(existsSync(join(router, "build/link/preview/native.d.ts"))).toBe(true);
  const src = read("build/link/preview/native.js");
  for (const name of ["NativeLinkPreview", "NativeLinkPreviewAction", "NativeLinkPreviewContent"]) {
    expect(src).toMatch(new RegExp(`function ${name}\\(`));
    // exported, both in the build and its types
    expect(src).toMatch(new RegExp(`get ${name} \\(\\)`));
    expect(read("build/link/preview/native.d.ts")).toContain(`export declare function ${name}(`);
  }
});

test("its components still stand for the native views they did, in the native module RowMenu needs", () => {
  const src = read("build/link/preview/native.js");
  for (const view of ["NativeLinkPreviewView", "NativeLinkPreviewContentView", "LinkPreviewNativeActionView"]) {
    expect(src).toContain(`requireNativeView)('ExpoRouterNativeLinkPreview', '${view}')`);
  }
  const swift = read("ios/LinkPreview/LinkPreviewNativeModule.swift");
  expect(swift).toContain('moduleName: String = "ExpoRouterNativeLinkPreview"');
  for (const view of ["NativeLinkPreviewView", "NativeLinkPreviewContentView", "LinkPreviewNativeActionView"]) {
    expect(swift).toContain(`View(${view}.self)`);
  }
});

test("the native views still take every prop and event RowMenu sets", () => {
  const swift = read("ios/LinkPreview/LinkPreviewNativeModule.swift");
  const props = ["previewActivationPath", "disableForceFlatten", "preferredContentSize", "title", "identifier", "icon", "destructive", "displayInline"];
  for (const p of props) expect(swift).toContain(`Prop("${p}")`);
  for (const e of ["onWillPreviewOpen", "onPreviewDidClose", "onPreviewTapped", "onSelected"]) expect(swift).toContain(`"${e}"`);
});

// RowMenu mounts a row's actions only once its menu opens; the router's view, as patched (patches/expo-router@…),
// makes the menu UIKit asks for before then wait for them. Without the patch the menu would open empty.
test("the router's preview view still waits for actions that mount as its menu opens", () => {
  const swift = read("ios/LinkPreview/LinkPreviewNativeView.swift");
  expect(swift).toContain("UIDeferredMenuElement.uncached");
  expect(swift).toContain("fillWaitingMenu()");
  const menu = readFileSync(join(root, "src/components/RowMenu.tsx"), "utf8");
  expect(menu).toContain("(open ? groups : [])");
});

// a row's actions always come: a busy moment (a page of rows rendering) can hold them up past a second, and the menu
// mustn't give up on them and open empty; nor wait for ones that mounted before UIKit asked
test("the menu waits out a busy moment for a row's actions, and takes ones already mounted at once", () => {
  const swift = read("ios/LinkPreview/LinkPreviewNativeView.swift");
  const wait = Number(swift.match(/asyncAfter\(deadline: \.now\(\) \+ (\d+(?:\.\d+)?)\) \{ fill\(\[\]\) \}/)?.[1]);
  expect(wait).toBeGreaterThanOrEqual(5);
  expect(swift).toMatch(/uncached \{ \[weak self\] done in\s*(\/\/[^\n]*\n\s*)*if let self, !self\.actions\.isEmpty/);
});
