import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeSceneStreamingProperties, resolvePixelsPerUnit, type SerializedScene } from "@haptic/core";
import { normalizeModelPayload, readGltfPositionBounds } from "@haptic/assets";
import { sceneContentBounds } from "@haptic/render";
import { Button } from "@haptic/ui/components/button";
import { FieldDescription } from "@haptic/ui/components/field";
import { useDocumentActions, useProjectState, useRegistryState } from "../context/document-context";

type Bounds = NonNullable<ReturnType<typeof sceneContentBounds>>;

/** Measures a Scene's content as it is open, or else as it is saved; null when nothing in it has a size. */
function useSceneContentBounds(): (sceneGuid: string) => Promise<Bounds | null> {
  const { loadAssetDocument, getOpenDocuments, collectEditorModelBytes, collectEditorSpritePayloads, collectEditorTilemapContent } = useDocumentActions();
  const { assetRegistry } = useRegistryState(), { projectDocument } = useProjectState();
  return useCallback(async (sceneGuid) => {
    const path = assetRegistry?.getByGuid(sceneGuid)?.path;
    if (!path) return null;
    const scene = (getOpenDocuments().find((doc) => doc.ref.path === path)?.content ?? await loadAssetDocument("scene", path)) as SerializedScene | null;
    if (!scene) return null;
    const [sources, sprites, { tilemaps }] = await Promise.all([collectEditorModelBytes(scene), collectEditorSpritePayloads(scene), collectEditorTilemapContent(scene)]);
    const models = new Map([...sources].flatMap(([guid, bytes]) => {
      const bounds = readGltfPositionBounds(bytes, normalizeModelPayload(assetRegistry?.getByGuid(guid)?.header.payload).importScale);
      return bounds ? [[guid, bounds] as const] : [];
    }));
    return sceneContentBounds(scene, { models, sprites, tilemaps, pixelsPerUnit: resolvePixelsPerUnit(projectDocument?.settings.twoD.pixelsPerUnit) });
  }, [assetRegistry, collectEditorModelBytes, collectEditorSpritePayloads, collectEditorTilemapContent, getOpenDocuments, loadAssetDocument, projectDocument]);
}

/**
 * Beside the bounds rows of a Scene Streaming component: **Fit Bounds to Target Scene**, shown with Auto Load on. It
 * also fits them by itself when another Target Scene is chosen here, unless the author edited them.
 */
export function SceneStreamingBoundsField({ componentId, properties, onFit }: {
  componentId: string;
  properties: Record<string, unknown>;
  onFit: (bounds: { boundsCenter: number[]; boundsSize: number[]; boundsEdited: false }) => void;
}) {
  const { sceneGuid, boundsEdited, autoLoad, boundsCenter, boundsSize } = normalizeSceneStreamingProperties(properties);
  const measure = useSceneContentBounds();
  const latest = useRef({ sceneGuid, boundsEdited, onFit, current: "" });
  latest.current = { sceneGuid, boundsEdited, onFit, current: JSON.stringify([boundsCenter, boundsSize]) };
  const [state, setState] = useState<"idle" | "fitting" | "empty" | "failed">("idle");
  const run = useRef(0);
  const fit = useCallback(async (byItself: boolean) => {
    const turn = ++run.current, guid = latest.current.sceneGuid;
    setState("fitting");
    let bounds: Bounds | null = null, failed = false;
    try { bounds = await measure(guid); } catch { failed = true; }
    // A newer fit, another Target Scene or a closed card took its place.
    if (turn !== run.current) return;
    setState(failed ? "failed" : bounds ? "idle" : "empty");
    if (!bounds || latest.current.sceneGuid !== guid || (byItself && latest.current.boundsEdited)) return;
    if (!latest.current.boundsEdited && latest.current.current === JSON.stringify([bounds.center, bounds.size])) return;
    latest.current.onFit({ boundsCenter: bounds.center, boundsSize: bounds.size, boundsEdited: false });
  }, [measure]);
  const fitLatest = useRef(fit);
  fitLatest.current = fit;
  const shown = useRef(sceneGuid);
  useEffect(() => {
    if (shown.current === sceneGuid) return;
    shown.current = sceneGuid;
    run.current++;
    setState("idle");
    if (sceneGuid && !latest.current.boundsEdited) void fitLatest.current(true);
  }, [sceneGuid]);
  useEffect(() => () => { run.current++; }, []);
  if (!autoLoad) return null;
  return (
    <div className="flex flex-col gap-1 p-2">
      <Button type="button" variant="outline" size="sm" className="w-full" disabled={!sceneGuid || state === "fitting"} onClick={() => void fit(false)}
        data-testid={`scene-streaming-fit-${componentId}`}>
        Fit Bounds to Target Scene
      </Button>
      {state === "empty" ? <FieldDescription>Nothing in the Target Scene has a size.</FieldDescription> : null}
      {state === "failed" ? <FieldDescription>The Target Scene could not be read.</FieldDescription> : null}
    </div>
  );
}
