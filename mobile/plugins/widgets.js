const { IOSConfig, withXcodeProject } = require("expo/config-plugins");
const plist = require("@expo/plist").default;
const { mkdirSync, readdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const name = "TernWidgetsExtension";
const groups = "com.apple.security.application-groups";

function addExtension(project, root) {
  const objects = project.hash.project.objects;
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};
  const { uuid, pbxNativeTarget } = project.addTarget(name, "app_extension");
  const sources = readdirSync(join(root, "widgets")).filter((file) => file.endsWith(".swift")).map((file) => `../widgets/${file}`);
  sources.push("../modules/tern-widgets/ios/WidgetStore.swift");
  const resources = ["../widgets/Assets.xcassets"];
  project.addBuildPhase(sources, "PBXSourcesBuildPhase", "Sources", uuid);
  project.addBuildPhase(resources, "PBXResourcesBuildPhase", "Resources", uuid);
  const group = project.addPbxGroup([...sources, ...resources], name, '""');
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
  for (const id of [pbxNativeTarget.productReference, ...group.pbxGroup.children.map((file) => file.value)]) {
    const ref = objects.PBXFileReference[id];
    for (const key of Object.keys(ref)) if (ref[key] === undefined) delete ref[key];
  }
  return pbxNativeTarget;
}

module.exports = (config) => {
  const bundle = `${config.ios.bundleIdentifier}.widgets`;
  const group = `group.${bundle}`;
  config.ios.entitlements = { ...config.ios.entitlements, [groups]: [group] };
  config.ios.infoPlist = { ...config.ios.infoPlist, TernWidgetGroup: group };

  return withXcodeProject(config, (mod) => {
    const root = join(mod.modRequest.platformProjectRoot, name);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, `${name}.entitlements`), plist.build({ [groups]: [group] }));
    writeFileSync(join(root, "Info.plist"), plist.build({
      CFBundleDisplayName: "Tern",
      CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
      CFBundleExecutable: "$(EXECUTABLE_NAME)",
      CFBundleName: "$(PRODUCT_NAME)",
      CFBundlePackageType: "XPC!",
      CFBundleShortVersionString: mod.version,
      CFBundleVersion: mod.ios.buildNumber,
      NSExtension: { NSExtensionPointIdentifier: "com.apple.widgetkit-extension" },
      TernWidgetGroup: group,
    }));

    const project = mod.modResults;
    const existing = IOSConfig.Target.getNativeTargets(project).find(([, target]) => IOSConfig.XcodeUtils.unquote(target.name) === name);
    const target = existing?.[1] ?? addExtension(project, mod.modRequest.projectRoot);
    for (const [, configuration] of IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, target.buildConfigurationList)) {
      Object.assign(configuration.buildSettings, {
        APPLICATION_EXTENSION_API_ONLY: "YES",
        CODE_SIGN_ENTITLEMENTS: `${name}/${name}.entitlements`,
        CODE_SIGN_STYLE: "Automatic",
        DEVELOPMENT_TEAM: mod.ios.appleTeamId,
        INFOPLIST_FILE: `${name}/Info.plist`,
        IPHONEOS_DEPLOYMENT_TARGET: "17.0",
        PRODUCT_BUNDLE_IDENTIFIER: bundle,
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY: "1",
      });
    }
    return mod;
  });
};
