import { useEffect, useRef, useState } from "react";
import { normalizeModelPayload } from "@haptic/assets";
import { resolvePixelsPerUnit, type SerializedScene } from "@haptic/core";
import { useDocumentActions, useProjectState, useRegistryState } from "../context/document-context";
import { createNavigationPreviewHost, type NavigationPreviewHost } from "../services/navigation-preview-host";

/** How long a Scene with a Dynamic NavMesh must stay as it is before its preview is built again. */
const PREVIEW_DELAY_MS = 400;

/** The Models that Mesh components of a Scene show. */
function modelGuidsOf(scene: SerializedScene): Set<string> {
  return new Set(scene.actors.flatMap((actor) => actor.components).flatMap(({ classId, properties }) =>
    classId === "MeshComponent" && typeof properties.assetGuid === "string" && properties.assetGuid ? [properties.assetGuid] : []));
}

/**
 * What a game builds of `scene`, whose NavMesh is Dynamic, as a bake's bytes: made in a worker by the game's own code
 * once the Scene has rested a moment. Null for no Scene, and until the first one is there.
 */
export function useNavigationPreview(scene: SerializedScene | null, onError: (error: unknown) => void): Uint8Array | null {
  const { readAssetChunk, collectEditorTilemapContent, collectEditorSpritePayloads } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { projectDocument } = useProjectState();
  const pixelsPerUnit = resolvePixelsPerUnit(projectDocument?.settings.twoD.pixelsPerUnit);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const host = useRef<NavigationPreviewHost | null>(null);
  const latest = useRef({ readAssetChunk, collectEditorTilemapContent, collectEditorSpritePayloads, assetRegistry, onError });
  latest.current = { readAssetChunk, collectEditorTilemapContent, collectEditorSpritePayloads, assetRegistry, onError };
  const on = scene !== null;
  useEffect(() => {
    if (!on) return;
    return () => {
      host.current?.terminate();
      host.current = null;
      setBytes(null);
    };
  }, [on]);
  useEffect(() => {
    void registryEpoch;
    if (!scene) return;
    let current = true;
    const build = async () => {
      const { assetRegistry, collectEditorTilemapContent, collectEditorSpritePayloads } = latest.current;
      const [{ tilemaps, tilesets }, sprites] = await Promise.all([collectEditorTilemapContent(scene), collectEditorSpritePayloads(scene)]);
      if (!current) return;
      const revisions: Record<string, string> = {};
      for (const guid of modelGuidsOf(scene)) {
        const revision = assetRegistry?.getByGuid(guid)?.locator?.revision;
        if (revision !== undefined) revisions[guid] = revision;
      }
      host.current ??= createNavigationPreviewHost(async (guid) => {
        const asset = latest.current.assetRegistry?.getByGuid(guid), source = asset && await latest.current.readAssetChunk(asset.path, "source");
        return source ? { source, payload: normalizeModelPayload(asset.header.payload ?? {}) } : null;
      });
      const built = await host.current.build({ scene, tilemaps, tilesets, sprites, pixelsPerUnit }, revisions);
      if (current && built) setBytes(built);
    };
    const timer = setTimeout(() => {
      build().catch((error: unknown) => {
        // A worker that failed answers nothing more: the next edit starts another.
        host.current?.terminate();
        host.current = null;
        if (current) latest.current.onError(error);
      });
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [pixelsPerUnit, registryEpoch, scene]);
  return bytes;
}
