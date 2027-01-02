import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import type { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createActor, createMeshComponent, type SerializedActor, type SerializedComponent } from "../packages/core/src/index";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { createDefaultMaterialDocument, type MaterialDocument } from "../packages/shader-graph/src/index";

type Triple = [number, number, number];
type Turn = [number, number, number, number];
export type Versions = ReturnType<typeof createDefaultMigrationRegistry>;

export const component = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent =>
  ({ id, classId, properties, parentId: null, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
export const put = (id: string, position: Triple, components: SerializedActor["components"], scale: Triple = [1, 1, 1], rotation: Turn = [0, 0, 0, 1]) =>
  createActor(id, id, { classId: "Actor", transform: { position, rotation, scale }, components });
/** An engine shape, 150 cm large at a scale of 1, with a Material. */
export const shape = (id: string, kind: string, position: Triple, scale: Triple, materialGuid: string | null = null, rotation?: Turn) => {
  const mesh = createMeshComponent(`${id}-mesh`, kind);
  mesh.properties.materialGuid = materialGuid;
  return put(id, position, [mesh], scale, rotation);
};
export const sun = (rotation: Turn = [0.35, 0.2, 0, 0.91]) => put("sun", [0, 800, 0], [component("sun-light", "LightComponent", { lightKind: "directional", intensity: 3, color: [1, 0.95, 0.85] })], [1, 1, 1], rotation);

/** A Material made by nodes and wires: `nodes` by id, each its type and properties; wires as "source.pin > target.pin". Ids stay unique by name. */
export function graph(name: string, change: (document: MaterialDocument) => void, nodes: Record<string, [type: string, properties?: Record<string, unknown>]>, wires: readonly string[], domain?: Parameters<typeof createDefaultMaterialDocument>[1]): MaterialDocument {
  const document = createDefaultMaterialDocument(name, domain);
  document.nodes = document.nodes.filter(({ id }) => id === "output");
  document.edges = wires.map((wire) => {
    const [source, target] = wire.split(" > ").map((end) => end.split("."));
    return { id: wire, sourceNodeId: source![0]!, sourcePinId: source![1]!, targetNodeId: target![0]!, targetPinId: target![1]! };
  });
  for (const [id, [type, properties = {}]] of Object.entries(nodes)) document.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  change(document);
  return document;
}
export const materialFile = (versions: Versions, guid: string, document: MaterialDocument, dependencies: string[] = []) =>
  encodeAssetDocument({ guid, type: "Material", name: document.name ?? guid, version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown> }, { dependencies });
/** A picture of numbers, `paint` giving the color of each pixel. */
export async function textureFile(guid: string, name: string, usage: string, [width, height]: [number, number], paint: (x: number, y: number) => [number, number, number, number], settings: Record<string, unknown> = {}): Promise<Uint8Array> {
  const pixels = new Uint8Array(Array.from({ length: width * height }, (_, at) => paint(at % width, Math.floor(at / width))).flat());
  const payload = { width, height, usage, ...settings };
  return encodeAssetDocument({ guid, type: "Texture", name, version: 1, payload }, { headerPayload: payload, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: encodeRgbaPng(width, height, pixels) }] });
}
