import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, TriangleAlertIcon } from "lucide-react";
import { defaultExportPreset, overallQualityLabel, packagedScalability, pixelatedUpscaling, QUALITY_GROUPS, resolveRenderingQuality } from "@haptic/core";
import { resolvedAppIdentity } from "@haptic/core";
import { desktopGameNames, macGameNames } from "@haptic/exporter/native-desktop";
import { androidGameFileName, type AndroidPackageFormat } from "@haptic/exporter/native-android";
import { iosGameFileName, type IosPackageFormat } from "@haptic/exporter/native-ios";
import { callMain, getElectronGameShellBridge } from "@haptic/vfs";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import { Progress } from "@haptic/ui/components/progress";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import { useAppSettings } from "../context/app-settings-context";
import { usePlayDiagnosticsActions } from "../context/play-context";
import { useProjectState, useRegistryState, useSaveState } from "../context/document-context";
import { useAndroidPackaging } from "../lib/android-packaging";
import { startupSceneAdvice } from "../lib/startup-scene-advice";
import { groupsFollowingDevice, loweredResolutionScale, qualityGroupList, qualityLevelName } from "../lib/device-render-settings";
import { unsavedWorkLabels } from "../lib/dirty-document-prompts";
import { packagingTargets, type PackagingTarget } from "../lib/packaging-targets";
import { AppIconImage, appIconShape, useAppIconPreviewUrl } from "./app-icon-preview";
import { PLATFORM_MARKS } from "./platform-marks";
import { PlayUnsavedDialog } from "./play-unsaved-dialog";
import { gameArchiveName, useGameExport, useGameShells, type LinuxPackageFormat } from "./use-game-export";

function targetGroups(targets: readonly PackagingTarget[]) {
  return [
    { id: "available", label: "Available", targets: targets.filter((entry) => entry.available) },
    { id: "unavailable", label: "Unavailable", targets: targets.filter((entry) => !entry.available) },
  ].filter((group) => group.targets.length > 0);
}

/** Why a platform cannot be packaged here: a desktop player this copy of Haptic does not carry, or one not offered on this device. */
function unavailableReason(target: PackagingTarget): string {
  return target.desktopTarget
    ? `This copy of Haptic does not include the ${target.label} player.`
    : `${target.label} packaging is not available on this device.`;
}

function PlatformMark({ target, className }: { target: PackagingTarget; className?: string }) {
  const { Mark, color } = PLATFORM_MARKS[target.id];
  // An empty title keeps the mark decorative: SiHtml5 otherwise adds an "HTML5" title to the label and a tooltip.
  return <Mark aria-hidden title="" className={cn("shrink-0", target.available ? color : "text-muted-foreground", className)} />;
}

/** This Mac's Xcode version, or why iOS games cannot be built here; read when `active` turns on. */
function useXcode(active: boolean): { version: string | null; problems: string[] } | null {
  const [xcode, setXcode] = useState<{ version: string | null; problems: string[] } | null>(null);
  useEffect(() => {
    const bridge = getElectronGameShellBridge();
    if (!active || !bridge?.iosToolchain) return;
    let current = true;
    void callMain(() => bridge.iosToolchain()).then(
      (found) => { if (current) setXcode(found); },
      (error: unknown) => { if (current) setXcode({ version: null, problems: [error instanceof Error ? error.message : String(error)] }); },
    );
    return () => { current = false; };
  }, [active]);
  return xcode;
}

function folderCount(count: number): string {
  if (count === 0) return "None";
  return count === 1 ? "1 Folder" : `${count} Folders`;
}

/**
 * Settings → Packaging: a platform list grouped into Available and Unavailable
 * beside the selected platform's details and what its package will contain.
 * What a package includes is set in Project Settings → Export.
 */
export function PackagingDialog({
  open,
  onOpenChange,
  onOpenProjectSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens Project Settings at a category: Export for packaging options, Game for the Startup Scene. */
  onOpenProjectSettings: (categoryId: "export" | "game") => void;
}) {
  const { projectDocument } = useProjectState();
  const { assetRegistry, projectGuid } = useRegistryState();
  const shells = useGameShells(open);
  const bridge = getElectronGameShellBridge();
  const androidAvailable = Boolean(bridge?.packageAndroid);
  const iosAvailable = bridge?.platform === "darwin" && Boolean(bridge.packageIos);
  const targets = useMemo(() => packagingTargets(shells.desktop, { android: androidAvailable, ios: iosAvailable }),
    [shells.desktop, androidAvailable, iosAvailable]);
  const groups = useMemo(() => targetGroups(targets), [targets]);
  const { appendLog } = usePlayDiagnosticsActions();
  const { busy, stage, error, notice, warnings, packageTarget, refuseLocked, clearResult } = useGameExport(projectDocument, { manifest: shells.manifest, projectGuid, log: appendLog });
  // A result shown when the dialog closed is over: the next opening starts clean. One that came while it was closed is new.
  const seenRef = useRef(false);
  const busyRef = useRef(busy);
  useLayoutEffect(() => { busyRef.current = busy; });
  useLayoutEffect(() => {
    if (!open) return;
    if (seenRef.current) clearResult();
    return () => { seenRef.current = !busyRef.current; };
  }, [clearResult, open]);
  const [targetId, setTargetId] = useState<PackagingTarget["id"]>("web");
  const [linuxFormat, setLinuxFormat] = useState<LinuxPackageFormat>("deb");
  const [androidFormat, setAndroidFormat] = useState<AndroidPackageFormat>("apk");
  const [iosFormat, setIosFormat] = useState<IosPackageFormat>("app-store");
  const target = targets.find((entry) => entry.id === targetId) ?? targets[0]!;
  const android = useAndroidPackaging(open && target.id === "android" && target.available);
  const androidProblems = [...(android.status?.toolchain.problems ?? []), ...(android.error ? [android.error] : [])];
  const androidReady = android.status !== null && androidProblems.length === 0;
  // The package is made from the saved project, so unsaved work is asked about first.
  const unsaved = unsavedWorkLabels(useSaveState());
  const [asking, setAsking] = useState(false);
  const startPackaging = (saveFirst: boolean) => void packageTarget(target, { saveFirst, linuxFormat, macSigning, androidFormat, iosFormat, iosSigning });
  const settings = projectDocument?.settings;
  const projectName = projectDocument?.metadata.name ?? "";
  const { macSigning, scalability } = useAppSettings().settings;
  // What the game starts with on every device: the groups the project sets, and this device's others.
  const following = groupsFollowingDevice(settings?.exportScalability);
  const packaged = packagedScalability(settings?.exportScalability, scalability);
  const quality = overallQualityLabel(resolveRenderingQuality(packaged));
  // Neither Pixelated Upscaling nor Pixel Art draws a softer picture at a lower scale.
  const lowered = loweredResolutionScale(packaged, pixelatedUpscaling(settings?.render) || settings?.render.pixelArt?.enabled === true);
  const appIdentity = settings ? resolvedAppIdentity(settings.appIdentity, projectName) : null;
  const placeholderAppId = !settings?.appIdentity.appId;
  const startupGuid = settings?.startupSceneGuid ?? null;
  const startupScene = startupGuid ? assetRegistry?.getByGuid(startupGuid) : undefined;
  const bundleDebugger = (settings?.exportPresets[0] ?? defaultExportPreset()).bundleDebugger;
  const xcode = useXcode(open && target.id === "ios" && target.available);
  const iosSigning = useAppSettings().settings.iosSigning;
  const iconGuid = settings?.appIdentity.iconTextureGuid ?? null;
  const iconAsset = iconGuid ? assetRegistry?.getByGuid(iconGuid) : undefined;
  const iconUrl = useAppIconPreviewUrl(open ? iconGuid : null);
  const missingIosIcon = iosFormat === "app-store" && !iconGuid;
  const iosReady = xcode !== null && xcode.problems.length === 0 && Boolean(iosSigning.teamId) && !missingIosIcon;
  const canPackage = target.available && Boolean(projectDocument) && Boolean(startupScene) && !busy
    && (target.id !== "android" || androidReady) && (target.id !== "ios" || iosReady);

  const appIconRow = (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <dt className="text-muted-foreground">App Icon</dt>
      <dd className={cn("flex min-w-0 items-center gap-1.5 font-medium", (missingIosIcon || (iconGuid && !iconAsset)) && "text-(--warning)")} data-testid="packaging-app-icon-name">
        {iconUrl ? <AppIconImage url={iconUrl} shape={appIconShape(target.id)} className={cn("size-4", appIconShape(target.id) === "square" && "rounded-[3px]")} /> : null}
        <span className="truncate">{!iconGuid ? "Not Set" : iconAsset ? iconAsset.header.name : "Missing"}</span>
      </dd>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" bodyClassName="flex flex-col gap-0 p-0" data-testid="packaging-dialog">
        <DialogHeader className="px-4 pt-4 pb-3">
          <DialogTitle>Packaging</DialogTitle>
          <DialogDescription>Build a playable copy of {projectName}.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-72 grid-cols-[11.5rem_minmax(0,1fr)] border-y max-sm:grid-cols-1">
          <nav aria-label="Platforms" className="flex flex-col gap-3 border-r bg-sidebar p-2 max-sm:border-r-0 max-sm:border-b">
            {groups.map((group) => (
              <div key={group.id} className="flex flex-col gap-0.5">
                <p id={`packaging-group-${group.id}`} className="px-2 pt-1 text-xs font-medium text-muted-foreground">
                  {group.label}
                </p>
                <ToggleGroup
                  orientation="vertical"
                  className="w-full"
                  aria-labelledby={`packaging-group-${group.id}`}
                  value={group.targets.some((entry) => entry.id === target.id) ? [target.id] : []}
                  onValueChange={(value) => {
                    const next = targets.find((entry) => entry.id === value[0]);
                    if (next) setTargetId(next.id);
                  }}
                >
                  {group.targets.map((entry) => (
                    <ToggleGroupItem
                      key={entry.id}
                      value={entry.id}
                      disabled={busy}
                      className={cn("w-full justify-start gap-2.5 px-2", !entry.available && "text-muted-foreground")}
                      data-testid={`packaging-target-${entry.id}`}
                    >
                      <PlatformMark target={entry} className="size-4" />
                      {entry.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            ))}
          </nav>
          <div className="flex min-w-0 flex-col gap-3 p-4" data-testid="packaging-detail">
            <div className="flex items-center gap-3">
              {target.available && iconUrl ? (
                <span className="relative shrink-0" data-testid="packaging-app-icon">
                  <AppIconImage url={iconUrl} shape={appIconShape(target.id)} className={cn("size-12", appIconShape(target.id) === "square" && "rounded-[10px]")} />
                  <span className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-md border bg-popover">
                    <PlatformMark target={target} className="size-3" />
                  </span>
                </span>
              ) : (
                <span className="grid size-12 shrink-0 place-items-center rounded-xl border bg-muted">
                  <PlatformMark target={target} className="size-[1.75rem]" />
                </span>
              )}
              <div className="flex min-w-0 flex-col gap-0.5">
                <h3 className="text-sm font-semibold">{target.label}</h3>
                <p className="text-xs text-muted-foreground">{target.description}</p>
              </div>
            </div>
            {target.available ? (
              <>
                <dl className="divide-y rounded-lg border bg-card text-sm" data-testid="packaging-summary">
                  <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <dt className="text-muted-foreground">Output</dt>
                    <dd className="truncate font-mono text-xs" data-testid="packaging-output">
                      {!projectName ? "" : target.id === "android"
                        ? androidGameFileName(appIdentity?.displayName ?? projectName, androidFormat)
                        : target.id === "ios"
                        ? iosGameFileName(appIdentity?.displayName ?? projectName, iosFormat)
                        : target.desktopTarget === "macos-arm64"
                        ? macGameNames(appIdentity?.displayName ?? projectName).archive
                        : target.desktopTarget
                          ? desktopGameNames(projectName, target.desktopTarget).archive.replace(/\.zip$/, target.id === "linux" && linuxFormat === "deb" ? ".deb" : ".zip")
                          : gameArchiveName(projectName)}
                    </dd>
                  </div>
                  {target.id === "web" || target.id === "windows" || target.id === "linux" ? appIconRow : null}
                  {target.id === "linux" ? (
                    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                      <dt id="packaging-linux-format" className="text-muted-foreground">Format</dt>
                      <dd>
                        <ToggleGroup
                          aria-labelledby="packaging-linux-format"
                          value={[linuxFormat]}
                          disabled={busy}
                          onValueChange={(value) => {
                            if (value[0] === "deb" || value[0] === "zip") setLinuxFormat(value[0]);
                          }}
                        >
                          <ToggleGroupItem value="deb" data-testid="packaging-linux-deb">Debian Package</ToggleGroupItem>
                          <ToggleGroupItem value="zip" data-testid="packaging-linux-zip">ZIP</ToggleGroupItem>
                        </ToggleGroup>
                      </dd>
                    </div>
                  ) : null}
                  {target.id === "android" ? (
                    <>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt id="packaging-android-format" className="text-muted-foreground">Format</dt>
                        <dd>
                          <ToggleGroup
                            aria-labelledby="packaging-android-format"
                            value={[androidFormat]}
                            disabled={busy}
                            onValueChange={(value) => {
                              if (value[0] === "apk" || value[0] === "aab") setAndroidFormat(value[0]);
                            }}
                          >
                            <ToggleGroupItem value="apk" data-testid="packaging-android-apk">APK</ToggleGroupItem>
                            <ToggleGroupItem value="aab" data-testid="packaging-android-aab">App Bundle</ToggleGroupItem>
                          </ToggleGroup>
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">App ID</dt>
                        <dd className={cn("truncate font-mono text-xs", placeholderAppId && "text-(--warning)")} data-testid="packaging-app-id">{appIdentity?.appId}</dd>
                      </div>
                      {appIconRow}
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">Signing</dt>
                        <dd className="truncate font-medium" data-testid="packaging-android-signing">
                          {android.status?.keystore ? android.status.alias || "No Key Alias" : "Debug Key (Testing Only)"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">Build Tools</dt>
                        <dd className={cn("truncate font-medium", androidProblems.length > 0 && "text-(--warning)")} data-testid="packaging-android-toolchain">
                          {android.status === null && !android.error ? "Checking…" : androidReady ? `Java ${android.status!.toolchain.javaVersion}, Android SDK` : "Not Found"}
                        </dd>
                      </div>
                    </>
                  ) : null}
                  {target.id === "ios" ? (
                    <>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt id="packaging-ios-format" className="text-muted-foreground">Format</dt>
                        <dd>
                          <ToggleGroup
                            aria-labelledby="packaging-ios-format"
                            value={[iosFormat]}
                            disabled={busy}
                            onValueChange={(value) => {
                              if (value[0] === "app-store" || value[0] === "development") setIosFormat(value[0]);
                            }}
                          >
                            <ToggleGroupItem value="app-store" data-testid="packaging-ios-app-store">App Store</ToggleGroupItem>
                            <ToggleGroupItem value="development" data-testid="packaging-ios-development">Development</ToggleGroupItem>
                          </ToggleGroup>
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">App ID</dt>
                        <dd className={cn("truncate font-mono text-xs", placeholderAppId && "text-(--warning)")} data-testid="packaging-app-id">{appIdentity?.appId}</dd>
                      </div>
                      {appIconRow}
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">Team</dt>
                        <dd className={cn("truncate font-mono text-xs", !iosSigning.teamId && "text-(--warning)")} data-testid="packaging-ios-team">
                          {iosSigning.teamId || "Not Set"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">Xcode</dt>
                        <dd className={cn("truncate font-medium", (xcode?.problems.length ?? 0) > 0 && "text-(--warning)")} data-testid="packaging-ios-xcode">
                          {xcode === null ? "Checking…" : xcode.version && xcode.problems.length === 0 ? xcode.version : "Not Ready"}
                        </dd>
                      </div>
                    </>
                  ) : null}
                  {target.id === "macos" ? (
                    <>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">App ID</dt>
                        <dd className={cn("truncate font-mono text-xs", placeholderAppId && "text-(--warning)")} data-testid="packaging-app-id">{appIdentity?.appId}</dd>
                      </div>
                      {appIconRow}
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">Signing</dt>
                        <dd className="truncate font-medium" data-testid="packaging-mac-signing">
                          {macSigning.identity ? macSigning.identity.replace(/^Developer ID Application: /, "") : "Ad-Hoc (This Mac Only)"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <dt className="text-muted-foreground">Notarization</dt>
                        <dd className="truncate font-medium" data-testid="packaging-mac-notarization">
                          {macSigning.identity && macSigning.notaryProfile ? macSigning.notaryProfile : "Off"}
                        </dd>
                      </div>
                    </>
                  ) : null}
                  <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <dt className="text-muted-foreground">Startup Scene</dt>
                    <dd className={cn("truncate font-medium", !startupScene && "text-(--warning)")}>
                      {startupScene ? startupScene.header.name : startupGuid ? "Missing" : "Not Set"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <dt className="text-muted-foreground">Scalability From</dt>
                    <dd className="font-medium">{following.length < QUALITY_GROUPS.length ? "Project Override" : "This Device"}</dd>
                  </div>
                  {following.length > 0 && following.length < QUALITY_GROUPS.length ? (
                    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                      <dt className="shrink-0 text-muted-foreground">Follows This Device</dt>
                      <dd className="text-right font-medium">{qualityGroupList(following)}</dd>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <dt className="text-muted-foreground">Overall Quality</dt>
                    <dd className="font-medium">{qualityLevelName(quality)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <dt className="text-muted-foreground">Bundle Debugger</dt>
                    <dd className="font-medium">{bundleDebugger ? "On" : "Off"}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <dt className="text-muted-foreground">Always Package Folders</dt>
                    <dd className="font-medium">{folderCount(settings?.alwaysPackageFolders.length ?? 0)}</dd>
                  </div>
                </dl>
                {lowered ? (
                  <Alert data-testid="packaging-resolution-scale">
                    <TriangleAlertIcon className="text-(--warning)" />
                    <AlertTitle>Resolution Scale Is {lowered.percent}%</AlertTitle>
                    <AlertDescription>
                      {lowered.level} Resolution Quality sets {lowered.levelPercent}%, so the world looks softer than at that level. Change it in {following.includes("resolution") ? "Engine Settings > Scalability" : "Project Settings > Export > Packaged Scalability"}.
                    </AlertDescription>
                  </Alert>
                ) : null}
                {target.id === "android" && androidProblems.length > 0 ? (
                  <Alert data-testid="packaging-android-problems">
                    <AlertTitle>Set Up Android Build Tools</AlertTitle>
                    <AlertDescription>{androidProblems.join(" ")}</AlertDescription>
                  </Alert>
                ) : null}
                {target.id === "ios" && xcode && xcode.problems.length > 0 ? (
                  <Alert data-testid="packaging-ios-problems">
                    <AlertTitle>Set Up Xcode</AlertTitle>
                    <AlertDescription>{xcode.problems.join(" ")}</AlertDescription>
                  </Alert>
                ) : null}
                {target.id === "ios" && !iosSigning.teamId ? (
                  <Alert data-testid="packaging-ios-team-missing">
                    <AlertTitle>Set Your Apple Team</AlertTitle>
                    <AlertDescription>Enter your Team ID in Engine Settings &gt; Packaging, and sign in to Xcode with your Apple account.</AlertDescription>
                  </Alert>
                ) : null}
                {target.id === "ios" && missingIosIcon ? (
                  <Alert data-testid="packaging-ios-icon-missing">
                    <AlertTitle>Set an App Icon</AlertTitle>
                    <AlertDescription>The App Store needs one.</AlertDescription>
                    <AlertAction>
                      <Button variant="outline" size="sm" onClick={() => onOpenProjectSettings("export")}>
                        Export Settings
                      </Button>
                    </AlertAction>
                  </Alert>
                ) : null}
                {(target.id === "macos" || target.id === "android" || target.id === "ios") && placeholderAppId ? (
                  <Alert data-testid="packaging-app-id-placeholder">
                    <AlertTitle>Set an App ID</AlertTitle>
                    <AlertDescription>The app uses a placeholder ID until you set one.</AlertDescription>
                    <AlertAction>
                      <Button variant="outline" size="sm" onClick={() => onOpenProjectSettings("export")}>
                        Export Settings
                      </Button>
                    </AlertAction>
                  </Alert>
                ) : null}
                {!startupScene ? (
                  <Alert data-testid="packaging-startup-scene">
                    <AlertTitle>{startupGuid ? "Startup Scene Missing" : "Set a Startup Scene"}</AlertTitle>
                    <AlertDescription>{startupGuid ? startupSceneAdvice(startupGuid) : "Packaged games start there."}</AlertDescription>
                    <AlertAction>
                      <Button variant="outline" size="sm" onClick={() => onOpenProjectSettings("game")}>
                        Game Settings
                      </Button>
                    </AlertAction>
                  </Alert>
                ) : null}
                {busy ? (
                  <div className="flex flex-col gap-1.5" role="status">
                    <Progress value={null} aria-label="Packaging" />
                    <p className="text-xs text-muted-foreground">Packaging… {stage}</p>
                  </div>
                ) : null}
                {error ? (
                  <Alert variant="destructive">
                    <AlertTitle>Packaging Failed</AlertTitle>
                    <AlertDescription data-testid="packaging-error">{error}</AlertDescription>
                  </Alert>
                ) : null}
                {warnings.length > 0 ? (
                  <Alert data-testid="packaging-warnings">
                    <TriangleAlertIcon className="text-(--warning)" />
                    <AlertTitle>{warnings.length} Packaging {warnings.length === 1 ? "Warning" : "Warnings"}</AlertTitle>
                    <AlertDescription>
                      <ul className="flex max-h-32 touch-pan-y flex-col gap-1 overflow-y-auto overscroll-y-contain text-xs">
                        {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                      </ul>
                    </AlertDescription>
                  </Alert>
                ) : null}
                {notice && !busy ? <p role="status" className="text-xs text-muted-foreground">{notice}</p> : null}
              </>
            ) : (
              <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground" data-testid="packaging-unavailable">
                {unavailableReason(target)}
              </p>
            )}
          </div>
        </div>
        <DialogFooter className="m-0 px-4 py-3">
          <Button variant="ghost" className="mr-auto" onClick={() => onOpenProjectSettings("export")}>
            Export Settings
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {notice && !busy ? "Close" : "Cancel"}
          </Button>
          <Button data-testid="packaging-package" disabled={!canPackage} onClick={() => {
            if (unsaved.length === 0) startPackaging(false);
            else if (!refuseLocked()) setAsking(true);
          }}>
            {busy ? null : <DownloadIcon data-icon="inline-start" />}
            {busy ? "Packaging…" : "Package"}
          </Button>
        </DialogFooter>
        <PlayUnsavedDialog
          open={asking}
          dirtyNames={unsaved}
          purpose="packaging"
          onCancel={() => setAsking(false)}
          onChoose={() => {
            setAsking(false);
            startPackaging(true);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
