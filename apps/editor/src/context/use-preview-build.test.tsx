import { createRef } from "react";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createEmptyProject, defaultScalabilitySettings } from "@haptic/core";
import { KTX2_TRANSCODER_RELATIVE_FILES, type IndexedAsset } from "@haptic/assets";
import { exportProjectGameArtifact } from "../services/export-game-artifact";
import { GameSessionOwner } from "../services/game-session-owner";
import type { PlaySessionResult } from "../services/play-session";
import type { ProjectService } from "../services/project-service";
import { usePreviewBuild, type PreviewBuildHost } from "./use-preview-build";

const PLAYER_FILES = new Map(["index.html", "player.js", ...KTX2_TRANSCODER_RELATIVE_FILES].map((name) => [name, new Uint8Array([1])] as const));
vi.mock("../services/load-player-files", () => ({ loadPlayerDistFiles: async () => PLAYER_FILES }));

const CHUNKS = new Map([["pixels", new Uint8Array([1, 2, 3])], ["ktx2", new Uint8Array([4, 5])]]);

/** A Scene with a Sprite of one albedo Texture that has both its picture and its compressed data. */
function textureProject() {
  const document = createEmptyProject("Textures");
  document.settings.startupSceneGuid = "scene";
  const scene = createDefaultScene("3d");
  scene.actors = [createActor("a", "A", { components: [{ id: "c", classId: "SpriteComponent", properties: { textureGuid: "wall" } }] })];
  const asset = (guid: string, type: string, extra: object) => ({ path: `assets/${guid}.hasset`, rootId: "project", header: {
    guid, type, name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, payload: {}, chunks: [], ...extra,
  } }) as unknown as IndexedAsset;
  const assets = [
    asset("scene", "Scene", { dependencies: ["wall"], requiredDependencies: ["wall"] }),
    asset("wall", "Texture", { payload: { usage: "albedo", width: 4, height: 4 }, chunks: [
      { id: "pixels", kind: "pixels", mime: "image/png", byteLength: 3, sha256: "a".repeat(64), locator: {} },
      { id: "ktx2", kind: "ktx2", mime: "image/ktx2", byteLength: 2, sha256: "b".repeat(64), locator: {} },
    ] }),
  ];
  const registry = { list: () => assets, getByGuid: (guid: string) => assets.find((entry) => entry.header.guid === guid) };
  const project = {
    guid: "project-guid", plugins: [], registry,
    extensions: { gameLibraries: async () => [], assertTrustGatedNodesAllowed: () => {} },
    listExportAssets: async () => assets,
    loadDocument: async () => scene,
    loadDocumentWithChunks: async (kind: string, path: string, select: readonly string[] | ((header: IndexedAsset["header"]) => readonly string[])) => {
      const { header } = assets.find((entry) => entry.path === path)!;
      const ids = typeof select === "function" ? select(header) : select;
      return { document: kind === "scene" ? scene : null, header, chunks: new Map([...CHUNKS].filter(([id]) => ids.includes(id))) };
    },
    readAssetChunk: async (_path: string, id: string) => CHUNKS.get(id) ?? null,
  } as unknown as ProjectService;
  return { document, project, registry };
}

it("packs the same data of a Texture as a package does", async () => {
  const { document, project, registry } = textureProject();
  /** The Texture's bytes in the game the given export options make. */
  const packedTexture = async (options: Parameters<PreviewBuildHost["exportGameArtifact"]>[0]) => {
    const artifact = await exportProjectGameArtifact(project, document, { ...options, scalability: defaultScalabilitySettings() });
    if (!artifact.ok) throw new Error(artifact.error);
    const { manifest, files } = artifact.value;
    return files.get(manifest.assets.find((entry) => entry.guid === "wall")!.path!);
  };
  const previewed = vi.fn();
  const host = {
    sessionOwner: new GameSessionOwner<PlaySessionResult>(),
    sessionTicketRef: createRef(), sessionSourceDocumentRef: createRef(), preparingRef: { current: false },
    playRequestInputsRef: { current: {
      assetRegistry: registry, dirtyDocuments: [], unsavedAssets: [], projectDirty: false, projectDocument: document, projectGuid: "project-guid",
      openPlaySceneGuid: null, openPlaySceneDocumentId: null,
    } },
    getAuthoringLock: () => ({ readOnly: false }), saveAll: vi.fn(),
    exportGameArtifact: async (options: Parameters<PreviewBuildHost["exportGameArtifact"]>[0]) => {
      previewed(await packedTexture(options));
      return { ok: false, error: "Packed." };
    },
    setPreparing: vi.fn(), setPlayOpen: vi.fn(), setSessionPlayScene: vi.fn(), setStartupAlertOpen: vi.fn(), setUnsavedPrompt: vi.fn(),
    appendLog: vi.fn(), showPreviewReport: vi.fn(), loadSaveGameDefinition: async () => null, playFromScene: false,
    traceByteBudget: undefined, projectOpen: true, releaseSceneViewports: async () => true,
  } as unknown as PreviewBuildHost;
  const { result } = renderHook(() => usePreviewBuild(host));
  await act(async () => { await result.current.requestPreviewBuild(); });
  expect(previewed).toHaveBeenCalledExactlyOnceWith(CHUNKS.get("ktx2"));
  expect(await packedTexture({ platform: "web", playerFiles: PLAYER_FILES })).toEqual(CHUNKS.get("ktx2"));
});
