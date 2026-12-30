import { useCallback, useEffect, useMemo, type RefObject } from "react";
import type {
  AssetDocumentKind,
  PluginEnableOverride,
  ProjectDocument,
  ProjectStorage,
  SerializedGraph,
} from "@haptic/core";
import { documentId } from "@haptic/core";
import { derivedDataRoot, type AssetLoadScopeOptions, type AssetLoadState } from "@haptic/assets";
import type { ExportArtifact } from "@haptic/exporter";
import { requeueWithEditLock } from "../lib/document-lock-apply";
import { assertWritableUnderLock, lockedWriteRefusal } from "../lib/locked-writes";
import {
  createProjectPluginAndRevealContent,
  isPluginDocumentReadOnly,
} from "../lib/plugin-ui";
import type { DocumentContent, DocumentService } from "../services/document-service";
import type { ExportGameArtifactOptions } from "../services/export-game-artifact";
import { deviceScalability } from "../lib/device-render-settings";
import { ensureEnginePluginStorage } from "../lib/engine-plugins";
import type { PluginImportOptions, ProjectService } from "../services/project-service";
import type { SourceControlService } from "../services/source-control-service";
import type { OpenGraphChecks } from "../services/open-graph-checks";
import type { DocumentActions } from "./document-context-types";

export interface ProjectAssetActionDeps {
  projectService: ProjectService;
  documentService: DocumentService;
  graphChecks: Pick<OpenGraphChecks, "show">;
  sourceControlRef: RefObject<SourceControlService>;
  projectDocumentRef: RefObject<ProjectDocument | null>;
  ensureDerived: () => Promise<ProjectStorage>;
  /** Re-derives the document context value. */
  bump: () => void;
  /** Advances `registryEpoch`. */
  bumpRegistry: () => void;
  scheduleDebouncedSave: () => void;
  /** `content` is now what the file at `path` holds: its open tab's saved content. */
  noteFileWritten: (path: string, content: DocumentContent) => void;
  closeDocumentsForPaths: DocumentActions["closeDocumentsForPaths"];
  followReplacedFolder: DocumentActions["followReplacedFolder"];
}

/**
 * Actions that hand project plugins, derived data, texture encoding, asset
 * loading, asset chunks and export to ProjectService. Every callback keeps
 * its identity for the provider's lifetime.
 */
export function useProjectAssetActions({
  projectService,
  documentService,
  graphChecks,
  sourceControlRef,
  projectDocumentRef,
  ensureDerived,
  bump,
  bumpRegistry,
  scheduleDebouncedSave,
  noteFileWritten,
  closeDocumentsForPaths,
  followReplacedFolder,
}: ProjectAssetActionDeps) {
  const applyPluginOverrides = useCallback(
    async (overrides: Record<string, PluginEnableOverride>) => {
      await projectService.applyPluginOverrides(overrides);
      bump();
    },
    [bump, projectService],
  );

  const deleteProjectPlugin = useCallback(
    async (guid: string) => {
      const plugin = projectService.plugins.find((entry) => entry.pluginGuid === guid && entry.source === "project");
      // As for a deleted asset: a tab left open would write its file back into the deleted folder.
      if (plugin) {
        const paths = [...projectService.registry?.list() ?? [], ...documentService.getOpenDocumentsOrdered().map((doc) => doc.ref)].map(({ path }) => path);
        closeDocumentsForPaths(paths.filter((path) => path.startsWith(`${plugin.folderPath}/`)));
      }
      await projectService.deleteProjectPlugin(guid);
      bump();
    },
    [bump, closeDocumentsForPaths, documentService, projectService],
  );

  const exportPlugin = useCallback(
    (guid: string) => projectService.exportPlugin(guid),
    [projectService],
  );

  const importPlugin = useCallback(
    async (bytes: Uint8Array, decision?: "keep" | "replace", options?: PluginImportOptions) => {
      const result = await projectService.importPlugin(bytes, decision, options);
      if (result.status === "imported") await followReplacedFolder(result.descriptor.folderPath);
      bump();
      return result;
    },
    [bump, followReplacedFolder, projectService],
  );

  const reloadEnginePlugins = useCallback(async () => {
    projectService.setEnginePluginStorage(await ensureEnginePluginStorage());
    await projectService.reloadEnginePlugins();
    bump();
  }, [bump, projectService]);

  const readProjectDerivedText = useCallback(async (projectGuid: string, name: string) => {
    const storage = await ensureDerived();
    const path = `${derivedDataRoot(projectGuid)}/${name}`;
    return await storage.exists(path) ? storage.readText(path) : null;
  }, [ensureDerived]);

  const writeProjectDerivedText = useCallback(async (projectGuid: string, name: string, text: string) => {
    await (await ensureDerived()).writeText(`${derivedDataRoot(projectGuid)}/${name}`, text);
  }, [ensureDerived]);

  // A retry writes the Texture's file, so one someone else has locked waits.
  const retryFailedTextureEncoding = useCallback(async () => {
    const count = await projectService.retryAllFailedTextureEncoding((path) => sourceControlRef.current.lockedByOther(path) !== null);
    bump();
    return count;
  }, [bump, projectService, sourceControlRef]);

  const reclaimUnusedProjectStorage = useCallback(async () => {
    const result = await projectService.reclaimUnusedBlobs();
    bump();
    return result;
  }, [bump, projectService]);

  const retryTextureEncoding = useCallback(
    async (
      guid: string,
      options?: { maxDimension?: number; force?: boolean; payload?: Record<string, unknown> },
    ) => {
      const ok = await requeueWithEditLock(
        sourceControlRef.current,
        projectService.registry?.getByGuid(guid)?.path,
        () => projectService.retryTextureEncoding(guid, options),
      );
      bump();
      return ok;
    },
    [bump, projectService, sourceControlRef],
  );

  const textureAlignmentStale = useCallback<ProjectService["textureAlignmentStale"]>(
    (guid, usage) => projectService.textureAlignmentStale(guid, usage),
    [projectService],
  );

  // Writes the Texture's emission into its file (also when a rectangular light first shows it).
  const prepareAreaEmission = useCallback<ProjectService["prepareAreaEmission"]>(async (guid, options) => {
    const path = projectService.registry?.getByGuid(guid)?.path;
    if (path !== undefined) assertWritableUnderLock(sourceControlRef.current, path);
    await projectService.prepareAreaEmission(guid, options);
    bump();
  }, [bump, projectService, sourceControlRef]);

  // Rewrites the Texture file, so a written conversion locks it like a re-encode.
  const reconvertHdrEnvironment = useCallback<ProjectService["reconvertHdrEnvironment"]>(async (guid, faceSize, options) => {
    const written = await requeueWithEditLock(
      sourceControlRef.current,
      projectService.registry?.getByGuid(guid)?.path,
      () => projectService.reconvertHdrEnvironment(guid, faceSize, options),
    );
    bump();
    return written;
  }, [bump, projectService, sourceControlRef]);

  const onSessionDiagnostic = useCallback(
    (listener: (line: string) => void) => projectService.onDiagnostic(listener),
    [projectService],
  );

  const setShowPluginContent = useCallback(
    (show: boolean) => {
      documentService.setShowPluginContent(show);
      scheduleDebouncedSave();
      bumpRegistry();
    },
    [bumpRegistry, documentService, scheduleDebouncedSave],
  );

  const createProjectPlugin = useCallback(
    async (displayName: string) =>
      createProjectPluginAndRevealContent(
        (name) => projectService.createProjectPlugin(name),
        setShowPluginContent,
        displayName,
      ),
    [projectService, setShowPluginContent],
  );

  const exportProject = useCallback(async (snapshot?: ProjectDocument) => {
    return projectService.exportZip(snapshot);
  }, [projectService]);

  // The export pipeline (closure, compile, pack) loads on first export.
  const exportGameArtifact = useCallback(
    async (options: Omit<ExportGameArtifactOptions, "scalability">) => {
      const current = projectDocumentRef.current;
      const { exportProjectGameArtifact } = await import("../services/export-game-artifact");
      // Its compile shows the open graphs' problems, as Play's does.
      const shown = graphChecks.show();
      // Packaging and Preview Build start the game with this device's Scalability, except the groups the project sets.
      const result = await exportProjectGameArtifact(projectService, current, { ...options, scalability: deviceScalability() });
      await shown;
      return result;
    },
    [graphChecks, projectService, projectDocumentRef],
  );

  const zipExportedGame = useCallback(async (artifact: ExportArtifact) => {
    const { zipExportInBackground } = await import("@haptic/exporter/desktop-package-client");
    return zipExportInBackground(artifact.files);
  }, []);

  const textureUsageBlockedReason = useCallback(
    (guid: string): string | null => {
      const registry = projectService.registry;
      const asset = registry?.getByGuid(guid);
      if (!asset || asset.header.type !== "Texture") return null;
      if (
        registry?.getRoot(asset.rootId)?.readOnly ||
        isPluginDocumentReadOnly(projectService.plugins, asset.path)
      ) {
        return "The Texture is read-only.";
      }
      const sourceControl = sourceControlRef.current;
      // Read-only under another user's lock, and after Edit Anyway too: a
      // re-encode writes the file, which no edit may while their lock holds.
      if (sourceControl.isDocumentReadOnly(asset.path) || sourceControl.lockedByOther(asset.path)) {
        const owner = sourceControl.lockForPath(asset.path)?.ownerName;
        return owner ? `The Texture is locked by ${owner}.` : "The Texture is locked.";
      }
      return null;
    },
    [projectService, sourceControlRef],
  );

  // An open Texture tab may show an unsaved Details edit that already
  // re-encoded; the texture alignment pass must not undo it with the saved settings.
  useEffect(() => {
    projectService.setOpenTexturePayload((guid) => {
      const asset = projectService.registry?.getByGuid(guid);
      if (!asset) return undefined;
      const open = documentService
        .getState()
        .openDocuments.get(documentId({ kind: "texture", path: asset.path }));
      return (open?.content as Record<string, unknown> | null | undefined) ?? undefined;
    });
    return () => projectService.setOpenTexturePayload(null);
  }, [documentService, projectService]);

  // An import that adds to an asset the project has (a Font's representation, the bones a rig adds to its Skeleton)
  // writes that asset's file at once, so someone else's lock refuses it.
  useEffect(() => {
    projectService.setAssetWriteRefusal((path) => lockedWriteRefusal(sourceControlRef.current, path));
    return () => projectService.setAssetWriteRefusal(null);
  }, [projectService, sourceControlRef]);

  const createAssetLoadScope = useCallback(
    (owner: string, options?: AssetLoadScopeOptions) => projectService.createAssetLoadScope(owner, options),
    [projectService],
  );

  const getAssetLoadState = useCallback(
    (guid: string): AssetLoadState => projectService.registry
      ? projectService.assetLoadingService.getLoadState(guid)
      : "unloaded",
    [projectService],
  );

  const onAssetFailuresForgotten = useCallback(
    (listener: () => void) => projectService.registry ? projectService.assetLoadingService.onFailuresForgotten(listener) : () => {},
    [projectService],
  );

  // These write the asset's file at once, so someone else's lock refuses them.
  const writeSceneNavmeshChunk = useCallback(
    async (path: string, bytes: Uint8Array, payload: Record<string, unknown>) => {
      assertWritableUnderLock(sourceControlRef.current, path);
      await projectService.writeSceneNavmeshChunk(path, bytes, payload);
      noteFileWritten(path, payload);
    },
    [noteFileWritten, projectService, sourceControlRef],
  );

  const writeSceneAudioReverbChunk = useCallback(
    async (path: string, bytes: Uint8Array, payload: Record<string, unknown>) => {
      assertWritableUnderLock(sourceControlRef.current, path);
      return projectService.writeSceneAudioReverbChunk(path, bytes, payload);
    },
    [projectService, sourceControlRef],
  );

  const stageSceneAudioReverb = useCallback(
    (path: string, bytes: Uint8Array, payload: Record<string, unknown>) => projectService.stageSceneAudioReverb(path, bytes, payload),
    [projectService],
  );
  const stagedSceneAudioReverb = useCallback(
    (guid: string, payload: Record<string, unknown>) => projectService.stagedSceneAudioReverb(guid, payload),
    [projectService],
  );

  const loadAssetDocument = useCallback(
    async (
      kind: AssetDocumentKind,
      path: string,
    ): Promise<unknown | null> => {
      const openDoc = documentService
        .getState()
        .openDocuments.get(documentId({ kind, path }));
      if (openDoc?.content) return openDoc.content;
      const { registry } = projectService;
      const asset = registry?.getByPath(path);
      try {
        return await projectService.loadDocument(kind, path, {
          scope: documentService.getAssetLoadScope(documentService.getState().activeDocumentId ?? ""),
        });
      } catch (error) {
        if (asset && await registry?.isDeletedAfterWrites(asset)) return null;
        console.error(`[editor] failed to load ${kind} ${path}`, error);
        return null;
      }
    },
    [documentService, projectService],
  );

  const loadGraphDocument = useCallback(
    async (path: string): Promise<SerializedGraph | null> => {
      const openDoc = documentService
        .getState()
        .openDocuments.get(documentId({ kind: "graph", path }));
      if (openDoc?.content) return openDoc.content as SerializedGraph;
      try {
        return (await projectService.loadDocument(
          "graph",
          path,
        )) as SerializedGraph;
      } catch (error) {
        console.error(`[place] failed to load class ${path}`, error);
        return null;
      }
    },
    [documentService, projectService],
  );

  const actions = useMemo(
    (): Pick<
      DocumentActions,
      | "setShowPluginContent"
      | "applyPluginOverrides"
      | "createProjectPlugin"
      | "deleteProjectPlugin"
      | "exportPlugin"
      | "importPlugin"
      | "reloadEnginePlugins"
      | "readProjectDerivedText"
      | "writeProjectDerivedText"
      | "retryFailedTextureEncoding"
      | "reclaimUnusedProjectStorage"
      | "prepareAreaEmission"
      | "reconvertHdrEnvironment"
      | "retryTextureEncoding"
      | "textureAlignmentStale"
      | "textureUsageBlockedReason"
      | "onSessionDiagnostic"
      | "exportProject"
      | "exportGameArtifact"
      | "zipExportedGame"
      | "createAssetLoadScope"
      | "getAssetLoadState"
      | "onAssetFailuresForgotten"
      | "writeSceneNavmeshChunk"
      | "writeSceneAudioReverbChunk"
      | "stageSceneAudioReverb"
      | "stagedSceneAudioReverb"
      | "loadAssetDocument"
      | "loadGraphDocument"
    > => ({
      setShowPluginContent,
      applyPluginOverrides,
      createProjectPlugin,
      deleteProjectPlugin,
      exportPlugin,
      importPlugin,
      reloadEnginePlugins,
      readProjectDerivedText,
      writeProjectDerivedText,
      retryFailedTextureEncoding,
      reclaimUnusedProjectStorage,
      prepareAreaEmission,
      reconvertHdrEnvironment,
      retryTextureEncoding,
      textureAlignmentStale,
      textureUsageBlockedReason,
      onSessionDiagnostic,
      exportProject,
      exportGameArtifact,
      zipExportedGame,
      createAssetLoadScope,
      getAssetLoadState,
      onAssetFailuresForgotten,
      writeSceneNavmeshChunk,
      writeSceneAudioReverbChunk,
      stageSceneAudioReverb,
      stagedSceneAudioReverb,
      loadAssetDocument,
      loadGraphDocument,
    }),
    [
      setShowPluginContent,
      applyPluginOverrides,
      createProjectPlugin,
      deleteProjectPlugin,
      exportPlugin,
      importPlugin,
      reloadEnginePlugins,
      readProjectDerivedText,
      writeProjectDerivedText,
      retryFailedTextureEncoding,
      reclaimUnusedProjectStorage,
      prepareAreaEmission,
      reconvertHdrEnvironment,
      retryTextureEncoding,
      textureAlignmentStale,
      textureUsageBlockedReason,
      onSessionDiagnostic,
      exportProject,
      exportGameArtifact,
      zipExportedGame,
      createAssetLoadScope,
      getAssetLoadState,
      onAssetFailuresForgotten,
      writeSceneNavmeshChunk,
      writeSceneAudioReverbChunk,
      stageSceneAudioReverb,
      stagedSceneAudioReverb,
      loadAssetDocument,
      loadGraphDocument,
    ],
  );

  return { actions };
}
