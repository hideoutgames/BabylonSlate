import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs tooling script, intentionally untyped.
import { scanText } from "../../../scripts/check-public-hygiene.mjs";

const vfsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(vfsDir, "../../..");
const editorPkg = JSON.parse(
  readFileSync(join(repoRoot, "apps/editor/package.json"), "utf8"),
) as {
  dependencies: Record<string, string>;
  scripts: Record<string, string>;
};
const podfile = readFileSync(
  join(repoRoot, "apps/editor/ios/App/Podfile"),
  "utf8",
);
const podfileLock = readFileSync(
  join(repoRoot, "apps/editor/ios/App/Podfile.lock"),
  "utf8",
);
const pbxproj = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App.xcodeproj/project.pbxproj"),
  "utf8",
);
const plist = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App/Info.plist"),
  "utf8",
);
const capacitorConfig = readFileSync(
  join(repoRoot, "apps/editor/capacitor.config.ts"),
  "utf8",
);
const iosSyncScriptPath = join(repoRoot, "apps/editor/scripts/ios-sync.mjs");
const iosSyncScript = readFileSync(iosSyncScriptPath, "utf8");
const scopedStoragePlugin = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App/BabylonSlateScopedStoragePlugin.swift"),
  "utf8",
);
const audioLifecyclePlugin = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App/BabylonSlateAudioLifecyclePlugin.swift"),
  "utf8",
);
const memoryPlugin = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App/BabylonSlateMemoryPlugin.swift"),
  "utf8",
);
const deviceStatePlugin = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App/BabylonSlateDeviceStatePlugin.swift"),
  "utf8",
);
const fileExportPlugin = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App/BabylonSlateFileExportPlugin.swift"),
  "utf8",
);
const authSessionPlugin = readFileSync(
  join(repoRoot, "apps/editor/ios/App/App/BabylonSlateAuthSessionPlugin.swift"),
  "utf8",
);

const skippedDirectories = new Set([
  "public",
  "Pods",
  "build",
  "DerivedData",
  "output",
  "xcuserdata",
]);
const textExtensions = new Set([
  ".h",
  ".lock",
  ".m",
  ".mm",
  ".pbxproj",
  ".plist",
  ".podspec",
  ".rb",
  ".swift",
  ".xml",
]);

function filesIn(directory: string): string[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (skippedDirectories.has(entry.name)) {
        return [];
      }
      return filesIn(path);
    }
    return [path];
  });
}

function isTextFile(path: string): boolean {
  return basename(path) === "Podfile" || textExtensions.has(extname(path));
}

function podNameForDependency(dependency: string): string {
  const names: Record<string, string> = {
    "@capacitor/app": "CapacitorApp",
    "@capacitor/core": "Capacitor",
    "@capacitor/filesystem": "CapacitorFilesystem",
    "@capacitor/preferences": "CapacitorPreferences",
    "@capacitor/status-bar": "CapacitorStatusBar",
  };
  return names[dependency] ?? dependency;
}

describe("Capacitor 8 iOS host", () => {
  it("includes a pod for every native Capacitor plugin", () => {
    const podNames = new Set(
      [...podfile.matchAll(/pod '([^']+)'/g)].map((match) => match[1]),
    );
    const nativeDependencies = Object.keys(editorPkg.dependencies).filter(
      (name) =>
        name.startsWith("@capacitor/") &&
        name !== "@capacitor/cli" &&
        name !== "@capacitor/ios" &&
        name !== "@capacitor/android",
    );
    expect(podfile).not.toContain("CapacitorScopedStorage");
    expect(podfileLock).not.toContain("CapacitorScopedStorage");
    for (const dependency of nativeDependencies) {
      expect(editorPkg.dependencies[dependency]).toBeDefined();
      expect(podNames).toContain(podNameForDependency(dependency));
    }
  });

  it("sets iOS 26.0 as the minimum of the app, its pods and exported games, and universal iPhone/iPad project settings", () => {
    const targets = (project: string) => [...project.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([^;]+);/g)].map((match) => match[1]);
    const gameProject = readFileSync(join(repoRoot, "apps/desktop/ios-game/HapticGame.xcodeproj/project.pbxproj"), "utf8");
    expect(targets(pbxproj)).toEqual(Array(4).fill("26.0"));
    expect(targets(gameProject)).toEqual(Array(2).fill("26.0"));
    expect(podfile.match(/^platform :ios, '([^']+)'/m)?.[1]).toBe("26.0");

    const deviceFamilies = [
      ...pbxproj.matchAll(/TARGETED_DEVICE_FAMILY = "([^"]+)";/g),
    ].map((match) => match[1]);
    expect(deviceFamilies.length).toBeGreaterThan(0);
    expect(deviceFamilies.every((family) => family === "1,2")).toBe(true);

    const requiredCapabilities = plist.match(
      /<key>UIRequiredDeviceCapabilities<\/key>\s*<array>([\s\S]*?)<\/array>/,
    )?.[1];
    expect(requiredCapabilities).toContain("<string>arm64</string>");
    expect(plist).not.toContain("armv7");
    const iphoneOrientations = plist.match(
      /<key>UISupportedInterfaceOrientations<\/key>\s*<array>([\s\S]*?)<\/array>/,
    )?.[1];
    expect(iphoneOrientations).toContain(
      "<string>UIInterfaceOrientationPortrait</string>",
    );
    expect(iphoneOrientations).toContain(
      "<string>UIInterfaceOrientationLandscapeLeft</string>",
    );
    expect(iphoneOrientations).toContain(
      "<string>UIInterfaceOrientationLandscapeRight</string>",
    );
    expect(iphoneOrientations).not.toContain("PortraitUpsideDown");

    const ipadOrientations = plist.match(
      /<key>UISupportedInterfaceOrientations~ipad<\/key>\s*<array>([\s\S]*?)<\/array>/,
    )?.[1];
    expect(ipadOrientations).toContain(
      "<string>UIInterfaceOrientationLandscapeLeft</string>",
    );
    expect(ipadOrientations).toContain(
      "<string>UIInterfaceOrientationLandscapeRight</string>",
    );
    expect(ipadOrientations).not.toContain("Portrait");
    // App Store Connect rejects a landscape-only iPad app that still allows multitasking.
    expect(plist).toMatch(/<key>UIRequiresFullScreen<\/key>\s*<true\/>/);
  });

  it("preserves the local plugin registration and clean signing configuration", () => {
    expect(existsSync(iosSyncScriptPath)).toBe(true);
    expect(iosSyncScript).toContain("packageClassList");
    expect(iosSyncScript).toMatch(
      /packageClassList\.add\("BabylonSlateSecretsPlugin"\)/,
    );
    expect(iosSyncScript).toMatch(
      /packageClassList\.add\("BabylonSlateScopedStoragePlugin"\)/,
    );
    expect(iosSyncScript).toMatch(
      /packageClassList\.add\("BabylonSlateAudioLifecyclePlugin"\)/,
    );
    expect(iosSyncScript).toMatch(
      /packageClassList\.add\("BabylonSlateMemoryPlugin"\)/,
    );
    expect(iosSyncScript).toMatch(
      /packageClassList\.add\("BabylonSlateDeviceStatePlugin"\)/,
    );
    expect(iosSyncScript).toMatch(
      /packageClassList\.add\("BabylonSlateFileExportPlugin"\)/,
    );
    expect(iosSyncScript).toMatch(
      /packageClassList\.add\("BabylonSlateAuthSessionPlugin"\)/,
    );
    expect(authSessionPlugin).toContain("ASWebAuthenticationSession");
    expect(authSessionPlugin).toContain('jsName = "BabylonSlateAuthSession"');
    expect(audioLifecyclePlugin).toContain("AVAudioSession");
    expect(audioLifecyclePlugin).toContain("interruptionNotification");
    expect(audioLifecyclePlugin).toContain("routeChangeNotification");
    expect(memoryPlugin).toContain("task_vm_info_data_t");
    expect(memoryPlugin).toContain("os_proc_available_memory");
    expect(memoryPlugin).toContain("host_statistics64");
    expect(memoryPlugin).toContain('CAPPluginMethod(name: "stats"');
    expect(editorPkg.scripts["ios:sync"]).toBe("node scripts/ios-sync.mjs");
    expect(iosSyncScript).toMatch(/"cap",\s*"sync",\s*"ios"/s);
    expect(editorPkg.scripts["ios:build"]).toContain(
      "node scripts/ios-build.mjs",
    );
    expect(pbxproj).toMatch(/BabylonSlateSecretsPlugin\.swift in Sources/);
    expect(pbxproj).toMatch(
      /BabylonSlateSecretsPlugin\.swift \*\/ = \{isa = PBXFileReference/,
    );
    expect(pbxproj).toMatch(/BabylonSlateScopedStoragePlugin\.swift in Sources/);
    expect(pbxproj).toMatch(
      /BabylonSlateScopedStoragePlugin\.swift \*\/ = \{isa = PBXFileReference/,
    );
    expect(pbxproj).toMatch(/BabylonSlateAudioLifecyclePlugin\.swift in Sources/);
    expect(pbxproj).toMatch(
      /BabylonSlateAudioLifecyclePlugin\.swift \*\/ = \{isa = PBXFileReference/,
    );
    expect(pbxproj).toMatch(/BabylonSlateMemoryPlugin\.swift in Sources/);
    expect(pbxproj).toMatch(
      /BabylonSlateMemoryPlugin\.swift \*\/ = \{isa = PBXFileReference/,
    );
    expect(pbxproj).toMatch(/BabylonSlateDeviceStatePlugin\.swift in Sources/);
    expect(pbxproj).toMatch(
      /BabylonSlateDeviceStatePlugin\.swift \*\/ = \{isa = PBXFileReference/,
    );
    expect(pbxproj).toMatch(/BabylonSlateFileExportPlugin\.swift in Sources/);
    expect(pbxproj).toMatch(
      /BabylonSlateFileExportPlugin\.swift \*\/ = \{isa = PBXFileReference/,
    );
    expect(pbxproj).toMatch(/BabylonSlateAuthSessionPlugin\.swift in Sources/);
    expect(pbxproj).toMatch(
      /BabylonSlateAuthSessionPlugin\.swift \*\/ = \{isa = PBXFileReference/,
    );
    expect(pbxproj).not.toContain("CODE_SIGN_IDENTITY");

    const generatedConfigPath = join(
      repoRoot,
      "apps/editor/ios/App/App/capacitor.config.json",
    );
    if (existsSync(generatedConfigPath)) {
      const generatedConfig = JSON.parse(
        readFileSync(generatedConfigPath, "utf8"),
      ) as { packageClassList?: string[] };
      expect(generatedConfig.packageClassList).toContain(
        "BabylonSlateSecretsPlugin",
      );
    }

    const iosFiles = filesIn(join(repoRoot, "apps/editor/ios"));
    for (const file of iosFiles) {
      if (!isTextFile(file)) {
        continue;
      }
      const text = readFileSync(file, "utf8");
      expect(scanText(file, text)).toEqual([]);
    }
  });

  // `ios:device` overrides these settings on the command line; every other build uses the project's own.
  it("builds as Haptic by default, and the development app differs only by its identity and push", () => {
    expect(plist).toContain("<string>$(HAPTIC_DISPLAY_NAME)</string>");
    const values = (name: string) => [...pbxproj.matchAll(new RegExp(`\\t${name} = (.+);`, "g"))].map((match) => match[1]);
    expect(values("HAPTIC_DISPLAY_NAME")).toEqual(["Haptic", "Haptic"]);
    expect(values("HAPTIC_BUNDLE_ID")).toEqual(["no.hideout.babylonslate", "no.hideout.babylonslate"]);
    expect(values("PRODUCT_BUNDLE_IDENTIFIER")).toEqual(['"$(HAPTIC_BUNDLE_ID)"', '"$(HAPTIC_BUNDLE_ID)"']);
    expect(values("HAPTIC_ENTITLEMENTS")).toEqual(["App/App.entitlements", "App/App.entitlements"]);
    // Two installed apps claiming haptic:// would leave the sign-in callback to chance.
    expect(plist).not.toContain("CFBundleURLTypes");
    const entitlements = (file: string) =>
      [...readFileSync(join(repoRoot, "apps/editor/ios/App/App", file), "utf8").matchAll(/<key>(.+)<\/key>/g)].map((match) => match[1]);
    expect(entitlements("App.entitlements").filter((name) => name !== "aps-environment")).toEqual(entitlements("AppDevelopment.entitlements"));
  });

  it("confines scoped-storage operations to the selected folder and surfaces revoked access", () => {
    expect(scopedStoragePlugin).toContain("case accessRevoked");
    expect(scopedStoragePlugin).toContain('"ACCESS_REVOKED"');
    expect(scopedStoragePlugin).toContain("startAccessingSecurityScopedResource()");
    expect(scopedStoragePlugin).toContain("allowRoot: Bool = false");
    expect(scopedStoragePlugin).toContain("resolvingSymlinksInPath()");
    expect(scopedStoragePlugin).toContain(
      "Array(targetComponents.prefix(rootComponents.count)) == rootComponents",
    );
  });

  // The app gives the web view a configuration of its own, so whatever Capacitor sets on its own there must be carried over.
  it("carries over everything Capacitor sets on the web view's configuration between its two hooks", () => {
    const capacitor = join(repoRoot, "apps/editor/node_modules/@capacitor/ios/Capacitor/Capacitor");
    const controller = readFileSync(join(capacitor, "CAPBridgeViewController.swift"), "utf8");
    const between = /let webConfig = webViewConfiguration\(for: configuration\)\n([\s\S]*?)let aWebView = webView\(with: \.zero, configuration: webConfig\)/.exec(controller);
    const statements = between![1]!.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("//"));
    expect(statements).toEqual([
      "webConfig.setURLSchemeHandler(assetHandler, forURLScheme: configuration.localURL.scheme ?? InstanceDescriptorDefaults.scheme)",
      "webConfig.userContentController = delegationHandler.contentController",
    ]);
    // Nor afterwards, when the web view has already copied its configuration.
    expect(controller.match(/\bwebConfig\b/g)).toHaveLength(4);
    const own = /override func webView\(with frame: CGRect[\s\S]*?\n {4}\}/.exec(scopedStoragePlugin)![0];
    expect(own).toContain("isolated.userContentController = configuration.userContentController");
    expect(own).toContain("isolated.setURLSchemeHandler(IsolatedAssetHandler(assets), forURLScheme: scheme)");
    // The handler keeps its tasks without a lock: Capacitor may answer one only within the call or on the main thread.
    const assets = readFileSync(join(capacitor, "WebViewAssetHandler.swift"), "utf8");
    expect(assets.match(/DispatchQueue[.\w]*(?:\([^)]*\))?(?:\.\w+)*|OperationQueue|\bTask\b|Thread\./g)).toEqual(["DispatchQueue.main.async"]);
  });

  // The Swift cannot be compiled here: following the link would delete the file or folder it points at.
  it("deletes a symbolic link itself, never what it points at", () => {
    for (const method of ["deleteFile", "rmdir"]) {
      expect(scopedStoragePlugin).toMatch(new RegExp(`func ${method}\\([\\s\\S]{0,200}?options: \\.forDeleting`));
    }
    const write = scopedStoragePlugin.match(/func coordinatedWrite<T>[\s\S]*?\n {4}\}/)?.[0] ?? "";
    expect(write).toContain("let followLink = !options.contains(.forDeleting)");
    expect(write).toContain("childURL(root: folder.root, path: path, followLink: followLink)");
    expect(write).toContain("confinedURL(target, root: folder.root, followLink: followLink)");
  });

  // The Swift cannot be compiled here: an unregistered method would reject on a device only.
  it("registers every scoped-storage method the TypeScript plugin interface calls", () => {
    const typescript = readFileSync(join(vfsDir, "capacitor-scoped-storage.ts"), "utf8");
    const body = typescript.match(/export interface BabylonSlateScopedStoragePlugin \{([\s\S]*?)\n\}/)?.[1];
    expect(body).toBeDefined();
    const methods = [...body!.matchAll(/^\s{2}(\w+)(\?)?\(/gm)]
      .filter((match) => match[2] !== "?")
      .map((match) => match[1])
      .sort();
    const registered = [...scopedStoragePlugin.matchAll(/CAPPluginMethod\(name: "(\w+)"/g)].map((match) => match[1]).sort();
    expect(registered).toEqual(methods);
    for (const method of methods) expect(scopedStoragePlugin).toContain(`@objc func ${method}(_ call: CAPPluginCall)`);
  });

  // The Swift cannot be compiled here; these are the wiring contracts a device would show only at runtime.
  it("serves the binary transport from a scheme handler registered before the web view exists", () => {
    const storyboard = readFileSync(join(repoRoot, "apps/editor/ios/App/App/Base.lproj/Main.storyboard"), "utf8");
    const sceneDelegate = readFileSync(join(repoRoot, "apps/editor/ios/App/App/SceneDelegate.swift"), "utf8");
    const transport = readFileSync(join(vfsDir, "native-binary-bridge.ts"), "utf8");
    expect(storyboard).toContain('customClass="BabylonSlateBridgeViewController" customModule="App"');
    expect(sceneDelegate).toContain("BabylonSlateBridgeViewController()");
    expect(scopedStoragePlugin).toMatch(
      /class BabylonSlateBridgeViewController: CAPBridgeViewController \{[\s\S]*?super\.webViewConfiguration\(for: instanceConfiguration\)[\s\S]*?setURLSchemeHandler\(BinaryStorageSchemeHandler\(\)/,
    );
    for (const header of ["X-Haptic-Revision", "X-Haptic-Total-Bytes", "X-Haptic-Actual-Bytes", "X-Haptic-Error", "BODY_MISSING"]) {
      expect(transport).toContain(`"${header}"`);
      expect(scopedStoragePlugin).toContain(`"${header}"`);
    }
    // File work runs on a bounded queue, and released folders give back their security-scoped access.
    expect(scopedStoragePlugin).toContain("queue.maxConcurrentOperationCount = 4");
    expect(scopedStoragePlugin).toMatch(/func releaseFolder[\s\S]*?stopAccessingSecurityScopedResource\(\)/);
  });

  // The Swift cannot be compiled here. UIKit sends the frame while the window appears, and only once: observing it later
  // leaves an iPad started upright with a visual viewport 0 px high, so menus open off screen.
  it("corrects the hidden keyboard's frame from before the window appears", () => {
    const sceneDelegate = readFileSync(join(repoRoot, "apps/editor/ios/App/App/SceneDelegate.swift"), "utf8");
    const connect = sceneDelegate.match(/willConnectTo session[\s\S]*?\n {4}\}/)?.[0] ?? "";
    expect(connect).toMatch(/correctHiddenKeyboardFrames\(\)[\s\S]*makeKeyAndVisible\(\)/);
    const observe = sceneDelegate.match(/func correctHiddenKeyboardFrames\(\)[\s\S]*?\n {4}\}/)?.[0] ?? "";
    expect(observe).toContain("UIResponder.keyboardWillChangeFrameNotification");
    expect(observe).toContain("UIResponder.keyboardDidChangeFrameNotification");
    // WebKit reads only frames that arrive as keyboard notifications, and must have read the wrong one first.
    expect(sceneDelegate).toMatch(
      /func keyboardFrameChanged[\s\S]*?DispatchQueue\.main\.async[\s\S]*?NotificationCenter\.default\.post\(\s*name: UIResponder\.keyboardDidChangeFrameNotification/,
    );
  });

  // The Swift cannot be compiled here: an unregistered method would reject on a device only.
  it("notes a terminated web process before Capacitor's delegate reloads the page, and keeps that delegate working", () => {
    const watch = deviceStatePlugin.match(/final class WebProcessWatch[\s\S]*?\n\}/)?.[0] ?? "";
    expect(watch).toMatch(/func webViewWebContentProcessDidTerminate[\s\S]*?WebProcessWatch\.last = [\s\S]*?next\?\.webViewWebContentProcessDidTerminate\?\(webView\)/);
    expect(watch).toContain("override func forwardingTarget(for selector: Selector!) -> Any? { next }");
    expect(scopedStoragePlugin).toMatch(/override func capacitorDidLoad\(\) \{\s*super\.capacitorDidLoad\(\)[\s\S]*?webView\.navigationDelegate = watch/);
  });

  it("registers the device state methods and sends the change event the TypeScript side listens to", () => {
    const typescript = readFileSync(join(vfsDir, "device-state-mobile.ts"), "utf8");
    expect(typescript).toContain('registerPlugin<BabylonSlateDeviceStatePlugin>("BabylonSlateDeviceState")');
    expect(deviceStatePlugin).toContain('jsName = "BabylonSlateDeviceState"');
    for (const method of ["read", "setKeepAwake", "webProcess"]) {
      expect(deviceStatePlugin).toContain(`CAPPluginMethod(name: "${method}"`);
      expect(deviceStatePlugin).toContain(`@objc func ${method}(_ call: CAPPluginCall)`);
    }
    expect(typescript).toContain('"deviceStateChanged"');
    expect(deviceStatePlugin).toContain('notifyListeners("deviceStateChanged"');
    expect(deviceStatePlugin).toContain("ProcessInfo.thermalStateDidChangeNotification");
    expect(deviceStatePlugin).toContain("NSNotification.Name.NSProcessInfoPowerStateDidChange");
  });

  it("streams Git LFS transfers over HTTPS only, following no redirect and keeping no cookie or cache", () => {
    expect(scopedStoragePlugin).toContain('url.scheme?.lowercased() == "https"');
    expect(scopedStoragePlugin).toMatch(/willPerformHTTPRedirection[\s\S]*?completionHandler\(nil\)/);
    expect(scopedStoragePlugin).toContain("URLSessionConfiguration.ephemeral");
    expect(scopedStoragePlugin).toContain("configuration.httpCookieStorage = nil");
    // Upload-from-file and download-to-file tasks: no body is ever held in memory.
    expect(scopedStoragePlugin).toContain("uploadTask(with: request, fromFile: file)");
    expect(scopedStoragePlugin).toContain("downloadTask(with: request)");
    // App storage only: a chosen folder never gets a transfer.
    expect(scopedStoragePlugin).toMatch(/func documentsFile[\s\S]*?hasPrefix\("Projects\/"\)/);
  });

  it("exports through the share sheet with an iPad popover source and a bounded temporary file", () => {
    for (const method of ["begin", "append", "finish", "discard"]) {
      expect(fileExportPlugin).toContain(`CAPPluginMethod(name: "${method}"`);
    }
    expect(fileExportPlugin).toContain("UIActivityViewController");
    expect(fileExportPlugin).toContain("popoverPresentationController");
    expect(fileExportPlugin).toContain("sourceRect");
    expect(fileExportPlugin).toContain("completionWithItemsHandler");
    expect(fileExportPlugin).toContain("removeExport(file)");
  });

  it("keeps the iOS web host assets available", () => {
    expect(capacitorConfig).toMatch(/webDir:\s*"dist"/);
    expect(capacitorConfig).toContain("coi-serviceworker.js");
    expect(
      existsSync(join(repoRoot, "apps/editor/public/coi-serviceworker.js")),
    ).toBe(true);
    expect(existsSync(join(repoRoot, "apps/editor/public/havok"))).toBe(true);
    expect(existsSync(join(repoRoot, "apps/editor/public/ktx2"))).toBe(true);
    expect(existsSync(join(repoRoot, "apps/editor/public/draco"))).toBe(true);
    expect(existsSync(join(repoRoot, "apps/editor/public/meshopt"))).toBe(true);
  });
});
