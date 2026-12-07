import type { ProjectDocument, ProjectStorage, SerializedGraph, SerializedScene } from "@haptic/core";
import { getTile, normalizeTilemapPayload, readJournalLines } from "@haptic/assets";
import { resolveJournalLines } from "@haptic/edit";
import { editorQuiet } from "../lib/editor-quiet";
import { lastEnginePluginLoad } from "../lib/engine-plugins";
import type { JournalBuffer } from "../lib/journal-buffer";
import {
  clearDocumentDirtyTrace,
  documentDirtyTrace,
  saveAllProgress,
  saveAllTrace,
} from "../lib/dirty-trace";
import { renderProfile, resetRenderProfile, type RenderProfile } from "../lib/render-profile";
import { shownCompressionState, unfinishedTextureEncodePaths } from "../lib/texture-encode-state";
import { modelThumbnailsBusy } from "../lib/model-thumbnail-queue";
import type { DocumentService } from "../services/document-service";
import type { ProjectService } from "../services/project-service";
import type { SourceControlService } from "../services/source-control-service";
import type { SourceControlSyncService, SyncSnapshot } from "../services/source-control-sync";
import type { DocumentContextValue } from "./document-context-types";

/** What the end-to-end test hooks read from `DocumentProvider`. */
export interface EditorTestHookDeps {
  projectService: ProjectService;
  documentService: DocumentService;
  sourceControl: SourceControlService;
  journalBuffer: JournalBuffer;
  ensureDerived: () => Promise<ProjectStorage>;
  bump: () => void;
  cancelDebouncedSave: () => void;
  projectDocument: () => ProjectDocument | null;
  isProjectDirty: () => boolean;
  runForegroundRescan: () => Promise<void>;
  applyGraphChange: DocumentContextValue["applyGraphChange"];
  applySceneChange: DocumentContextValue["applySceneChange"];
  applyAssetDocumentChange: DocumentContextValue["applyAssetDocumentChange"];
  updateProjectSettings: DocumentContextValue["updateProjectSettings"];
  sourceControlSync: SourceControlSyncService;
}

/** `__hapticSourceControlSync`: Integrated mode's sync, and the in-memory remote behind a repository URL. */
export interface SourceControlSyncTestHook {
  service: SourceControlSyncService;
  snapshot: () => SyncSnapshot;
  /** Commits `changes` (null removes a file) to the repository's branch as a teammate pushing. */
  teammateCommit: (repositoryUrl: string, changes: Record<string, string | null>, message?: string, branch?: string) => Promise<string>;
  /** A file's text on the repository's branch, or null. */
  remoteText: (repositoryUrl: string, path: string, branch?: string) => Promise<string | null>;
  /** The message of the branch's newest commit on the remote, or null before the first push. */
  remoteHeadMessage: (repositoryUrl: string, branch?: string) => Promise<string | null>;
}

/**
 * Test Mode only: installs `globalThis.__hapticTest`, the hooks end-to-end
 * tests drive the editor through, `__hapticSourceControl` and
 * `__hapticSourceControlSync`. Returns the uninstall.
 */
export function installEditorTestHooks(deps: EditorTestHookDeps): () => void {
  const {
    projectService,
    documentService,
    sourceControl,
    journalBuffer,
    ensureDerived,
    bump,
    cancelDebouncedSave,
    projectDocument,
    isProjectDirty,
    runForegroundRescan,
    applyGraphChange,
    applySceneChange,
    applyAssetDocumentChange,
    updateProjectSettings,
    sourceControlSync,
  } = deps;
  const host = globalThis as {
    __hapticTest?: {
      ensureMainGraphOpen: () => Promise<boolean>;
      nudgeActiveGraphNode: () => Promise<boolean>;
      cancelDebouncedSave: () => void;
      /** A game covers the editor, so its background work waits (`editor-quiet`). */
      editorQuiet: () => boolean;
      assetLoading: () => { sources: ReturnType<import("@haptic/assets").AssetLoadingService["snapshot"]>; storage: import("@haptic/core").StorageReadMetrics | null; chunks: ReturnType<import("@haptic/assets").AccountedPayloadLoader["snapshot"]> | null; requestedPayloadBytes: number };
      trimAssetSources: () => void;
      activeGraphNodePosition: () => { x: number; y: number } | null;
      hasRecoveryJournal: () => Promise<boolean>;
      /** Move the first scene actor by a fixed delta through the command layer. */
      nudgeActiveSceneActor: () => Promise<boolean>;
      activeSceneActorPosition: () => [number, number, number] | null;
      injectTestGamepad: (pad: {
        index?: number;
        axes?: number[];
        buttons?: number[];
      } | null) => void;
      setMainGraphContent: (graph: SerializedGraph) => Promise<boolean>;
      setMainGraphComponents: (
        components: SerializedGraph["components"],
      ) => Promise<boolean>;
      setActiveSceneContent: (scene: SerializedScene) => Promise<boolean>;
      /** Patches Project Settings as one undoable edit, as a settings page does. */
      updateProjectSettings: (settings: Partial<ProjectDocument["settings"]>) => void;
      activeSceneContent: () => SerializedScene | null;
      /** Edits the open asset document of `path` (a Material, a Tileset) as its editor would: unsaved, one Undo step. */
      setOpenAssetDocument: (path: string, content: Record<string, unknown>) => Promise<boolean>;
      /** A copy of the open document of `path` (a Scene Layer tab holds its editor scene), or null when it is not open. */
      openDocumentContent: (path: string) => unknown;
      guidForPath: (path: string) => string | null;
      readAssetChunk: (path: string, chunkId: string) => Promise<Uint8Array | null>;
      projectStartupSceneGuid: () => string;
      pluginGuids: () => string[];
      enginePluginLoad: () => {
        entries: number;
        errors: string[];
      };
      activeTilemapTile: (gx: number, gy: number) => number | null;
      /** Rewrites a project file as a change outside the editor would: with `bytes`, or with its own bytes. */
      touchAssetOnDisk: (path: string, bytes?: number[]) => Promise<void>;
      runForegroundRescan: () => Promise<void>;
      documentDirtyTrace: () => { kind: string; id: string; via?: string }[];
      clearDocumentDirtyTrace: () => void;
      saveAllProgress: typeof saveAllProgress;
      saveAllTrace: () => {
        ok: boolean;
        reason: string;
        dirtyBefore: number;
        dirtyAfter: number;
        error?: string;
      } | null;
      dirtyDocuments: () => { kind: string; id: string }[];
      /** Per-region React commits since the last reset (editor-edit profiling builds). */
      renderProfile: () => RenderProfile;
      resetRenderProfile: () => void;
      /** Texture alignment passes run and queued, and the Textures they requeued. */
      textureAlignment: () => { runs: number; pending: number; requeued: string[] };
      /** Texture paths whose KTX2 encode is still pending or running. */
      pendingTextureEncodes: () => string[];
      /** Whether a Content Browser thumbnail capture is queued or running on the shared Engine. */
      thumbnailsBusy: () => boolean;
      textureEncodeState: (path: string) => {
        compressionState: string | null;
        encodeError: string | null;
        hasPixels: boolean;
        /** Committed encode (`payload.ktx2ChunkId`) for reading its KTX2 header. */
        ktx2ChunkId: string | null;
      } | null;
    };
    __hapticSourceControl?: SourceControlService;
    __hapticSourceControlSync?: SourceControlSyncTestHook;
  };
  host.__hapticSourceControl = sourceControl;
  host.__hapticSourceControlSync = {
    service: sourceControlSync,
    snapshot: () => sourceControlSync.getSnapshot(),
    teammateCommit: async (repositoryUrl, changes, message, branch = "main") => {
      const { testRemote } = await import("../services/source-control-sync-port");
      return (await testRemote(repositoryUrl)).commit(changes, message, branch);
    },
    remoteText: async (repositoryUrl, path, branch = "main") => {
      const { testRemote } = await import("../services/source-control-sync-port");
      const remote = await testRemote(repositoryUrl);
      const head = remote.branches.get(branch);
      const bytes = head ? remote.get(head).files.get(path) : undefined;
      return bytes ? new TextDecoder().decode(bytes) : null;
    },
    remoteHeadMessage: async (repositoryUrl, branch = "main") => {
      const { testRemote } = await import("../services/source-control-sync-port");
      const remote = await testRemote(repositoryUrl);
      const head = remote.branches.get(branch);
      return head ? remote.get(head).message : null;
    },
  };
  host.__hapticTest = {
    assetLoading: () => ({ sources: projectService.assetLoadingService.snapshot(), storage: projectService.storagePort.getReadMetrics?.() ?? null, chunks: projectService.registry?.payloadLoader.snapshot() ?? null, requestedPayloadBytes: projectService.registry?.accountedPayloadBytes ?? 0 }),
    trimAssetSources: () => projectService.assetLoadingService.trim({ force: true }),
    editorQuiet,
    cancelDebouncedSave,
    activeGraphNodePosition: () => {
      const doc = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "graph" && entry.content,
      );
      const graph = doc?.content as SerializedGraph | undefined;
      return graph?.nodes[0]?.position
        ? { ...graph.nodes[0].position }
        : null;
    },
    hasRecoveryJournal: async () => {
      const guid = projectService.guid;
      if (!guid) return false;
      const derived = await ensureDerived();
      return journalBuffer.afterFlush(guid, async () =>
        resolveJournalLines(await readJournalLines(derived, guid)).length > 0,
      );
    },
    /** Open main graph without activating it (avoids GraphEditor stomping edits). */
    ensureMainGraphOpen: async () => {
      const candidates = [
        "assets/Mannequin.class.hasset",
        "assets/main.class.hasset",
      ];
      const existing = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "graph",
      );
      if (existing?.content != null) return true;
      const registry = projectService.registry;
      const path =
        existing?.ref.path ?? candidates.find((candidate) =>
          registry?.list().some((asset) => asset.path === candidate),
        ) ?? candidates[0]!;
      const id = `graph:${path}`;
      if (documentService.getState().openDocuments.get(id)?.content == null) {
        await documentService.openDocument(
          projectService,
          { kind: "graph", path, label: path.split("/").pop() ?? path },
          null,
          false,
        );
        bump();
      }
      return documentService.getState().openDocuments.get(id)?.content != null;
    },
    nudgeActiveGraphNode: async () => {
      const openDocuments = documentService.getState().openDocuments;
      const id = [...openDocuments.values()].find((d) => d.ref.kind === "graph")
        ?.id;
      if (!id) return false;
      const doc = openDocuments.get(id);
      if (!doc?.content) return false;
      const graph = structuredClone(doc.content as SerializedGraph);
      if (!graph.nodes[0]) return false;
      graph.nodes[0] = {
        ...graph.nodes[0],
        position: {
          x: graph.nodes[0].position.x + 42,
          y: graph.nodes[0].position.y + 17,
        },
      };
      return applyGraphChange(id, graph);
    },
    activeSceneActorPosition: () => {
      const doc = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "scene" && entry.content,
      );
      const scene = doc?.content as SerializedScene | undefined;
      const position = scene?.actors[0]?.transform.position;
      return position ? [...position] : null;
    },
    nudgeActiveSceneActor: async () => {
      const openDocuments = documentService.getState().openDocuments;
      const id = [...openDocuments.values()].find((d) => d.ref.kind === "scene")
        ?.id;
      if (!id) return false;
      const doc = openDocuments.get(id);
      if (!doc?.content) return false;
      const scene = structuredClone(doc.content as SerializedScene);
      const actor = scene.actors[0];
      if (!actor) return false;
      const [x, y, z] = actor.transform.position;
      scene.actors[0] = {
        ...actor,
        transform: {
          ...actor.transform,
          position: [x + 1.5, y, z],
        },
      };
      return applySceneChange(id, scene);
    },
    injectTestGamepad: (pad) => {
      const globalHost = globalThis as {
        __hapticTestGamepad?: {
          index: number;
          axes: number[];
          buttons: number[];
        };
      };
      if (!pad) {
        delete globalHost.__hapticTestGamepad;
        return;
      }
      globalHost.__hapticTestGamepad = {
        index: pad.index ?? 0,
        axes: pad.axes ?? [0, 0, 0, 0],
        buttons: pad.buttons ?? [0, 0, 0, 0],
      };
    },
    /** Replace the main graph so Preview compiles a known script. */
    setMainGraphContent: async (graph: SerializedGraph) => {
      const candidates = [
        "assets/Mannequin.class.hasset",
        "assets/main.class.hasset",
      ];
      const openGraph = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "graph",
      );
      const path =
        openGraph?.ref.path ??
        candidates.find((candidate) =>
          projectService.registry
            ?.list()
            .some((asset) => asset.path === candidate),
        ) ??
        candidates[0]!;
      const id = `graph:${path}`;
      if (!documentService.getState().openDocuments.has(id)) {
        await documentService.openDocument(
          projectService,
          { kind: "graph", path, label: path.split("/").pop() ?? path },
          null,
          false,
        );
      }
      documentService.updateGraph(id, graph);
      bump();
      return true;
    },
    setMainGraphComponents: async (components) => {
      const openGraph = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "graph" && entry.content,
      );
      if (!openGraph?.content) return false;
      const graph = structuredClone(openGraph.content as SerializedGraph);
      graph.components = structuredClone(components);
      return applyGraphChange(openGraph.id, graph);
    },
    setOpenAssetDocument: async (path, content) => {
      const open = [...documentService.getState().openDocuments.values()].find((entry) => entry.ref.path === path && entry.content);
      if (!open) return false;
      await applyAssetDocumentChange(open.id, structuredClone(content));
      return true;
    },
    openDocumentContent: (path) => {
      const content = [...documentService.getState().openDocuments.values()].find((entry) => entry.ref.path === path)?.content;
      return content ? structuredClone(content) : null;
    },
    activeSceneContent: () => {
      const scene = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "scene",
      )?.content;
      return scene ? structuredClone(scene as SerializedScene) : null;
    },
    setActiveSceneContent: async (scene) => {
      const openScene = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "scene",
      );
      if (!openScene) return false;
      return applySceneChange(openScene.id, structuredClone(scene));
    },
    updateProjectSettings: (settings) => updateProjectSettings(structuredClone(settings)),
    guidForPath: (path: string) => projectService.guidForPath(path),
    readAssetChunk: (path: string, chunkId: string) =>
      projectService.readAssetChunk(path, chunkId),
    textureAlignment: () => projectService.textureAlignmentState,
    pendingTextureEncodes: () =>
      unfinishedTextureEncodePaths(projectService.registry?.list() ?? [], projectService.textureEncodingGuids),
    thumbnailsBusy: modelThumbnailsBusy,
    textureEncodeState: (path: string) => {
      const asset = projectService.registry
        ?.list()
        .find((entry) => entry.path === path);
      if (!asset) return null;
      const state = shownCompressionState(
        asset.header.payload.compressionState,
        projectService.textureEncodingGuids.has(asset.header.guid),
      );
      const encodeError = asset.header.payload.encodeError;
      const ktx2ChunkId = asset.header.payload.ktx2ChunkId;
      return {
        compressionState: state,
        encodeError: typeof encodeError === "string" ? encodeError : null,
        hasPixels: asset.header.chunks.some(
          (chunk) => chunk.kind === "pixels" || chunk.id === "pixels",
        ),
        ktx2ChunkId: typeof ktx2ChunkId === "string" ? ktx2ChunkId : null,
      };
    },
    projectStartupSceneGuid: () =>
      projectDocument()?.settings.startupSceneGuid?.trim() ?? "",
    pluginGuids: () =>
      projectService.plugins.map((plugin) => plugin.pluginGuid),
    enginePluginLoad: () => ({ ...lastEnginePluginLoad }),
    activeTilemapTile: (gx: number, gy: number) => {
      const doc = [...documentService.getState().openDocuments.values()].find(
        (entry) => entry.ref.kind === "tilemap" && entry.content,
      );
      if (!doc?.content) return null;
      const map = normalizeTilemapPayload(doc.content);
      const layerId = map.layers[0]?.id;
      if (!layerId) return null;
      return getTile(map, layerId, gx, gy);
    },
    touchAssetOnDisk: async (path: string, bytes?: number[]) => {
      const storage = projectService.storagePort;
      if (bytes) {
        await storage.writeBinary(path, new Uint8Array(bytes));
        return;
      }
      if (!(await storage.exists(path))) return;
      await storage.writeBinary(path, await storage.readBinary(path));
    },
    runForegroundRescan: () => runForegroundRescan(),
    documentDirtyTrace,
    clearDocumentDirtyTrace,
    saveAllProgress,
    saveAllTrace,
    renderProfile,
    resetRenderProfile,
    dirtyDocuments: () => [
      ...documentService.getDirtyDocuments().map((doc) => ({
        kind: doc.ref.kind,
        id: doc.id,
      })),
      ...(isProjectDirty() ? [{ kind: "project", id: "project" }] : []),
    ],
  };
  return () => {
    delete host.__hapticTest;
    delete host.__hapticSourceControl;
    delete host.__hapticSourceControlSync;
    delete (globalThis as { __hapticTestGamepad?: unknown })
      .__hapticTestGamepad;
  };
}
