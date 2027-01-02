/** Builds what Show Navmesh draws of a Dynamic NavMesh. It keeps the Models it has read until it is ended. */
import { cookComplexCollisionMesh, gltfGeometryDecodersReady, type ModelPayload } from "@haptic/assets";
import type { CollisionTriangleMesh } from "@haptic/core";
import { buildNavigationPreview, type NavigationPreviewInput } from "./navigation-preview";

export type NavigationPreviewRequest =
  /** `revisions`: what is there of each Model, by its guid; one that changed is asked for again. */
  | { type: "build"; id: number; input: NavigationPreviewInput; revisions: Record<string, string> }
  | { type: "model"; assetGuid: string; revision: string; source: Uint8Array | null; payload: ModelPayload | null };
export type NavigationPreviewAnswer =
  | { type: "needModel"; assetGuid: string; revision: string }
  | { type: "built"; id: number; bytes: Uint8Array | null }
  | { type: "failed"; id: number; error: string };

const scope = self as unknown as { postMessage(answer: NavigationPreviewAnswer, transfer?: Transferable[]): void };
const models = new Map<string, { revision: string; mesh: Promise<CollisionTriangleMesh | null>; answer: (mesh: CollisionTriangleMesh | null) => void }>();
let latest = 0;
let work: Promise<void> = Promise.resolve();

function modelOf(assetGuid: string, revision: string | undefined): Promise<CollisionTriangleMesh | null> {
  if (revision === undefined) return Promise.resolve(null);
  const known = models.get(assetGuid);
  if (known?.revision === revision) return known.mesh;
  let answer: (mesh: CollisionTriangleMesh | null) => void = () => {};
  const mesh = new Promise<CollisionTriangleMesh | null>((resolve) => { answer = resolve; });
  known?.answer(null);
  models.set(assetGuid, { revision, mesh, answer });
  scope.postMessage({ type: "needModel", assetGuid, revision });
  return mesh;
}

/** Lets messages in, and says whether no newer request came. */
const pause = (id: number) => new Promise<boolean>((resolve) => { setTimeout(() => { resolve(id === latest); }); });

async function build(id: number, input: NavigationPreviewInput, revisions: Record<string, string>): Promise<void> {
  try {
    const bytes = id === latest ? await buildNavigationPreview(input, (assetGuid) => modelOf(assetGuid, revisions[assetGuid]), () => pause(id)) : null;
    scope.postMessage({ type: "built", id, bytes }, bytes ? [bytes.buffer as ArrayBuffer] : []);
  } catch (error) {
    scope.postMessage({ type: "failed", id, error: error instanceof Error ? error.message : String(error) });
  }
}

self.onmessage = ({ data }: MessageEvent<NavigationPreviewRequest>) => {
  if (data.type === "model") {
    const { assetGuid, revision, source, payload } = data, asked = models.get(assetGuid);
    if (asked?.revision !== revision) return;
    // Read as an export reads it, so a Model the game has no triangles of has none here.
    void gltfGeometryDecodersReady().then(() => source && cookComplexCollisionMesh(source, payload)).catch(() => null).then(asked.answer);
    return;
  }
  latest = data.id;
  work = work.then(() => build(data.id, data.input, data.revisions));
};
