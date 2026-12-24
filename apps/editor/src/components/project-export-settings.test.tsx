import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { applyScalabilityPatch, createEmptyProject, defaultScalabilitySettings, overallQualityLabel, qualityPresetPatch, qualitySettingPatch, resolveRenderingQuality, type ProjectSettings } from "@haptic/core";
import { defaultEngineSettings } from "@haptic/vfs";
import type { IndexedAsset } from "@haptic/assets";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { ProjectExportSettings } from "./project-export-settings";

// Base UI dispatches PointerEvent when activating its native switch input.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

const context = vi.hoisted(() => ({ assets: new Map<string, unknown>(), chunkReads: [] as string[] }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: { getByGuid: (guid: string) => context.assets.get(guid), listRoots: () => [] },
  readAssetChunk: async (path: string, chunkId: string) => {
    context.chunkReads.push(`${path}#${chunkId}`);
    return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  },
}) as never));
// Canvas drawing is the browser's: the preview is whatever it draws from the source.
vi.mock("../lib/app-icon", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/app-icon")>(),
  renderAppIconPreview: async (source: Blob) => source,
}));

const urls = vi.hoisted(() => ({ created: 0, revoked: [] as string[] }));
beforeEach(() => {
  urls.created = 0;
  urls.revoked = [];
  vi.stubGlobal("URL", Object.assign(Object.create(URL), {
    createObjectURL: () => `blob:icon-${++urls.created}`,
    revokeObjectURL: (url: string) => { urls.revoked.push(url); },
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  context.assets.clear();
  context.chunkReads = [];
});

/** A Texture as the registry indexes it, with its source size and source pixels chunk. */
function texture(guid: string, name: string, width: number, height: number): IndexedAsset {
  return { header: { guid, name, type: "Texture", payload: { width, height }, chunks: [{ id: "pixels", kind: "pixels", mime: "image/png" }], dependencies: [] }, path: `assets/${name}.hasset`, rootId: "project" } as unknown as IndexedAsset;
}

function renderSettings(appId = "", options: { iconTextureGuid?: string | null; assets?: IndexedAsset[]; autoIncrementBuildNumber?: boolean } = {}) {
  const projectDocument = createEmptyProject("Harbour Run");
  projectDocument.settings.appIdentity = {
    appId, displayName: "", buildNumber: 3, autoIncrementBuildNumber: options.autoIncrementBuildNumber ?? false, iconTextureGuid: options.iconTextureGuid ?? null,
  };
  const updateProjectSettings = vi.fn();
  const updateProjectVersion = vi.fn();
  const setAppIconPickerOpen = vi.fn();
  for (const asset of options.assets ?? []) context.assets.set(asset.header.guid, asset);
  const assetRegistry = { getByGuid: (guid: string) => context.assets.get(guid) } as never;
  render(<ProjectExportSettings projectDocument={projectDocument} updateProjectSettings={updateProjectSettings}
    updateProjectVersion={updateProjectVersion} assetRegistry={assetRegistry} setAppIconPickerOpen={setAppIconPickerOpen}
    exportProjectBusy={false} exportProjectError={null} exportNotice={null} handleExport={async () => {}} />);
  return Object.assign(updateProjectSettings, { setAppIconPickerOpen, updateProjectVersion });
}

describe("App Identity", () => {
  it("shows the placeholder App ID and saves an App ID only once it is valid", () => {
    const update = renderSettings();
    const appId = screen.getByTestId("setting-app-id") as HTMLInputElement;
    expect(appId.placeholder).toBe("com.example.harbourrun");

    fireEvent.change(appId, { target: { value: "com.my-studio" } });
    expect(screen.getByText(/Use two or more parts of letters and digits/)).toBeTruthy();
    expect(update).not.toHaveBeenCalled();

    fireEvent.change(appId, { target: { value: "com.studio.harbour" } });
    expect(update).toHaveBeenLastCalledWith({ appIdentity: { appId: "com.studio.harbour", displayName: "", buildNumber: 3, autoIncrementBuildNumber: false, iconTextureGuid: null } });
    expect(screen.queryByText(/Use two or more parts/)).toBeNull();
  });

  it("saves the display name as typed, with the project name as its placeholder", () => {
    const update = renderSettings("com.studio.harbour");
    const name = screen.getByTestId("setting-app-display-name") as HTMLInputElement;
    expect(name.placeholder).toBe("Harbour Run");
    fireEvent.change(name, { target: { value: "Harbour" } });
    expect(update).toHaveBeenLastCalledWith({ appIdentity: { appId: "com.studio.harbour", displayName: "Harbour", buildNumber: 3, autoIncrementBuildNumber: false, iconTextureGuid: null } });
  });

  it("edits the Project Version under Display Name", () => {
    const update = renderSettings("com.studio.harbour");
    const rows = [...document.querySelectorAll("[data-testid^='setting'], [data-testid='settings-project-version']")]
      .map((element) => element.getAttribute("data-testid"));
    expect(rows.indexOf("settings-project-version")).toBe(rows.indexOf("setting-app-display-name") + 1);
    const version = screen.getByTestId("settings-project-version") as HTMLInputElement;
    expect(version.value).toBe("1.0.0");
    fireEvent.change(version, { target: { value: "1.2.0" } });
    expect(update.updateProjectVersion).toHaveBeenCalledWith("1.2.0");
  });

  it("turns on Auto Increment Build Number, which locks the Build Number field", () => {
    const update = renderSettings("com.studio.harbour");
    const buildNumber = screen.getByTestId("setting-app-build-number").querySelector("input") ?? screen.getByTestId("setting-app-build-number");
    expect((buildNumber as HTMLInputElement).disabled).toBe(false);
    const toggle = screen.getByRole("switch", { name: "Auto Increment Build Number" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(update).toHaveBeenLastCalledWith({ appIdentity: { appId: "com.studio.harbour", displayName: "", buildNumber: 3, autoIncrementBuildNumber: true, iconTextureGuid: null } });
    cleanup();

    renderSettings("com.studio.harbour", { autoIncrementBuildNumber: true });
    const locked = screen.getByTestId("setting-app-build-number").querySelector("input") ?? screen.getByTestId("setting-app-build-number");
    expect((locked as HTMLInputElement).disabled).toBe(true);
    expect((locked as HTMLInputElement).value).toBe("3");
    expect(screen.getByRole("switch", { name: "Auto Increment Build Number" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows the App Icon Texture and opens the Texture picker", () => {
    const update = renderSettings("", { iconTextureGuid: "tex-icon", assets: [texture("tex-icon", "T_Icon", 1024, 1024)] });
    const button = screen.getByTestId("setting-app-icon");
    expect(button.textContent).toContain("T_Icon");
    expect(button.getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(button);
    expect(update.setAppIconPickerOpen).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("refuses only a missing App Icon Texture, and notes one packaging crops or scales up", () => {
    renderSettings("", { iconTextureGuid: "tex-icon" });
    expect(screen.getByText("The Texture is missing.")).toBeTruthy();
    expect(screen.getByTestId("setting-app-icon").getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByTestId("app-icon-previews")).toBeNull();
    cleanup();
    for (const [asset, note] of [
      [texture("tex-icon", "T_Banner", 2048, 1024), "This image is 2048 × 1024. The centre 1024 × 1024 is used."],
      [texture("tex-icon", "T_Small", 512, 512), "This image is 512 × 512. Icons up to 1024 × 1024 are scaled up and may look soft."],
    ] as const) {
      renderSettings("", { iconTextureGuid: "tex-icon", assets: [asset] });
      expect(screen.getByTestId("setting-app-icon-hint").textContent).toBe(note);
      expect(screen.getByTestId("setting-app-icon").getAttribute("aria-invalid")).toBeNull();
      cleanup();
    }
  });

  it("previews the App Icon from the Texture's source pixels on every platform", async () => {
    renderSettings("", { iconTextureGuid: "tex-icon", assets: [texture("tex-icon", "T_Icon", 1024, 1024)] });
    const previews = await screen.findByTestId("app-icon-previews");
    expect(context.chunkReads).toEqual(["assets/T_Icon.hasset#pixels"]);
    for (const platform of ["ios", "android", "desktop", "web"]) {
      expect(screen.getByTestId(`app-icon-preview-${platform}`).querySelector("img")!.getAttribute("src")).toBe("blob:icon-1");
    }
    expect(previews.querySelector('[data-shape="ios"]')).toBeTruthy();
    expect(previews.querySelector('[data-shape="android"]')).toBeTruthy();
    // The web tab carries the app's name: the project's, until a Display Name is set.
    expect(screen.getByTestId("app-icon-preview-web").textContent).toContain("Harbour Run");
    cleanup();
    await waitFor(() => expect(urls.revoked).toEqual(["blob:icon-1"]));
  });

  it("shows no preview without an App Icon", () => {
    renderSettings();
    expect(screen.queryByTestId("app-icon-previews")).toBeNull();
    expect(screen.queryByTestId("setting-app-icon-hint")).toBeNull();
  });
});

describe("Packaged Scalability", () => {
  const device = applyScalabilityPatch(defaultScalabilitySettings(), qualitySettingPatch("resolution", { scale: 0.4 }));
  beforeEach(() => receiveActiveAppSettingsUpdate({ scalability: device }));
  afterEach(() => receiveActiveAppSettingsUpdate({ scalability: defaultEngineSettings().scalability }));

  /** The page over a project that keeps what the page saves. */
  function Page({ initial = null, pixelated = false, saved }: {
    initial?: ProjectSettings["exportScalability"]; pixelated?: boolean; saved: (value: ProjectSettings["exportScalability"]) => void;
  }) {
    const [projectDocument, setProjectDocument] = useState(() => {
      const document = createEmptyProject("Harbour Run");
      document.settings.exportScalability = initial;
      if (pixelated) document.settings.render = { ...document.settings.render, customResolution: true, upscaling: "pixelated" };
      return document;
    });
    return <ProjectExportSettings projectDocument={projectDocument} updateProjectVersion={() => {}} assetRegistry={null} setAppIconPickerOpen={() => {}}
      updateProjectSettings={(patch) => {
        setProjectDocument((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
        if ("exportScalability" in patch) saved(patch.exportScalability!);
      }}
      exportProjectBusy={false} exportProjectError={null} exportNotice={null} handleExport={async () => {}} />;
  }
  const section = () => within(screen.getByTestId("settings-section-packagedScalability"));
  const override = () => screen.getByTestId("setting-export-scalability");
  const status = () => screen.getByTestId("setting-export-scalability-status").textContent;

  it("is off by default, says what packages take from this device, and starts from that when turned on", () => {
    const saved = vi.fn();
    render(<Page saved={saved} />);
    expect(override().getAttribute("aria-checked")).toBe("false");
    expect(status()).toBe("Packages start with this device's Scalability: Overall Quality Custom, Resolution Scale 40% (Medium Resolution Quality sets 85%).");
    expect(section().queryByLabelText("Overall Quality")).toBeNull();

    fireEvent.click(override());
    // Turning it on changes nothing about the package until a value is edited.
    expect(saved).toHaveBeenLastCalledWith({ enabled: true, ...device });
    expect(status()).toBe("Packages start with this project's Scalability, whichever device makes them: Overall Quality Custom, Resolution Scale 40% (Medium Resolution Quality sets 85%).");
    expect((section().getByLabelText("Resolution Scale") as HTMLInputElement).value).toBe("0.4");
    expect(section().getByLabelText("Shadow Distance")).toBeTruthy();
  });

  it("edits the project's values, never this device's, and keeps them while it is off", async () => {
    const saved = vi.fn();
    render(<Page initial={{ enabled: true, ...device }} saved={saved} />);
    fireEvent.click(section().getByLabelText("Overall Quality"));
    const option = await screen.findByRole("option", { name: "High" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    const high = saved.mock.lastCall![0] as NonNullable<ProjectSettings["exportScalability"]>;
    expect([high.enabled, overallQualityLabel(resolveRenderingQuality(high))]).toEqual([true, "high"]);
    expect(status()).toBe("Packages start with this project's Scalability, whichever device makes them: Overall Quality High.");
    const distance = section().getByLabelText("Shadow Distance") as HTMLInputElement;
    fireEvent.change(distance, { target: { value: "7700" } });
    fireEvent.blur(distance);
    expect(saved.mock.lastCall![0]).toMatchObject({ enabled: true, quality: high.quality, shadows: { distance: 7700, preset: "custom" } });
    const edited = saved.mock.lastCall![0];

    fireEvent.click(override());
    expect(saved).toHaveBeenLastCalledWith({ ...edited, enabled: false });
    expect(status()).toBe("Packages start with this device's Scalability: Overall Quality Custom, Resolution Scale 40% (Medium Resolution Quality sets 85%). This project's own values are kept but not used.");
    fireEvent.click(override());
    expect(saved).toHaveBeenLastCalledWith(edited);
  });

  it("names a Resolution Scale only below its level's own, and never for a Pixelated project, which draws in full", () => {
    render(<Page saved={vi.fn()} pixelated />);
    expect(status()).toBe("Packages start with this device's Scalability: Overall Quality Custom.");
    cleanup();
    act(() => receiveActiveAppSettingsUpdate({ scalability: defaultScalabilitySettings() }));
    render(<Page saved={vi.fn()} />);
    expect(status()).toBe("Packages start with this device's Scalability: Overall Quality Medium.");
  });

  it.each([true, false])("goes back to no values of its own on Reset (on: %s)", (enabled) => {
    const saved = vi.fn();
    render(<Page initial={{ enabled, ...applyScalabilityPatch(device, qualityPresetPatch("high")) }} saved={saved} />);
    fireEvent.click(section().getByRole("button", { name: "Reset Override Device Scalability" }));
    expect(saved).toHaveBeenLastCalledWith(null);
    expect(override().getAttribute("aria-checked")).toBe("false");
  });
});
