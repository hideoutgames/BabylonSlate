import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { devInfoPlistEdits, devPackageJson } from "./desktop-dev";

describe("devPackageJson", () => {
  it("names the run apart from the installed app, so its userData folder and keychain item are its own", () => {
    const packaged = /^productName: (.+)$/m.exec(readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8"))?.[1];
    expect(packaged).toBe("Haptic");
    expect(devPackageJson()).toMatchObject({ productName: "Haptic Development", main: "host/main.cjs" });
  });
});

describe("devInfoPlistEdits", () => {
  it("renames Electron.app to Haptic under a development bundle identifier", () => {
    const electron = { CFBundleName: "Electron", CFBundleDisplayName: "Electron", CFBundleIdentifier: "com.github.Electron", CFBundleExecutable: "Electron", CFBundleIconFile: "electron.icns" };
    expect(devInfoPlistEdits(electron)).toEqual([
      ["CFBundleName", "Haptic"],
      ["CFBundleDisplayName", "Haptic"],
      ["CFBundleIdentifier", "no.hideout.babylonslate.dev"],
    ]);
  });

  it("adds a display name Electron.app lacks and leaves an already renamed bundle alone", () => {
    expect(devInfoPlistEdits({ CFBundleName: "Electron", CFBundleIdentifier: "com.github.Electron" })).toEqual([
      ["CFBundleName", "Haptic"],
      ["CFBundleDisplayName", "Haptic"],
      ["CFBundleIdentifier", "no.hideout.babylonslate.dev"],
    ]);
    expect(devInfoPlistEdits({ CFBundleName: "Haptic", CFBundleDisplayName: "Haptic", CFBundleIdentifier: "no.hideout.babylonslate.dev" })).toEqual([]);
  });
});
