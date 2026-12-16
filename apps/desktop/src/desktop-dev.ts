/**
 * Pure parts of the development launcher (`scripts/dev.mjs`), which runs the
 * host from source as Haptic. Kept to erasable TypeScript: Node runs this file
 * directly.
 */

/** The development bundle's identifier: never the installed app's (`no.hideout.babylonslate`). */
export const DEV_BUNDLE_ID = "no.hideout.babylonslate.dev";

/**
 * The run directory's `package.json`. Electron derives an unpackaged run's `userData` folder
 * (`<appData>/Haptic Development`) and its macOS Safe Storage keychain item from `productName`, so a development
 * run never shares projects, settings, secrets or the keychain item with an installed Haptic; the host still
 * shows the name Haptic (`hostIdentity`).
 */
export function devPackageJson(): Record<string, string> {
  return { name: "haptic-development", productName: "Haptic Development", version: "0.0.0-dev", main: "host/main.cjs" };
}

/**
 * The `Info.plist` values to change in a copy of `Electron.app` so macOS shows
 * the run as Haptic (menu-bar title, Dock tooltip, About): `[key, value]` pairs
 * for `plutil -replace <key> -string <value>`, only those that differ.
 */
export function devInfoPlistEdits(info: Record<string, unknown>): [string, string][] {
  const wanted: [string, string][] = [
    ["CFBundleName", "Haptic"],
    ["CFBundleDisplayName", "Haptic"],
    ["CFBundleIdentifier", DEV_BUNDLE_ID],
  ];
  return wanted.filter(([key, value]) => info[key] !== value);
}
