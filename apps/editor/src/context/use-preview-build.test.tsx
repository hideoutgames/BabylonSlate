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

/** What each Texture's file holds: committed compressed data, a Usage that stays uncompressed beside an older encode, and one not encoded yet. */
const TEXTURES = {
  wall: { usage: "albedo", chunks: { pixels: [1, 2, 3], ktx2: [4, 5] }, packs: [4, 5] },
  icon: { usage: "ui", chunks: { pixels: [6, 7], ktx2: [8] }, packs: [6, 7] },
  fresh: { usage: "albedo", chunks: { pixels: [9, 10, 11, 12] }, packs: [9, 10, 11, 12] },
};
const GUIDS = Object.keys(TEXTURES) as (keyof typeof TEXTURES)[];

/** A Scene with a Sprite of each of `TEXTURES`. */
function textureProject() {
  const document = createEmptyProject("Textures");
  document.settings.startupSceneGuid = "scene";
  const scene = createDefaultScene("3d");
  scene.actors = GUIDS.map((textureGuid) => createActor(textureGuid, textureGuid, { components: [{ id: `${textureGuid}-sprite`, classId: "SpriteComponent", properties: { textureGuid } }] }));
  const asset = (guid: string, type: string, extra: object) => ({ path: `assets/${guid}.hasset`, rootId: "project", header: {
    guid, type, name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, payload: {}, chunks: [], ...extra,
  } }) as unknown as IndexedAsset;
  const bytesOf = (guid: string) => new Map<string, Uint8Array>(guid in TEXTURES
    ? Object.entries(TEXTURES[guid as keyof typeof TEXTURES].chunks).map(([id, bytes]) => [id, new Uint8Array(bytes)]) : []);
  const assets = [
    asset("scene", "Scene", { dependencies: GUIDS, requiredDependencies: GUIDS }),
    ...GUIDS.map((guid, place) => asset(guid, "Texture", { payload: { usage: TEXTURES[guid].usage, width: 4, height: 4 },
      chunks: [...bytesOf(guid)].map(([id, bytes]) => ({ id, kind: id, mime: id === "ktx2" ? "image/ktx2" : "image/png", byteLength: bytes.length, sha256: `${place}${id === "ktx2" ? "b" : "a"}`.repeat(32), locator: {} })) })),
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
      return { document: kind === "scene" ? scene : null, header, chunks: new Map([...bytesOf(header.guid)].filter(([id]) => ids.includes(id))) };
    },
    readAssetChunk: async (path: string, id: string) => bytesOf(assets.find((entry) => entry.path === path)!.header.guid).get(id) ?? null,
  } as unknown as ProjectService;
  return { document, project, registry };
}

it("packs of every Texture what an export of the same project packs", async () => {
  const { document, project, registry } = textureProject();
  /** Each Texture's bytes and catalog entry in the game the given export options make. */
  const packedTextures = async (options: Parameters<PreviewBuildHost["exportGameArtifact"]>[0]) => {
    const artifact = await exportProjectGameArtifact(project, document, { ...options, scalability: defaultScalabilitySettings() });
    if (!artifact.ok) throw new Error(artifact.error);
    const { manifest, files } = artifact.value;
    return Object.fromEntries(GUIDS.map((guid) => {
      const entry = manifest.assets.find((asset) => asset.guid === guid)!;
      return [guid, { entry, bytes: files.get(entry.path!) }];
    }));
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
      previewed(await packedTextures(options));
      return { ok: false, error: "Packed." };
    },
    setPreparing: vi.fn(), setPlayOpen: vi.fn(), setSessionPlayScene: vi.fn(), setStartupAlertOpen: vi.fn(), setUnsavedPrompt: vi.fn(),
    appendLog: vi.fn(), showPreviewReport: vi.fn(), loadSaveGameDefinition: async () => null, playFromScene: false,
    traceByteBudget: undefined, projectOpen: true, releaseSceneViewports: async () => true,
  } as unknown as PreviewBuildHost;
  const { result } = renderHook(() => usePreviewBuild(host));
  await act(async () => { await result.current.requestPreviewBuild(); });
  const exported = await packedTextures({ platform: "web", playerFiles: PLAYER_FILES });
  expect(previewed).toHaveBeenCalledExactlyOnceWith(exported);
  // And neither is empty or all pixels.
  expect(Object.fromEntries(GUIDS.map((guid) => [guid, [...exported[guid]!.bytes!]]))).toEqual(Object.fromEntries(GUIDS.map((guid) => [guid, TEXTURES[guid].packs])));
});
