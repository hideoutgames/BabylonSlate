import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import {
  AssetRegistry,
  createExtensionSettings,
  normalizeExtensionContributions,
  projectContentRoot,
} from "@haptic/assets";
import { encodeHasset } from "@haptic/assets/hasset";
import { AssetOpenProvider, useAssetCreate, type AssetCreateApi, type AssetOpenApi } from "@haptic/editor-kit";
import { MemoryStorageAdapter, PendingWriteStorage } from "@haptic/vfs";
import { AssetCreateDocumentsProvider } from "./asset-create-provider";
import { dataGraphAssetCreateOptions } from "../lib/data-graph";
import { extensionAssetTypes } from "../lib/extension-asset-types";

const docs = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => docs.value));

afterEach(() => {
  cleanup();
});

async function projectRegistry(): Promise<AssetRegistry> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("test.hproject");
  await storage.mkdir("assets/Levels", true);
  const bytes = await encodeHasset({
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid: "scene-main",
      type: "Scene",
      name: "Main",
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      parentClass: null,
      payload: {},
    },
    chunks: [],
  });
  await storage.writeBinary("assets/Levels/Main.scene.hasset", bytes);
  const pending = new PendingWriteStorage(storage);
  const registry = new AssetRegistry(pending, { pendingWrites: pending });
  await registry.mountRoot(projectContentRoot());
  return registry;
}

function renderApi(tabs: AssetOpenApi | null = null): AssetCreateApi | null {
  let api: AssetCreateApi | null = null;
  function Probe() {
    api = useAssetCreate();
    return null;
  }
  render(
    <AssetOpenProvider value={tabs}>
      <AssetCreateDocumentsProvider>
        <Probe />
      </AssetCreateDocumentsProvider>
    </AssetOpenProvider>,
  );
  return api;
}

describe("AssetCreateDocumentsProvider", () => {
  it("seeds a new curve asset with the requested curve", async () => {
    const registry = await projectRegistry();
    docs.value = {
      assetRegistry: registry,
      noteAssetsCreated: vi.fn(),
      refreshAssetRegistry: vi.fn(),
      activeDocumentId: null,
      openDocuments: [],
    };
    const api = renderApi()!;
    // Create Curve From on a Sound Attenuation: the built-in falloff's keys.
    const falloff = {
      Keys: [
        { Time: 0, Value: 1, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
        { Time: 1, Value: 0, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
      ],
      Before: "constant",
      After: "constant",
    };
    const curve = await api.createAsset({ type: "FloatCurve", name: "Near Falloff", curve: falloff, ownerPath: "assets/Levels/Near.atten.hasset" });
    expect(registry.getByGuid(curve)).toMatchObject({ path: "assets/Levels/Near_Falloff.floatcurve.hasset", header: { name: "Near Falloff", payload: { curve: falloff } } });
  });

  it("creates beside the owner (default: the active document) and refreshes before resolving", async () => {
    const registry = await projectRegistry();
    let listedAtRefresh = false;
    const noteAssetsCreated = vi.fn(() => {
      listedAtRefresh = registry
        .list()
        .some((asset) => asset.path === "assets/Levels/Rock.material.hasset");
    });
    const refreshAssetRegistry = vi.fn();
    docs.value = {
      assetRegistry: registry,
      noteAssetsCreated,
      refreshAssetRegistry,
      activeDocumentId: "scene:main",
      openDocuments: [
        {
          id: "scene:main",
          ref: { kind: "scene", path: "assets/Levels/Main.scene.hasset" },
          content: null,
        },
      ],
    };
    const tabs = { canOpen: vi.fn(() => true), openAsset: vi.fn() };
    const api = renderApi(tabs)!;

    expect(api.canCreate("RenderTarget")).toBe(true);
    expect(api.canCreate("Audio")).toBe(false);
    expect(api.canCreate("SkyboxCreator")).toBe(false);
    expect(api.typeLabel("ParticleEmitter")).toBe("Basic Particle Emitter");

    const guid = await api.createAsset({ type: "Material", name: "Rock" });
    expect(registry.getByGuid(guid)?.path).toBe(
      "assets/Levels/Rock.material.hasset",
    );
    expect(listedAtRefresh).toBe(true);
    // Project Settings pickers name no owner document: project content root.
    const global = await api.createAsset({
      type: "Material",
      name: "Global",
      ownerPath: null,
    });
    expect(registry.getByGuid(global)?.path).toBe(
      "assets/Global.material.hasset",
    );

    expect(api.canCreateClass!("GameInstance")).toBe(true);
    expect(api.canCreateClass!("MeshComponent")).toBe(false);
    await expect(
      api.createClass!({ parentClass: "GameInstance", name: "My Game" }),
    ).resolves.toBe("My_Game");
    // Nothing opens until the picker has assigned it; a Class is then opened by its id.
    expect(tabs.openAsset).not.toHaveBeenCalled();
    api.openCreated!(guid);
    api.openCreated!("My_Game");
    expect(tabs.openAsset.mock.calls).toEqual([[guid], [registry.getByPath("assets/Levels/My_Game.class.hasset")!.header.guid]]);
    expect(noteAssetsCreated).toHaveBeenCalledTimes(3);
    // The registry indexed each asset on write; no full remount blocks the pick.
    expect(refreshAssetRegistry).not.toHaveBeenCalled();
    await expect(api.createAsset({ type: "Audio" })).rejects.toThrow(
      /cannot be created/,
    );
  });

  it("opens a new Scene only while no other Scene is open, which it would close", async () => {
    const registry = await projectRegistry();
    const scene = { id: "scene:main", ref: { kind: "scene", path: "assets/Levels/Main.scene.hasset", label: "Main" }, content: null };
    docs.value = { assetRegistry: registry, noteAssetsCreated: vi.fn(), refreshAssetRegistry: vi.fn(), activeDocumentId: null, openDocuments: [scene] };
    const tabs = { canOpen: vi.fn(() => true), openAsset: vi.fn() };
    const api = renderApi(tabs)!;
    const guid = await api.createAsset({ type: "Scene", name: "Level Two" });
    api.openCreated!(guid);
    expect(tabs.openAsset).not.toHaveBeenCalled();
    docs.value.openDocuments = [];
    api.openCreated!(guid);
    expect(tabs.openAsset).toHaveBeenCalledExactlyOnceWith(guid);
  });

  it("creates an enabled extension's asset type beside the owner, named after the type, as New Asset writes it", async () => {
    const registry = await projectRegistry();
    const [line] = extensionAssetTypes([{
      extensionGuid: "talk", folderName: "talk", folderPath: "extensions/talk", settingsPath: "extensions/talk/extension.json",
      contentPath: "extensions/talk/assets", source: "project", readOnly: false,
      settings: { ...createExtensionSettings("Talk", "talk"), editorOnly: false, contributes: normalizeExtensionContributions({
        assetTypes: [{ id: "line", title: "Line", editorOnly: false, sections: [{ id: "main", title: "Main", fields: [
          { id: "text", label: "Text", type: "text", default: "Hello" },
        ] }] }],
      }) },
    }]);
    const snapshot = { assetTypes: [line!] };
    const noteAssetsCreated = vi.fn();
    docs.value = {
      assetRegistry: registry, noteAssetsCreated, activeDocumentId: null, openDocuments: [],
      extensionService: { subscribe: () => () => {}, getSnapshot: () => snapshot },
    };
    const api = renderApi()!;

    expect(api.canCreate("extension.talk.line")).toBe(true);
    expect(api.canCreate("extension.gone.line")).toBe(false);
    expect(api.typeLabel("extension.talk.line")).toBe("Line");
    const first = await api.createAsset({ type: "extension.talk.line", ownerPath: "assets/Levels/Main.scene.hasset" });
    const second = await api.createAsset({ type: "extension.talk.line", ownerPath: "assets/Levels/Main.scene.hasset" });
    expect(registry.getByGuid(first)).toMatchObject({
      path: "assets/Levels/New_Line.hasset", header: { type: "extension.talk.line", name: "New Line", payload: { text: "Hello" } },
    });
    expect(registry.getByGuid(second)).toMatchObject({ path: "assets/Levels/New_Line_2.hasset", header: { name: "New Line 2" } });
    expect(registry.isUnsaved("assets/Levels/New_Line.hasset")).toBe(true);
    expect(noteAssetsCreated).toHaveBeenCalledTimes(2);
  });

  it("offers nothing without a project registry", () => {
    docs.value = {
      assetRegistry: null,
      noteAssetsCreated: vi.fn(),
      refreshAssetRegistry: vi.fn(),
      activeDocumentId: null,
      openDocuments: [],
    };
    expect(renderApi()!.canCreate("Material")).toBe(false);
  });

  it("carries a typed graph picker Definition into the newly created tree", async () => {
    const registry = await projectRegistry();
    docs.value = { assetRegistry: registry, noteAssetsCreated: vi.fn(), activeDocumentId: null, openDocuments: [] };
    const api = renderApi()!;
    const definitionGuid = await api.createAsset({ type: "DataDefinition", name: "Weapon" });
    const guid = await api.createAsset({ type: "DataTree", name: "Weapons",
      ...dataGraphAssetCreateOptions("data.readEntry", "tree", { definitionGuid }),
    });
    expect(registry.getByGuid(guid)?.header.payload).toEqual({ kind: "dataTree", defaultDefinitionGuid: definitionGuid, entries: [] });
    expect(registry.getByGuid(guid)?.header.dependencies).toContain(definitionGuid);
  });
});
