import { expect, test } from "bun:test";
import plist from "@expo/plist";
import { IOSConfig } from "expo/config-plugins";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("prebuild embeds a WidgetKit extension with the app's version and a shared group", () => {
  const root = join(import.meta.dir, "..");
  const scratch = mkdtempSync(join(tmpdir(), "tern-widget-project-"));
  try {
    for (const file of ["app.config.ts", "package.json"]) copyFileSync(join(root, file), join(scratch, file));
    for (const dir of ["node_modules", "assets", "plugins", "modules", "updates", "widgets"]) symlinkSync(join(root, dir), join(scratch, dir));
    const result = Bun.spawnSync(["node", "node_modules/expo/bin/cli", "prebuild", "--platform", "ios", "--no-install"], {
      cwd: scratch,
      env: { ...process.env, CI: "1", EXPO_OFFLINE: "1", TERN_BUILD_NUMBER: "123", TERN_BUNDLE_ID: "test.tern" },
    });
    if (!result.success) throw new Error(result.stderr.toString());

    const project = IOSConfig.XcodeUtils.getPbxproj(scratch);
    const [, host] = IOSConfig.Target.findNativeTargetByName(project, "Tern");
    const [widgetId, widget] = IOSConfig.Target.findNativeTargetByName(project, "TernWidgetsExtension");
    const objects = project.hash.project.objects;
    const dependency = objects.PBXTargetDependency[host.dependencies[0].value];
    expect(dependency.target).toBe(widgetId);
    const copy = project.pbxCopyfilesBuildPhaseObj();
    expect(Number(copy.dstSubfolderSpec)).toBe(13);
    expect(objects.PBXBuildFile[copy.files[0].value].fileRef).toBe(widget.productReference);
    const sources = project.pbxSourcesBuildPhaseObj(widgetId).files.map(({ value }: { value: string }) => {
      const file = objects.PBXFileReference[objects.PBXBuildFile[value].fileRef];
      return IOSConfig.XcodeUtils.unquote(file.path);
    });
    expect(sources).toContain("../widgets/TernWidgets.swift");
    expect(sources).toContain("../modules/tern-widgets/ios/WidgetStore.swift");
    expect(sources).not.toContain("../modules/tern-widgets/ios/TernWidgetsModule.swift");
    const read = (file: string) => plist.parse(readFileSync(join(scratch, "ios", file), "utf8"));
    for (const target of ["Tern", "TernWidgetsExtension"]) {
      const info = read(`${target}/Info.plist`);
      expect(info.CFBundleVersion).toBe("123");
      expect(info.TernWidgetGroup).toBe("group.test.tern.widgets");
      expect(read(`${target}/${target}.entitlements`)["com.apple.security.application-groups"]).toEqual([info.TernWidgetGroup]);
    }
    expect(read("TernWidgetsExtension/Info.plist").NSExtension.NSExtensionPointIdentifier).toBe("com.apple.widgetkit-extension");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 60_000);
