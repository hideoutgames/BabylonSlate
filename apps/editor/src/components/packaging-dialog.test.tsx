import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { applyScalabilityPatch, defaultScalabilitySettings, err, normalizePixelArtSettings, ok, qualityPresetPatch, qualitySettingPatch } from "@haptic/core";
import { encodeIcns } from "@haptic/exporter/app-icon";
import { strToU8, unzipSync, zipSync } from "fflate";
import { appIconImages } from "@haptic/exporter/test-support/app-icon-images";
import { electronExe } from "@haptic/exporter/test-support/windows-executable";
import { defaultEngineSettings } from "@haptic/vfs";
import { MemoryAppSettingsStore } from "@haptic/vfs/test-support/memory-app-settings";
import { AppSettingsProvider, updateAppSettings } from "../context/app-settings-context";
import type { SaveAllOutcome } from "../context/document-context-types";
import type { GameShellManifest } from "../lib/game-shells";
import { PackagingDialog } from "./packaging-dialog";

const { exportGameArtifact, saveAll, zipExportedGame, appendLog, project, shells, lock } = vi.hoisted(() => ({
  /** Why documents take no edits, and why nothing can be saved: Play at a breakpoint is the first alone. */
  lock: { edits: null as string | null, saves: null as string | null },
  exportGameArtifact: vi.fn(),
  saveAll: vi.fn<(purpose?: string) => Promise<SaveAllOutcome>>(async () => "saved"),
  appendLog: vi.fn(),
  zipExportedGame: vi.fn(),
  project: { startupSceneGuid: "scene-main" as string | null, iconTextureGuid: null as string | null, displayName: "", pixelated: false, pixelArt: false, exportScalability: null as import("@haptic/core").ProjectSettings["exportScalability"], unsaved: {} as { dirtyDocuments?: unknown; unsavedAssets?: unknown; projectDirty?: boolean } },
  shells: { manifest: null as GameShellManifest | null, loadDesktopShell: vi.fn() },
}));

// Canvas drawing is the browser's: the preview is whatever it draws from the source.
vi.mock("../lib/app-icon", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/app-icon")>(),
  renderAppIconPreview: async (source: Blob) => source,
}));

vi.mock("../lib/game-shells", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/game-shells")>()),
  loadGameShellManifest: async () => shells.manifest,
  loadDesktopShell: shells.loadDesktopShell,
}));

vi.mock("../context/play-context", () => ({
  usePlayDiagnosticsActions: () => ({ appendLog }),
}));

/** A build that carries Windows and Linux players. */
const SHELLS: GameShellManifest = {
  electronVersion: "44.9.3",
  host: { file: "game-host.cjs", sha256: "0".repeat(64) },
  shells: [
    { target: "windows-x64", sha256: "1".repeat(64), size: 10, source: "bundled", parts: ["electron-windows-x64.zip.000"] },
    { target: "linux-x64", sha256: "2".repeat(64), size: 10, source: "bundled", parts: ["electron-linux-x64.zip.000"] },
  ],
};

vi.mock("../context/document-context", async () => {
  const { createEmptyProject } = await import("@haptic/core");
  const scene = { header: { guid: "scene-main", name: "MainMenu", type: "Scene" }, path: "assets/MainMenu.scene.hasset" };
  const icon = { header: { guid: "tex-icon", name: "T_AppIcon", type: "Texture", payload: { width: 1024, height: 1024 }, chunks: [{ id: "pixels", kind: "pixels", mime: "image/png" }] }, path: "assets/T_AppIcon.hasset" };
  const assets = new Map<string, unknown>([[scene.header.guid, scene], [icon.header.guid, icon]]);
  return (await import("../testing/document-context-mock")).documentContextMock(() => {
    const projectDocument = createEmptyProject("Harbour Run");
    projectDocument.settings.startupSceneGuid = project.startupSceneGuid;
    projectDocument.settings.appIdentity.iconTextureGuid = project.iconTextureGuid;
    projectDocument.settings.appIdentity.displayName = project.displayName;
    projectDocument.settings.alwaysPackageFolders = ["assets/Audio", "assets/Localization"];
    projectDocument.settings.exportScalability = project.exportScalability;
    if (project.pixelated) projectDocument.settings.render = { ...projectDocument.settings.render, customResolution: true, upscaling: "pixelated" };
    if (project.pixelArt) projectDocument.settings.render = { ...projectDocument.settings.render, pixelArt: normalizePixelArtSettings({ enabled: true }) };
    return {
      ...project.unsaved,
      projectDocument,
      projectGuid: "harbour-guid",
      assetRegistry: { list: () => [scene], getByGuid: (guid: string) => assets.get(guid) },
      readAssetChunk: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      exportGameArtifact,
      saveAll,
      getAuthoringLock: () => ({ readOnly: lock.edits !== null, reason: lock.edits, revision: 0 }),
      getSaveRefusal: () => lock.saves,
      zipExportedGame,
    };
  });
});

afterEach(() => {
  cleanup();
  exportGameArtifact.mockReset();
  saveAll.mockClear();
  lock.edits = lock.saves = null;
  zipExportedGame.mockReset();
  appendLog.mockReset();
  project.startupSceneGuid = "scene-main";
  project.iconTextureGuid = null;
  project.displayName = "";
  project.pixelated = false;
  project.pixelArt = false;
  project.exportScalability = null;
  project.unsaved = {};
  shells.manifest = null;
  shells.loadDesktopShell.mockReset();
  vi.restoreAllMocks();
});

async function renderDialog() {
  const onOpenProjectSettings = vi.fn();
  // The build's players are read when the dialog opens.
  await act(async () => { render(<PackagingDialog open onOpenChange={() => {}} onOpenProjectSettings={onOpenProjectSettings} />); });
  return { onOpenProjectSettings };
}

function captureDownloads(): string[] {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:game");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
  return downloads;
}

const summary = () => within(screen.getByTestId("packaging-summary"));

it("packages the project for the web and downloads the archive named after it", async () => {
  const artifact = { files: [], warnings: [] };
  exportGameArtifact.mockResolvedValue(ok(artifact));
  zipExportedGame.mockResolvedValue(new Uint8Array([1, 2, 3]));
  const downloads = captureDownloads();
  await renderDialog();
  expect(screen.getByTestId("packaging-target-web").getAttribute("aria-pressed")).toBe("true");
  expect(summary().getByText("Harbour_Run-Web.zip")).toBeTruthy();
  expect(summary().getByText("MainMenu")).toBeTruthy();
  expect(summary().getByText("2 Folders")).toBeTruthy();

  await act(async () => {
    fireEvent.click(screen.getByTestId("packaging-package"));
  });

  expect(exportGameArtifact).toHaveBeenCalledTimes(1);
  expect(exportGameArtifact.mock.calls[0]![0].projectSnapshot.metadata.name).toBe("Harbour Run");
  // The web package gets the web game's platform directives and modules.
  expect(exportGameArtifact.mock.calls[0]![0].platform).toBe("web");
  expect(zipExportedGame).toHaveBeenCalledWith(artifact);
  expect(downloads).toEqual(["Harbour_Run-Web.zip"]);
  expect(screen.getByText("Game package downloaded. Check your downloads.")).toBeTruthy();
});

it("starts clean when it opens again, except for a package that finished while it was closed", async () => {
  exportGameArtifact.mockResolvedValue(ok({ files: [], warnings: [] }));
  let finish: (archive: Uint8Array) => void = () => {};
  zipExportedGame.mockResolvedValueOnce(new Uint8Array([1])).mockImplementationOnce(() => new Promise<Uint8Array>((resolve) => { finish = resolve; }));
  captureDownloads();
  const dialog = (open: boolean) => <PackagingDialog open={open} onOpenChange={() => {}} onOpenProjectSettings={() => {}} />;
  const downloaded = () => screen.queryByText("Game package downloaded. Check your downloads.");
  const { rerender } = render(dialog(true));
  await act(async () => { fireEvent.click(await screen.findByTestId("packaging-package")); });
  expect(downloaded()).not.toBeNull();
  await act(async () => { rerender(dialog(false)); });
  await act(async () => { rerender(dialog(true)); });
  expect(downloaded()).toBeNull();

  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  await act(async () => { rerender(dialog(false)); });
  await act(async () => { finish(new Uint8Array([1])); });
  await act(async () => { rerender(dialog(true)); });
  expect(downloaded()).not.toBeNull();
});

it("lists the export's warnings after packaging and writes each to the Output Log once", async () => {
  const warnings = [
    "Model SM_Rock uses Use Complex Collision, but it has no mesh. It has no collision in the game.",
    "The game has 2400 files; packages over 2000 files load slowly on some hosts.",
  ];
  exportGameArtifact.mockResolvedValue(ok({ files: [], warnings }));
  zipExportedGame.mockResolvedValue(new Uint8Array([1]));
  captureDownloads();
  await renderDialog();
  expect(screen.queryByTestId("packaging-warnings")).toBeNull();

  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });

  const alert = within(screen.getByTestId("packaging-warnings"));
  expect(alert.getByText("2 Packaging Warnings")).toBeTruthy();
  expect(alert.getAllByRole("listitem").map((item) => item.textContent)).toEqual(warnings);
  // Packaging still finishes and saves.
  expect(screen.getByText("Game package downloaded. Check your downloads.")).toBeTruthy();
  expect(appendLog.mock.calls).toEqual(warnings.map((warning) => [`Packaging warning: ${warning}`]));

  exportGameArtifact.mockResolvedValue(ok({ files: [], warnings: [warnings[0]] }));
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  expect(within(screen.getByTestId("packaging-warnings")).getByText("1 Packaging Warning")).toBeTruthy();
  expect(appendLog).toHaveBeenCalledTimes(3);
});

it("shows the App Icon in each platform's shape, with the platform as a badge, or the platform mark without one", async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:icon");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  await renderDialog();
  expect(screen.queryByTestId("packaging-app-icon")).toBeNull();
  expect(screen.getByTestId("packaging-app-icon-name").textContent).toBe("Not Set");
  cleanup();

  project.iconTextureGuid = "tex-icon";
  await renderDialog();
  const tile = await screen.findByTestId("packaging-app-icon");
  expect(tile.querySelector("img")!.getAttribute("src")).toBe("blob:icon");
  expect(tile.querySelector("[data-shape]")!.getAttribute("data-shape")).toBe("square");
  expect(screen.getByTestId("packaging-app-icon-name").textContent).toBe("T_AppIcon");
  (globalThis as { haptic?: unknown }).haptic = { gameShell: { platform: "linux", arch: "x64", runtime: vi.fn(), packageAndroid: vi.fn(), androidSettings: vi.fn(async () => ({ java: null, sdk: null, keystore: null, alias: "", toolchain: { javaHome: "/jdk", javaVersion: 21, sdk: "/sdk", problems: [] } })) } };
  try {
    cleanup();
    await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-target-android")); });
    expect((await screen.findByTestId("packaging-app-icon")).querySelector("[data-shape]")!.getAttribute("data-shape")).toBe("android");
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

it("groups platforms into Available and Unavailable and explains an unavailable one", async () => {
  await renderDialog();
  const available = within(screen.getByRole("group", { name: "Available" }));
  const unavailable = within(screen.getByRole("group", { name: "Unavailable" }));
  expect(available.getAllByRole("button").map((button) => button.textContent)).toEqual(["Web"]);
  expect(unavailable.getAllByRole("button").map((button) => button.textContent)).toEqual(["Windows", "Linux", "macOS", "Android", "iOS"]);

  fireEvent.click(screen.getByTestId("packaging-target-android"));
  const detail = within(screen.getByTestId("packaging-detail"));
  expect(detail.getByText("Android packaging is not available on this device.")).toBeTruthy();
  fireEvent.click(screen.getByTestId("packaging-target-windows"));
  // A build without the players (development builds) says so instead.
  expect(detail.getByText("This copy of Haptic does not include the Windows player.")).toBeTruthy();
  expect(screen.queryByTestId("packaging-summary")).toBeNull();
  expect(screen.getByTestId("packaging-package").hasAttribute("disabled")).toBe(true);
  expect(screen.getByTestId("packaging-target-web").getAttribute("aria-pressed")).toBe("false");

  fireEvent.click(screen.getByTestId("packaging-target-web"));
  expect(screen.getByTestId("packaging-package").hasAttribute("disabled")).toBe(false);
});

it.each([
  [null, "Not Set", "Set a Startup Scene"],
  ["scene-deleted", "Missing", "The Startup Scene is missing or in a disabled plugin."],
])("keeps Package unavailable while the Startup Scene is %s and links to Game settings", async (guid, shown, advice) => {
  project.startupSceneGuid = guid;
  const { onOpenProjectSettings } = await renderDialog();
  expect(within(summary().getByText("Startup Scene").parentElement!).getByText(shown)).toBeTruthy();
  expect(screen.getByTestId("packaging-startup-scene").textContent).toContain(advice);
  expect(screen.getByTestId("packaging-package").hasAttribute("disabled")).toBe(true);
  fireEvent.click(within(screen.getByTestId("packaging-startup-scene")).getByRole("button", { name: "Game Settings" }));
  expect(onOpenProjectSettings).toHaveBeenCalledWith("game");
  expect(exportGameArtifact).not.toHaveBeenCalled();
});

it("explains a failed package and lets you try again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let reject!: (error: Error) => void;
  exportGameArtifact.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
  await renderDialog();
  fireEvent.click(screen.getByTestId("packaging-package"));
  expect(screen.getByTestId("packaging-package").textContent).toBe("Packaging…");
  expect(screen.getByTestId("packaging-package").hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("progressbar")).toBeTruthy();

  await act(async () => { reject(new Error("The player could not be read.")); });

  expect(screen.getByTestId("packaging-error").textContent).toBe("The player could not be read.");
  expect(screen.getByTestId("packaging-package").hasAttribute("disabled")).toBe(false);
  expect(screen.queryByRole("progressbar")).toBeNull();
});

it("opens the export settings that decide what a package includes", async () => {
  const { onOpenProjectSettings } = await renderDialog();
  fireEvent.click(screen.getByRole("button", { name: "Export Settings" }));
  expect(onOpenProjectSettings).toHaveBeenCalledWith("export");
  expect(exportGameArtifact).not.toHaveBeenCalled();
});

it("packages a Windows game from the build's player and saves it named after the project", async () => {
  shells.manifest = SHELLS;
  // A real (empty) executable: its version details are rewritten whether or not the game has an App Icon.
  const runtime = zipSync({ "electron.exe": electronExe(), "resources/default_app.asar": strToU8("sample") });
  shells.loadDesktopShell.mockResolvedValue({ runtime, host: strToU8("host();") });
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]) }));
  let saved: Blob | null = null;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => { saved = blob as Blob; return "blob:game"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
  await renderDialog();
  const available = within(screen.getByRole("group", { name: "Available" }));
  expect(available.getAllByRole("button").map((button) => button.textContent)).toEqual(["Web", "Windows", "Linux"]);

  fireEvent.click(screen.getByTestId("packaging-target-windows"));
  expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-Windows.zip");
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  // The Windows packager loads on first use.
  expect(await screen.findByText("Windows game downloaded. Check your downloads.")).toBeTruthy();

  expect(shells.loadDesktopShell).toHaveBeenCalledExactlyOnceWith(SHELLS, "windows-x64");
  // A Windows package is exported with the Windows game's platform directives and modules.
  expect(exportGameArtifact.mock.calls.at(-1)![0].platform).toBe("windows");
  expect(downloads).toEqual(["Harbour_Run-Windows.zip"]);
  // jsdom's Blob has no arrayBuffer(); FileReader reads it.
  const bytes = await new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(saved!);
  });
  const files = unzipSync(new Uint8Array(bytes));
  expect(Object.keys(files).sort()).toEqual([
    "Harbour Run/Harbour Run.exe",
    "Harbour Run/resources/app/main.cjs",
    "Harbour Run/resources/app/package.json",
    "Harbour Run/resources/game/index.html",
  ]);
  expect(JSON.parse(new TextDecoder().decode(files["Harbour Run/resources/app/package.json"]!)).hapticGameId).toBe("harbour-guid");
  expect(screen.getByText("Windows game downloaded. Check your downloads.")).toBeTruthy();
  expect(zipExportedGame).not.toHaveBeenCalled();
});

it("names a desktop game's files after the project and its window after the Display Name", async () => {
  shells.manifest = SHELLS;
  project.displayName = "Harbour: Deluxe";
  shells.loadDesktopShell.mockResolvedValue({ runtime: zipSync({ electron: strToU8("binary"), "chrome-sandbox": strToU8("sandbox") }), host: strToU8("host();") });
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]) }));
  let saved: Blob | null = null;
  const downloads = captureDownloads();
  vi.spyOn(URL, "createObjectURL").mockImplementation((value) => { saved = value as Blob; return "blob:game"; });
  await renderDialog();
  fireEvent.click(screen.getByTestId("packaging-target-linux"));
  fireEvent.click(screen.getByTestId("packaging-linux-zip"));
  expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-Linux.zip");
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  expect(await screen.findByText("Linux game downloaded. Check your downloads.")).toBeTruthy();
  expect(downloads).toEqual(["Harbour_Run-Linux.zip"]);
  const bytes = await new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(saved!);
  });
  const files = unzipSync(new Uint8Array(bytes));
  expect(JSON.parse(new TextDecoder().decode(files["Harbour Run/resources/app/package.json"]!)).productName).toBe("Harbour: Deluxe");
});

it("reports a damaged player instead of saving a package", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  shells.manifest = SHELLS;
  shells.loadDesktopShell.mockRejectedValue(new Error("The Linux player in this copy of Haptic is damaged. Reload or reinstall Haptic."));
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map() }));
  const downloads = captureDownloads();
  await renderDialog();
  fireEvent.click(screen.getByTestId("packaging-target-linux"));
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });

  expect(screen.getByTestId("packaging-error").textContent).toBe("The Linux player in this copy of Haptic is damaged. Reload or reinstall Haptic.");
  expect(downloads).toEqual([]);
});

it("packages a Linux game as a Debian package by default, or as a ZIP when chosen", async () => {
  shells.manifest = SHELLS;
  shells.loadDesktopShell.mockResolvedValue({ runtime: zipSync({ electron: strToU8("binary"), "chrome-sandbox": strToU8("sandbox") }), host: strToU8("host();") });
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]) }));
  const saved: { name: string; type: string }[] = [];
  let blob: Blob | null = null;
  vi.spyOn(URL, "createObjectURL").mockImplementation((value) => { blob = value as Blob; return "blob:game"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push({ name: this.download, type: blob!.type }); });
  await renderDialog();
  fireEvent.click(screen.getByTestId("packaging-target-linux"));
  expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-Linux.deb");
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  // The Debian packager loads on first use.
  expect(await screen.findByText("Linux package downloaded. Check your downloads.")).toBeTruthy();

  fireEvent.click(screen.getByTestId("packaging-linux-zip"));
  expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-Linux.zip");
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  expect(await screen.findByText("Linux game downloaded. Check your downloads.")).toBeTruthy();

  expect(saved).toEqual([
    { name: "Harbour_Run-Linux.deb", type: "application/vnd.debian.binary-package" },
    { name: "Harbour_Run-Linux.zip", type: "application/zip" },
  ]);
  expect(await screen.findByText("Linux game downloaded. Check your downloads.")).toBeTruthy();
});

it("packages a macOS game through the Mac desktop app with the project's identity and this Mac's signing", async () => {
  shells.manifest = { ...SHELLS, shells: [...SHELLS.shells, { target: "macos-arm64", sha256: "3".repeat(64), size: 10, source: "bundled", parts: ["electron-macos-arm64.zip.000"] }] };
  const packageMac = vi.fn(async () => ({ fileName: "Harbour_Run-macOS.zip", bytes: new Uint8Array([1, 2]), notarized: false }));
  (globalThis as { haptic?: unknown }).haptic = { gameShell: { platform: "darwin", arch: "arm64", runtime: vi.fn(), macIdentities: vi.fn(async () => []), packageMac } };
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]) }));
  const downloads = captureDownloads();
  try {
    await renderDialog();
    fireEvent.click(screen.getByTestId("packaging-target-macos"));
    expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-macOS.zip");
    // No App ID set: the placeholder is used and flagged.
    expect(screen.getByTestId("packaging-app-id").textContent).toBe("com.example.harbourrun");
    expect(screen.getByTestId("packaging-app-id-placeholder")).toBeTruthy();
    expect(screen.getByTestId("packaging-mac-signing").textContent).toBe("Ad-Hoc (This Mac Only)");
    expect(screen.getByTestId("packaging-mac-notarization").textContent).toBe("Off");

    await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });

    expect(packageMac).toHaveBeenCalledExactlyOnceWith({
      game: [["index.html", strToU8("<html>")]],
      name: "Harbour Run", appId: "com.example.harbourrun", version: "1.0.0", buildNumber: 1,
      gameId: "harbour-guid", icon: null, identity: null, notaryProfile: "",
    });
    expect(downloads).toEqual(["Harbour_Run-macOS.zip"]);
    expect(screen.getByText("macOS game downloaded. Check your downloads.")).toBeTruthy();

    // With an App Icon, the app receives it as an ICNS.
    const appIcon = appIconImages();
    exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]), appIcon }));
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
    expect(packageMac).toHaveBeenLastCalledWith(expect.objectContaining({ icon: encodeIcns(appIcon) }));
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

/** The desktop app's Android packaging, with this computer's settings and what they find. */
function androidApp(status: { keystore: string | null; alias: string; problems: string[] }) {
  const packageAndroid = vi.fn(async () => ({ fileName: "Harbour_Run-Android.aab", bytes: new Uint8Array([5]), debugSigned: status.keystore === null }));
  const androidSettings = vi.fn(async () => ({
    java: null, sdk: null, keystore: status.keystore, alias: status.alias,
    toolchain: status.problems.length ? { javaHome: null, javaVersion: null, sdk: null, problems: status.problems } : { javaHome: "/jdk", javaVersion: 21, sdk: "/sdk", problems: [] },
  }));
  (globalThis as { haptic?: unknown }).haptic = { gameShell: { platform: "linux", arch: "x64", runtime: vi.fn(), macIdentities: vi.fn(), packageMac: vi.fn(), androidSettings, packageAndroid } };
  return { packageAndroid, androidSettings };
}

it("packages an Android game in the desktop app in the chosen format, with the App Icon at the launcher sizes", async () => {
  const { packageAndroid } = androidApp({ keystore: null, alias: "", problems: [] });
  const appIcon = appIconImages();
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]), appIcon }));
  const downloads = captureDownloads();
  try {
    await renderDialog();
    expect(within(screen.getByRole("group", { name: "Available" })).getByText("Android")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-target-android")); });
    expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-Android.apk");
    expect(screen.getByTestId("packaging-android-signing").textContent).toBe("Debug Key (Testing Only)");
    expect(screen.getByTestId("packaging-android-toolchain").textContent).toBe("Java 21, Android SDK");
    fireEvent.click(screen.getByTestId("packaging-android-aab"));
    expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-Android.aab");

    await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });

    expect(exportGameArtifact.mock.calls.at(-1)![0].platform).toBe("android");
    expect(packageAndroid).toHaveBeenCalledExactlyOnceWith({
      game: [["index.html", strToU8("<html>")]],
      name: "Harbour Run", appId: "com.example.harbourrun", version: "1.0.0", buildNumber: 1, format: "aab",
      icon: [48, 72, 96, 108, 144, 192, 216, 288].map((size) => [size, appIcon.get(size)]),
    });
    expect(downloads).toEqual(["Harbour_Run-Android.aab"]);
    expect(screen.getByText("Debug-signed Android game downloaded. Check your downloads.")).toBeTruthy();
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

it.each(["android", "ios"] as const)("names the Overall Quality the game starts with, the same in the %s package as on the web", async (platform) => {
  if (platform === "android") androidApp({ keystore: null, alias: "", problems: [] });
  else iosApp();
  const store = new MemoryAppSettingsStore();
  const settings = defaultEngineSettings();
  await store.save({ ...settings, scalability: applyScalabilityPatch(settings.scalability, qualityPresetPatch("ultra")) });
  const quality = () => summary().getByText("Overall Quality").parentElement!.querySelector("dd")!.textContent;
  try {
    await act(async () => {
      render(<AppSettingsProvider store={store}><PackagingDialog open onOpenChange={() => {}} onOpenProjectSettings={vi.fn()} /></AppSettingsProvider>);
    });
    expect(quality()).toBe("Ultra");
    await act(async () => { fireEvent.click(screen.getByTestId(`packaging-target-${platform}`)); });
    expect(quality()).toBe("Ultra");

    // Groups at different levels.
    await act(async () => { await updateAppSettings((latest) => { latest.scalability = applyScalabilityPatch(latest.scalability, qualityPresetPatch("low", "water")); }); });
    expect(quality()).toBe("Custom");
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

it("warns when the Resolution Scale is below what its quality level sets by itself, naming both, and not at a level's own scale", async () => {
  const store = new MemoryAppSettingsStore();
  const dialog = () => <AppSettingsProvider store={store}><PackagingDialog open onOpenChange={() => {}} onOpenProjectSettings={vi.fn()} /></AppSettingsProvider>;
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(dialog()); });
  const warning = () => screen.queryByTestId("packaging-resolution-scale")?.textContent ?? null;
  const patch = (...patches: Parameters<typeof applyScalabilityPatch>[1][]) => act(async () => {
    await updateAppSettings((latest) => { latest.scalability = patches.reduce((settings, next) => applyScalabilityPatch(settings, next), defaultScalabilitySettings()); });
  });
  const scale = (value: number) => qualitySettingPatch("resolution", { scale: value });
  // A device nobody changed packages at Medium, whose own scale is 85%; Low's is 75%, alone or for every group.
  expect(warning()).toBeNull();
  await patch(qualityPresetPatch("low"));
  expect(warning()).toBeNull();
  await patch(qualityPresetPatch("low", "resolution"));
  expect(warning()).toBeNull();

  await patch(scale(0.4));
  expect(warning()).toContain("Resolution Scale Is 40%");
  expect(warning()).toContain("Medium Resolution Quality sets 85%");
  expect(warning()).toContain("Engine Settings > Scalability");
  // It is a warning: the game can still be packaged.
  expect((screen.getByTestId("packaging-package") as HTMLButtonElement).disabled).toBe(false);
  // Never the level's own number for a scale below it.
  await patch(scale(0.849));
  expect(warning()).toContain("Resolution Scale Is 84%");
  for (const value of [0.85, 0.95 - 0.05 - 0.05, 0.9, 1]) {
    await patch(scale(value));
    expect(warning(), String(value)).toBeNull();
  }
  // Custom keeps the level it was edited from.
  await patch(qualityPresetPatch("high"), scale(0.9));
  expect(warning()).toContain("Resolution Scale Is 90%");
  expect(warning()).toContain("High Resolution Quality sets 100%");
  // Pixelated Upscaling draws in full whatever the scale.
  project.pixelated = true;
  await act(async () => { view.rerender(dialog()); });
  expect(warning()).toBeNull();
  // So does Pixel Art, whose picture the scale does not size: nothing looks softer.
  project.pixelated = false;
  await act(async () => { view.rerender(dialog()); });
  expect(warning()).toContain("Resolution Scale Is 90%");
  project.pixelArt = true;
  await act(async () => { view.rerender(dialog()); });
  expect(warning()).toBeNull();
});

it("says which part of the packaged Scalability is this device's and which the project's own, and warns where to change it", async () => {
  const row = (label: string) => summary().queryByText(label)?.parentElement!.querySelector("dd")!.textContent;
  const rows = () => [row("Scalability From"), row("Follows This Device"), row("Overall Quality")];
  const warning = () => screen.queryByTestId("packaging-resolution-scale")?.textContent;
  const ultra = applyScalabilityPatch(applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("ultra")), qualitySettingPatch("resolution", { scale: 0.6 }));
  await renderDialog();
  expect(rows()).toEqual(["This Device", undefined, "Medium"]);
  expect(warning()).toBeUndefined();
  cleanup();

  // Only its Resolution: against the project's level, not this device's Medium.
  project.exportScalability = { quality: { resolution: ultra.quality.resolution } };
  await renderDialog();
  expect(rows()).toEqual(["Project Override", "Shadows, Textures, Materials, Geometry, Water, Post-Processing, Lighting", "Custom"]);
  expect(warning()).toContain("Resolution Scale Is 60%");
  expect(warning()).toContain("Ultra Resolution Quality sets 100%");
  expect(warning()).toContain("Project Settings > Export > Packaged Scalability");
  cleanup();

  project.exportScalability = applyScalabilityPatch(ultra, qualityPresetPatch("high"));
  await renderDialog();
  expect(rows()).toEqual(["Project Override", undefined, "High"]);
  expect(warning()).toBeUndefined();
});

it("asks before it packages unsaved changes, for every platform: Save & Package saves everything first, Cancel packages nothing", async () => {
  shells.manifest = SHELLS;
  project.unsaved = {
    dirtyDocuments: [{ ref: { label: "MainMenu", path: "assets/MainMenu.scene.hasset" } }],
    unsavedAssets: [{ path: "assets/Door.class.hasset", label: "Door" }],
    projectDirty: true,
  };
  exportGameArtifact.mockResolvedValue(err("stop here"));
  await renderDialog();
  const question = () => screen.queryByTestId("play-unsaved-dialog");
  const press = (id: string) => act(async () => { fireEvent.click(screen.getByTestId(id)); });
  for (const target of ["web", "windows", "linux"]) {
    saveAll.mockClear();
    exportGameArtifact.mockClear();
    await press(`packaging-target-${target}`);
    await press("packaging-package");
    expect(question()!.textContent).toContain("Packaging uses the saved project. Save your changes before packaging?");
    expect(screen.getByTestId("play-unsaved-names").textContent).toBe("MainMenu, Door, Project Settings");
    expect(within(question()!).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Save & Package"]);
    await press("play-unsaved-cancel");
    await waitFor(() => expect(question()).toBeNull());
    expect([saveAll.mock.calls.length, exportGameArtifact.mock.calls.length]).toEqual([0, 0]);

    await press("packaging-package");
    let saved: (outcome: SaveAllOutcome) => void = () => {};
    saveAll.mockImplementationOnce(() => new Promise((resolve) => { saved = resolve; }));
    await press("play-unsaved-save");
    await waitFor(() => expect(question()).toBeNull());
    expect(saveAll).toHaveBeenCalledExactlyOnceWith("packaging");
    expect(screen.getByText("Packaging… Saving your changes.")).toBeTruthy();
    expect(exportGameArtifact).not.toHaveBeenCalled();
    await act(async () => { saved("saved"); });
    expect(exportGameArtifact.mock.calls.map(([options]) => options.platform)).toEqual([target]);
  }
});

it.each(["locked", "assets-failed"] as const)("packages nothing when saving ends %s, which Save Failed explains", async (outcome) => {
  project.unsaved = { projectDirty: true };
  saveAll.mockResolvedValueOnce(outcome);
  await renderDialog();
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  await act(async () => { fireEvent.click(screen.getByTestId("play-unsaved-save")); });
  expect(saveAll).toHaveBeenCalledOnce();
  expect(exportGameArtifact).not.toHaveBeenCalled();
  expect((screen.getByTestId("packaging-package") as HTMLButtonElement).disabled).toBe(false);
});

it("says why, as a Preview Build does, when the project takes no edits and so cannot be saved first, such as in a Simulation", async () => {
  project.unsaved = { projectDirty: true };
  lock.edits = lock.saves = "Read-only during Simulation Play";
  await renderDialog();
  const press = () => act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  await press();
  const reason = "Read-only during Simulation Play. Press it again once the documents can be edited.";
  expect(screen.getByTestId("packaging-error").textContent).toBe(reason);
  expect(screen.queryByTestId("play-unsaved-dialog")).toBeNull();
  expect(appendLog).toHaveBeenCalledWith("Packaging did not start: Read-only during Simulation Play.");

  // The lock that comes while the question is open is named too.
  lock.edits = lock.saves = null;
  await press();
  lock.edits = lock.saves = "Read-only during Simulation Play";
  saveAll.mockResolvedValueOnce("authoring-locked");
  await act(async () => { fireEvent.click(screen.getByTestId("play-unsaved-save")); });
  expect(screen.getByTestId("packaging-error").textContent).toBe(reason);
  expect(exportGameArtifact).not.toHaveBeenCalled();
});

it("says so when another operation alone holds the project's files", async () => {
  project.unsaved = { projectDirty: true };
  saveAll.mockResolvedValueOnce("authoring-locked");
  await renderDialog();
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  await act(async () => { fireEvent.click(screen.getByTestId("play-unsaved-save")); });
  expect(screen.getByTestId("packaging-error").textContent).toBe("Your changes cannot be saved right now, so nothing was packaged.");
});

it("asks and saves while Play is stopped at a breakpoint, when documents take no edits but Save All works", async () => {
  project.unsaved = { projectDirty: true };
  lock.edits = "Read-only while Play is stopped";
  exportGameArtifact.mockResolvedValue(err("stop here"));
  await renderDialog();
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  await act(async () => { fireEvent.click(screen.getByTestId("play-unsaved-save")); });
  expect(saveAll).toHaveBeenCalledOnce();
  expect(exportGameArtifact).toHaveBeenCalledOnce();
});

it("packages a saved project while it takes no edits", async () => {
  lock.edits = lock.saves = "Read-only during Simulation Play";
  exportGameArtifact.mockResolvedValue(err("stop here"));
  await renderDialog();
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  expect(exportGameArtifact).toHaveBeenCalledOnce();
});

it("says in the window that the project's folder is missing", async () => {
  project.unsaved = { projectDirty: true };
  saveAll.mockResolvedValueOnce("folder-missing");
  await renderDialog();
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  await act(async () => { fireEvent.click(screen.getByTestId("play-unsaved-save")); });
  expect(screen.getByTestId("packaging-error").textContent).toBe("The project's folder cannot be found, so your changes were not saved and nothing was packaged.");
});

it("shows in the window why a save failed, and packages nothing", async () => {
  project.unsaved = { projectDirty: true };
  saveAll.mockRejectedValueOnce(new Error("There is not enough storage space on this device."));
  await renderDialog();
  await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
  await act(async () => { fireEvent.click(screen.getByTestId("play-unsaved-save")); });
  expect(screen.getByTestId("packaging-error").textContent).toContain("Your changes could not be saved, so nothing was packaged. There is not enough storage space on this device.");
  expect(exportGameArtifact).not.toHaveBeenCalled();
});

it("sends a lowered Resolution Scale that follows this device to Engine Settings, though the project sets other groups", async () => {
  project.exportScalability = { shadows: defaultScalabilitySettings().shadows };
  await renderDialog();
  await act(async () => { await updateAppSettings((latest) => { latest.scalability = applyScalabilityPatch(defaultScalabilitySettings(), qualitySettingPatch("resolution", { scale: 0.4 })); }); });
  expect(screen.getByTestId("packaging-resolution-scale").textContent).toContain("Change it in Engine Settings > Scalability");
});

it("keeps Android packaging off until the build tools are found, and names the signing key", async () => {
  androidApp({ keystore: "/keys/release.jks", alias: "upload", problems: ["No JDK found. Install Android Studio, or choose the JDK in Engine Settings > Packaging."] });
  try {
    await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-target-android")); });
    expect(screen.getByTestId("packaging-android-signing").textContent).toBe("upload");
    expect(screen.getByTestId("packaging-android-toolchain").textContent).toBe("Not Found");
    expect(screen.getByTestId("packaging-android-problems").textContent).toContain("No JDK found.");
    expect((screen.getByTestId("packaging-package") as HTMLButtonElement).disabled).toBe(true);
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

/** The desktop app on a Mac with Xcode ready (or not) and iOS packaging recorded. */
function iosApp(problems: string[] = []) {
  const packageIos = vi.fn(async () => ({ fileName: "Harbour_Run-iOS-Development.ipa", bytes: new Uint8Array([6]) }));
  (globalThis as { haptic?: unknown }).haptic = { gameShell: { platform: "darwin", arch: "arm64", runtime: vi.fn(), macIdentities: vi.fn(async () => []),
    packageMac: vi.fn(), androidSettings: vi.fn(async () => ({ java: null, sdk: null, keystore: null, alias: "", toolchain: { javaHome: null, javaVersion: null, sdk: null, problems: [] } })),
    packageAndroid: vi.fn(), iosToolchain: vi.fn(async () => ({ version: problems.length ? null : "26.6", problems })), packageIos } };
  return { packageIos };
}

it("packages an iOS game on a Mac with this Mac's team, and asks for an App Icon before an App Store package", async () => {
  const { packageIos } = iosApp();
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]) }));
  const store = new MemoryAppSettingsStore();
  await store.save({ ...defaultEngineSettings(), iosSigning: { teamId: "ABCDE12345" } });
  const downloads = captureDownloads();
  try {
    await act(async () => {
      render(<AppSettingsProvider store={store}><PackagingDialog open onOpenChange={() => {}} onOpenProjectSettings={vi.fn()} /></AppSettingsProvider>);
    });
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-target-ios")); });
    expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-iOS.ipa");
    expect(screen.getByTestId("packaging-ios-team").textContent).toBe("ABCDE12345");
    expect(screen.getByTestId("packaging-ios-xcode").textContent).toBe("26.6");
    // The project has no App Icon, which the App Store requires.
    expect(screen.getByTestId("packaging-ios-icon-missing")).toBeTruthy();
    expect(screen.getByTestId("packaging-app-icon-name").textContent).toBe("Not Set");
    expect(screen.getByTestId("packaging-app-icon-name").className).toContain("text-(--warning)");
    expect((screen.getByTestId("packaging-package") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByTestId("packaging-ios-development"));
    expect(screen.getByTestId("packaging-output").textContent).toBe("Harbour_Run-iOS-Development.ipa");
    expect(screen.queryByTestId("packaging-ios-icon-missing")).toBeNull();
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });

    expect(exportGameArtifact.mock.calls.at(-1)![0].platform).toBe("ios");
    expect(packageIos).toHaveBeenCalledExactlyOnceWith({
      game: [["index.html", strToU8("<html>")]],
      name: "Harbour Run", appId: "com.example.harbourrun", version: "1.0.0", buildNumber: 1,
      format: "development", icon: null, teamId: "ABCDE12345",
    });
    expect(downloads).toEqual(["Harbour_Run-iOS-Development.ipa"]);
    expect(screen.getByText("Development iOS game downloaded. Check your downloads.")).toBeTruthy();
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

/** The desktop app on a Mac where the main process refuses `call`; the page gets only Electron's text for it. */
function refusingApp(call: string, channel: string, reason: string) {
  const ready = { java: null, sdk: null, keystore: null, alias: "", toolchain: { javaHome: "/jdk", javaVersion: 21, sdk: "/sdk", problems: [] } };
  (globalThis as { haptic?: unknown }).haptic = { gameShell: { platform: "darwin", arch: "arm64", runtime: vi.fn(), macIdentities: vi.fn(async () => []),
    packageMac: vi.fn(), packageAndroid: vi.fn(), packageIos: vi.fn(), androidSettings: vi.fn(async () => ready), iosToolchain: vi.fn(async () => ({ version: "26.6", problems: [] })),
    [call]: vi.fn(async () => { throw new Error(`Error invoking remote method '${channel}': Error: ${reason}`); }) } };
}

it.each([
  ["macos", "packageMac", "game-shell:package-mac"],
  ["android", "packageAndroid", "game-shell:package-android"],
  ["ios", "packageIos", "game-shell:package-ios"],
])("explains a failed %s package in the desktop app's own words", async (target, call, channel) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  shells.manifest = { ...SHELLS, shells: [...SHELLS.shells, { target: "macos-arm64", sha256: "3".repeat(64), size: 10, source: "bundled", parts: ["electron-macos-arm64.zip.000"] }] };
  refusingApp(call, channel, "The signing key was refused.");
  exportGameArtifact.mockResolvedValue(ok({ warnings: [], files: new Map([["index.html", strToU8("<html>")]]) }));
  const store = new MemoryAppSettingsStore();
  await store.save({ ...defaultEngineSettings(), iosSigning: { teamId: "ABCDE12345" } });
  try {
    await act(async () => {
      render(<AppSettingsProvider store={store}><PackagingDialog open onOpenChange={() => {}} onOpenProjectSettings={vi.fn()} /></AppSettingsProvider>);
    });
    await act(async () => { fireEvent.click(screen.getByTestId(`packaging-target-${target}`)); });
    if (target === "ios") fireEvent.click(screen.getByTestId("packaging-ios-development"));
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-package")); });
    expect(screen.getByTestId("packaging-error").textContent).toBe("The signing key was refused.");
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

it.each([
  ["android", "androidSettings", "game-shell:android-settings", "Set Up Android Build Tools"],
  ["ios", "iosToolchain", "game-shell:ios-toolchain", "Set Up Xcode"],
])("says why the %s build tools could not be read in the desktop app's own words", async (target, call, channel, title) => {
  refusingApp(call, channel, "The settings file is locked.");
  try {
    await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId(`packaging-target-${target}`)); });
    expect(screen.getByTestId(`packaging-${target}-problems`).textContent).toBe(`${title}The settings file is locked.`);
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

it("keeps iOS packaging off without a team or a ready Xcode, and offers iOS only on a Mac", async () => {
  iosApp(["Install Xcode from the App Store and open it once to finish setting it up."]);
  try {
    await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId("packaging-target-ios")); });
    expect(screen.getByTestId("packaging-ios-team").textContent).toBe("Not Set");
    expect(screen.getByTestId("packaging-ios-team-missing")).toBeTruthy();
    expect(screen.getByTestId("packaging-ios-problems").textContent).toContain("Install Xcode");
    expect((screen.getByTestId("packaging-package") as HTMLButtonElement).disabled).toBe(true);
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
  cleanup();
  androidApp({ keystore: null, alias: "", problems: [] });
  try {
    await renderDialog();
    expect(within(screen.getByRole("group", { name: "Unavailable" })).getByText("iOS")).toBeTruthy();
  } finally {
    delete (globalThis as { haptic?: unknown }).haptic;
  }
});

