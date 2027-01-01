import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  applyScalabilityPatch, createEmptyProject, defaultScalabilitySettings, normalizePixelArtSettings, qualityPresetPatch, qualitySettingPatch,
  withoutExportGroups, type ProjectSettings,
} from "@haptic/core";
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
  function Page({ initial = null, pixelated = false, pixelArt = false, saved }: {
    initial?: ProjectSettings["exportScalability"]; pixelated?: boolean; pixelArt?: boolean; saved: (value: ProjectSettings["exportScalability"]) => void;
  }) {
    const [projectDocument, setProjectDocument] = useState(() => {
      const document = createEmptyProject("Harbour Run");
      document.settings.exportScalability = initial;
      if (pixelated) document.settings.render = { ...document.settings.render, customResolution: true, upscaling: "pixelated" };
      if (pixelArt) document.settings.render = { ...document.settings.render, pixelArt: normalizePixelArtSettings({ enabled: true }) };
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
  const status = () => screen.getByTestId("setting-export-scalability-status").textContent;
  /** Whether a row follows this device: greyed, with nothing to reset. */
  const follows = (label: string) => {
    const field = section().getByLabelText(label).closest<HTMLElement>("[data-slot='field']")!;
    const reset = within(field).queryByRole("button", { name: /^Reset / });
    expect(reset === null, label).toBe(field.hasAttribute("data-inherited"));
    return reset === null;
  };
  const choose = async (label: string, name: string) => {
    fireEvent.click(section().getByLabelText(label));
    const option = await screen.findByRole("option", { name });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
  };
  const type = (label: string, value: string) => {
    const field = section().getByLabelText(label);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  const lowered = "Overall Quality Custom, Resolution Scale 40% (Medium Resolution Quality sets 85%)";

  it("shows what packages take from this device, greyed and ready to edit, with no switch", () => {
    render(<Page saved={vi.fn()} />);
    expect(status()).toBe(`This device's Scalability: ${lowered}.`);
    expect((section().getByLabelText("Resolution Scale") as HTMLInputElement).value).toBe("0.4");
    for (const label of ["Overall Quality", "Water Quality", "Resolution Scale", "Shadow Distance"]) expect(follows(label), label).toBe(true);
    expect(section().getByLabelText("Shadow Distance").matches(":disabled")).toBe(false);
    expect(screen.queryByRole("switch", { name: "Override Device Scalability" })).toBeNull();
  });

  it("makes a whole group the project's when one of its values changes, and says which groups still follow this device", async () => {
    const saved = vi.fn();
    render(<Page saved={saved} />);
    type("Shadow Distance", "7700");
    expect(saved).toHaveBeenLastCalledWith({ shadows: { ...device.shadows, distance: 7700, preset: "custom" } });
    for (const label of ["Overall Quality", "Shadows Quality", "Shadow Distance", "Shadow Cascades"]) expect(follows(label), label).toBe(false);
    for (const label of ["Resolution Scale", "Water Quality"]) expect(follows(label), label).toBe(true);
    expect(status()).toBe(`${lowered}. Follows this device: Resolution, Textures, Materials, Geometry, Water, Post-Processing, Lighting.`);

    // A level equal to this device's is a choice too: another device's packages keep it.
    await choose("Water Quality", "Medium");
    expect(saved).toHaveBeenLastCalledWith({ quality: { water: device.quality.water }, shadows: { ...device.shadows, distance: 7700, preset: "custom" } });
    expect(follows("Water Mesh Density")).toBe(false);
    // The groups that follow keep following it.
    act(() => receiveActiveAppSettingsUpdate({ scalability: applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("ultra")) }));
    expect(section().getByLabelText("Textures Quality").textContent).toContain("Ultra");
    expect(section().getByLabelText("Water Quality").textContent).toContain("Medium");
  });

  it.each(["Resolution Scale", "Water Mesh Density", "Local Light Budget", "Shadow Distance"])("leaves a group following this device when an edit of %s is taken back", (label) => {
    act(() => receiveActiveAppSettingsUpdate({ scalability: applyScalabilityPatch(defaultScalabilitySettings(), qualitySettingPatch("lighting", { localLightMode: "manual" })) }));
    const saved = vi.fn();
    render(<Page saved={saved} />);
    const field = section().getByLabelText(label);
    fireEvent.change(field, { target: { value: "0.7" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(saved).not.toHaveBeenCalled();
    expect(follows(label)).toBe(true);
  });

  it("makes every group the project's from Overall Quality", async () => {
    const saved = vi.fn();
    render(<Page saved={saved} />);
    await choose("Overall Quality", "High");
    expect(saved).toHaveBeenLastCalledWith(applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("high")));
    expect(status()).toBe("Overall Quality High, whichever device makes them.");
  });

  it("gives a group back to this device from the Reset of any of its rows, and every group from Overall Quality's", () => {
    const saved = vi.fn();
    const high = applyScalabilityPatch(device, qualityPresetPatch("high"));
    render(<Page initial={high} saved={saved} />);
    const reset = (label: string, name: string) => fireEvent.click(within(section().getByLabelText(label).closest<HTMLElement>("[data-slot='field']")!).getByRole("button", { name: `Reset ${name}` }));
    reset("Resolution Scale", "Resolution Quality");
    const { quality, shadows } = withoutExportGroups(high, ["resolution"])!;
    expect(saved).toHaveBeenLastCalledWith({ quality, shadows });
    expect((section().getByLabelText("Resolution Scale") as HTMLInputElement).value).toBe("0.4");
    reset("Shadow Distance", "Shadows Quality");
    expect(saved).toHaveBeenLastCalledWith({ quality });
    expect(status()).toBe(`${lowered}. Follows this device: Shadows, Resolution.`);
    reset("Overall Quality", "Overall Quality");
    expect(saved).toHaveBeenLastCalledWith(null);
    expect(status()).toBe(`This device's Scalability: ${lowered}.`);
  });

  it("names a Resolution Scale only below its level's own, and never for a Pixelated project, which draws in full, or a Pixel Art one, whose picture has its own size", () => {
    render(<Page saved={vi.fn()} pixelated />);
    expect(status()).toBe("This device's Scalability: Overall Quality Custom.");
    cleanup();
    render(<Page saved={vi.fn()} pixelArt />);
    expect(status()).toBe("This device's Scalability: Overall Quality Custom.");
    cleanup();
    act(() => receiveActiveAppSettingsUpdate({ scalability: defaultScalabilitySettings() }));
    render(<Page saved={vi.fn()} />);
    expect(status()).toBe("This device's Scalability: Overall Quality Medium.");
  });
});
