import { useCallback, useEffect, useRef, useState } from "react";
import { advanceBuildNumber, exportFileStem, isErr, resolvedAppIdentity, type ProjectDocument } from "@haptic/core";
import { callMain, getElectronGameShellBridge, type EngineSettings, type SaveFileResult } from "@haptic/vfs";
import { ANDROID_ICON_SIZES, type AndroidPackageFormat } from "@haptic/exporter/native-android";
import type { IosPackageFormat } from "@haptic/exporter/native-ios";
import { opaqueAppIconPng } from "../lib/app-icon";
import { useDocumentActions } from "../context/document-context";
import { readOnlyRefusal } from "../context/play-context-hooks";
import { saveExportFile, saveZipArchive, savedFileNotice } from "../lib/file-export";
import { exportGameFailureMessage } from "../lib/export-game-failure";
import { loadDesktopShell, loadGameShellManifest, packageableDesktopTargets, type GameShellManifest, type GameShellTarget } from "../lib/game-shells";
import type { PackagingTarget } from "../lib/packaging-targets";

/** How a Linux game is delivered: a Debian package that installs it, or a folder in a ZIP. */
export type LinuxPackageFormat = "deb" | "zip";

/** Packaging run state shown by the Packaging dialog. */
export interface GameExport {
  busy: boolean;
  /** What packaging is doing now, while busy. */
  stage: string | null;
  error: string | null;
  notice: string | null;
  /** The last run's export warnings: set once the game is collected, kept if a later packaging step fails. */
  warnings: string[];
  packageTarget: (target: PackagingTarget, options?: PackageOptions) => Promise<void>;
  /** Whether the project takes no edits now (a Simulation runs), so nothing can be saved first; the error then says why. */
  refuseLocked: () => boolean;
  /** Forgets the last run's error, notice and warnings. */
  clearResult: () => void;
}

export interface PackageOptions {
  /** Save everything first; what cannot be saved stops the package, and Save Failed says why. */
  saveFirst?: boolean;
  linuxFormat?: LinuxPackageFormat;
  /** macOS: this computer's signing settings (Engine Settings > Packaging). */
  macSigning?: EngineSettings["macSigning"];
  androidFormat?: AndroidPackageFormat;
  iosFormat?: IosPackageFormat;
  /** iOS: this Mac's Apple Developer team (Engine Settings > Packaging). */
  iosSigning?: EngineSettings["iosSigning"];
}

const ANDROID_TYPES: Record<AndroidPackageFormat, string> = { apk: "application/vnd.android.package-archive", aab: "application/octet-stream" };

/** The saved web package's file name. */
export function gameArchiveName(projectName: string): string {
  return `${exportFileStem(projectName, "-Web.zip")}-Web.zip`;
}

/** The players this copy of Haptic carries, read once `active` turns on. */
export function useGameShells(active: boolean): { manifest: GameShellManifest | null; desktop: ReadonlySet<GameShellTarget> } {
  const [state, setState] = useState<{ manifest: GameShellManifest | null; desktop: ReadonlySet<GameShellTarget> } | null>(null);
  useEffect(() => {
    if (!active || state) return;
    let current = true;
    void loadGameShellManifest().then((manifest) => {
      if (current) setState({ manifest, desktop: packageableDesktopTargets(manifest) });
    });
    return () => { current = false; };
  }, [active, state]);
  return state ?? { manifest: null, desktop: new Set() };
}

const COLLECTING = "Collecting the assets the game reaches.";

/** Packages the project for a platform and saves the ZIP. */
export function useGameExport(
  openProject: ProjectDocument | null,
  options: {
    manifest: GameShellManifest | null;
    projectGuid: string | null;
    /** Writes a line to the Output Log; each export warning is written once per run. */
    log: (line: string) => void;
  },
): GameExport {
  const { exportGameArtifact, getAuthoringLock, saveAll, zipExportedGame, updateProjectSettings } = useDocumentActions();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  // The open project as it is when a package finishes, so the increment keeps settings changed meanwhile. None once
  // the editor closed: the settings of a project opened after that are not the packaged one's.
  const { projectGuid } = options;
  const latestProjectRef = useRef<{ projectDocument: ProjectDocument | null; projectGuid: string | null } | null>(null);
  useEffect(() => {
    latestProjectRef.current = { projectDocument: openProject, projectGuid };
    return () => { latestProjectRef.current = null; };
  }, [openProject, projectGuid]);

  const clearResult = useCallback(() => {
    setError(null);
    setNotice(null);
    setWarnings([]);
  }, []);

  const refuseLocked = () => {
    const authoring = getAuthoringLock();
    if (!authoring.readOnly) return false;
    clearResult();
    options.log(`Packaging did not start: ${authoring.reason}.`);
    setError(readOnlyRefusal(authoring.reason));
    return true;
  };

  const packageTarget = async (target: PackagingTarget, packageOptions: PackageOptions = {}) => {
    if (!openProject || busy || !target.available) return;
    let projectDocument = openProject;
    setBusy(true);
    clearResult();
    if (packageOptions.saveFirst) {
      setStage("Saving your changes.");
      const outcome = await saveAll("packaging").catch((cause: unknown) => {
        setError(`Your changes could not be saved, so nothing was packaged. ${exportGameFailureMessage(cause)}`);
        return null;
      });
      // These have no dialog of their own; the others say what was not saved.
      if (outcome === "authoring-locked") refuseLocked();
      if (outcome === "recovery-pending") setError("Your changes cannot be saved right now, so nothing was packaged.");
      if (outcome === "folder-missing") setError("The project's folder cannot be found, so your changes were not saved and nothing was packaged.");
      const latest = latestProjectRef.current;
      // A project closed meanwhile has nothing left to package.
      if (outcome !== "saved" || latest?.projectGuid !== projectGuid || !latest.projectDocument) {
        setBusy(false);
        setStage(null);
        return;
      }
      projectDocument = latest.projectDocument;
    }
    setStage(COLLECTING);
    const builtNumber = projectDocument.settings.appIdentity.buildNumber;
    /** Shows where the package went; a package that was kept (not a cancelled save) moves the Build Number on. */
    const delivered = (subject: string, result: SaveFileResult) => {
      setNotice(savedFileNotice(subject, result));
      if (result === "cancelled") return;
      const latest = latestProjectRef.current;
      const current = latest?.projectGuid === projectGuid ? latest.projectDocument?.settings.appIdentity : undefined;
      const next = current ? advanceBuildNumber(current, builtNumber) : null;
      if (next) updateProjectSettings({ appIdentity: next });
    };
    try {
      const result = await exportGameArtifact({ platform: target.id, projectSnapshot: projectDocument });
      if (isErr(result)) {
        setError(exportGameFailureMessage(result.error));
        return;
      }
      setWarnings(result.value.warnings);
      for (const warning of result.value.warnings) options.log(`Packaging warning: ${warning}`);
      if (target.id === "ios") {
        const bridge = getElectronGameShellBridge();
        if (!bridge?.packageIos) throw new Error("iOS games are packaged in the Haptic desktop app on a Mac.");
        const identity = resolvedAppIdentity(projectDocument.settings.appIdentity, projectDocument.metadata.name);
        const iconPng = result.value.appIcon?.get(1024);
        const format = packageOptions.iosFormat ?? "app-store";
        setStage("Building and signing with Xcode. This can take several minutes.");
        const icon = iconPng ? await opaqueAppIconPng(iconPng) : null;
        const packaged = await callMain(() => bridge.packageIos({
          game: [...result.value.files],
          name: identity.displayName,
          appId: identity.appId,
          version: projectDocument.metadata.version,
          buildNumber: identity.buildNumber,
          format,
          icon,
          teamId: packageOptions.iosSigning?.teamId ?? "",
        }));
        delivered(format === "development" ? "Development iOS game" : "iOS game", await saveExportFile(packaged.bytes, packaged.fileName, "application/octet-stream"));
        return;
      }
      if (target.id === "android") {
        const bridge = getElectronGameShellBridge();
        if (!bridge?.packageAndroid) throw new Error("Android games are packaged in the Haptic desktop app.");
        const identity = resolvedAppIdentity(projectDocument.settings.appIdentity, projectDocument.metadata.name);
        const appIcon = result.value.appIcon;
        setStage("Building with Gradle. The first build downloads Gradle and Android libraries and can take several minutes.");
        const packaged = await callMain(() => bridge.packageAndroid({
          game: [...result.value.files],
          name: identity.displayName,
          appId: identity.appId,
          version: projectDocument.metadata.version,
          buildNumber: identity.buildNumber,
          format: packageOptions.androidFormat ?? "apk",
          icon: appIcon ? ANDROID_ICON_SIZES.map((size) => [size, appIcon.get(size)!]) : null,
        }));
        const subject = packaged.debugSigned ? "Debug-signed Android game" : "Android game";
        delivered(subject, await saveExportFile(packaged.bytes, packaged.fileName, ANDROID_TYPES[packageOptions.androidFormat ?? "apk"]));
        return;
      }
      if (!target.desktopTarget) {
        const archive = await zipExportedGame(result.value);
        delivered("Game package", await saveZipArchive(archive, gameArchiveName(projectDocument.metadata.name)));
        return;
      }
      if (!options.manifest) throw new Error(`This copy of Haptic cannot package ${target.label} games.`);
      if (target.desktopTarget === "macos-arm64") {
        const bridge = getElectronGameShellBridge();
        if (!bridge) throw new Error("macOS games are packaged in the Haptic desktop app on a Mac.");
        const identity = resolvedAppIdentity(projectDocument.settings.appIdentity, projectDocument.metadata.name);
        const signing = packageOptions.macSigning ?? { identity: null, notaryProfile: "" };
        const notarize = Boolean(signing.identity && signing.notaryProfile);
        setStage(notarize ? "Signing and notarizing with Apple. This can take several minutes." : "Signing the app.");
        const appIcon = result.value.appIcon;
        const icon = appIcon ? (await import("@haptic/exporter/app-icon")).encodeIcns(appIcon) : null;
        const packaged = await callMain(() => bridge.packageMac({
          game: [...result.value.files],
          name: identity.displayName,
          appId: identity.appId,
          version: projectDocument.metadata.version,
          buildNumber: identity.buildNumber,
          gameId: options.projectGuid ?? "game",
          icon,
          identity: signing.identity,
          notaryProfile: signing.identity ? signing.notaryProfile : "",
        }));
        delivered(packaged.notarized ? "Notarized macOS game" : "macOS game", await saveZipArchive(packaged.bytes, packaged.fileName));
        return;
      }
      setStage(`Adding the ${target.label} player.`);
      const shell = await loadDesktopShell(options.manifest, target.desktopTarget);
      const identity = resolvedAppIdentity(projectDocument.settings.appIdentity, projectDocument.metadata.name);
      const input = {
        target: target.desktopTarget,
        ...shell,
        game: result.value.files,
        name: projectDocument.metadata.name,
        displayName: identity.displayName,
        version: projectDocument.metadata.version,
        gameId: options.projectGuid ?? "game",
        appId: identity.appId,
        ...(result.value.appIcon ? { icon: result.value.appIcon } : {}),
      };
      // Packaging writes hundreds of megabytes, so it runs on a worker and the editor stays responsive.
      const { packageDesktopGameInBackground } = await import("@haptic/exporter/desktop-package-client");
      if (target.desktopTarget === "linux-x64" && (packageOptions.linuxFormat ?? "deb") === "deb") {
        setStage("Writing the Linux package.");
        const packaged = await packageDesktopGameInBackground({ kind: "linux-deb", input });
        delivered("Linux package", await saveExportFile(packaged.bytes, packaged.fileName, "application/vnd.debian.binary-package"));
        return;
      }
      // Windows writes the game's details, and its App Icon, into the executable; elsewhere the window shows the export's icon.png.
      setStage(target.desktopTarget === "windows-x64" ? "Writing the game's details into the Windows executable." : `Writing the ${target.label} game.`);
      const packaged = await packageDesktopGameInBackground({ kind: target.desktopTarget === "windows-x64" ? "windows-zip" : "linux-zip", input });
      delivered(`${target.label} game`, await saveZipArchive(packaged.bytes, packaged.fileName));
    } catch (cause) {
      console.error("[editor] Packaging failed", cause);
      setError(exportGameFailureMessage(cause));
    } finally {
      setBusy(false);
      setStage(null);
    }
  };

  return { busy, stage, error, notice, warnings, packageTarget, refuseLocked, clearResult };
}
