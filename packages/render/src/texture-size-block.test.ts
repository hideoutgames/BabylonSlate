import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { MaterialLibrary, materialUnavailable } from "./material-library";
import { setTextureSizes, trackMaterialTexture } from "./nearest-textures";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()?.(); });

/** Two Texture assets, of 4 by 2 and 16 by 8 pixels. */
function host() {
  const engine = new NullEngine(), scene = new Scene(engine);
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const texture = (guid: string, width: number, height: number) => {
    const made = RawTexture.CreateRGBATexture(new Uint8Array(width * height * 4), width, height, scene);
    // The NullEngine never says that an upload is done.
    made.getInternalTexture()!.isReady = true;
    trackMaterialTexture(engine, made, undefined, undefined, guid);
    return [guid, made] as const;
  };
  return { engine, scene, textures: new Map<string, Texture>([texture("small", 4, 2), texture("large", 16, 8)]) };
}
/** Base Color and, with `offset`, World Position Offset read the size of a texture parameter. */
function document({ textureGuid = "small", offset = false }: { textureGuid?: string; offset?: boolean } = {}): MaterialDocument {
  const doc = createDefaultMaterialDocument("Sized");
  const node = (id: string, type: string, properties: Record<string, unknown> = {}) => void doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  const wire = (from: string, pin: string, to: string, target: string) => void doc.edges.push({ id: `${from}.${pin}-${to}.${target}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: target });
  const spread = (pin: string, channel: string) => {
    node(`${channel}Length`, "vector.length");
    node(`${channel}Vector`, "vector.combine");
    wire("size", pin, `${channel}Length`, "value");
    wire(`${channel}Length`, "out", `${channel}Vector`, "x");
    wire(`${channel}Vector`, "xyz", "output", channel);
  };
  doc.edges = [];
  node("map", "param.texture", { name: "Map", ...(textureGuid ? { textureGuid } : {}) });
  node("size", "texture.size");
  wire("map", "out", "size", "texture");
  spread("texelSize", "baseColor");
  if (offset) spread("size", "worldPositionOffset");
  return doc;
}
/** What the Material gives its shader for each Texture Size: width, height, and one over each. */
function sent(material: unknown): number[][] {
  const values: number[][] = [];
  const effect = { setFloat4: (_name: string, ...value: number[]) => void values.push(value) } as unknown as Effect;
  const blocks = (material as { _sharedData: { bindableBlocks: NodeMaterialBlock[] } })._sharedData.bindableBlocks;
  for (const block of blocks) if (block.getClassName() === "TextureSizeBlock") block.bind(effect, material as NodeMaterial);
  return values;
}

/** A library over `host`'s textures, and the Material `document` makes in it once it is ready. */
function sized(textures: ReadonlyMap<string, Texture>, scene: Scene) {
  const library = new MaterialLibrary({
    acquireTexture: (guid) => { const resource = textures.get(guid); return resource ? { key: guid, resource, release: () => {} } : null; },
    textureIdentity: (guid) => guid,
  });
  disposers.push(() => library.dispose());
  const acquire = async (doc: MaterialDocument, instanceKey?: string) => {
    const acquired = library.acquire(scene, "sized", doc, instanceKey ? { instanceKey } : undefined);
    if (materialUnavailable(acquired)) throw new Error(JSON.stringify(acquired.diagnostics));
    expect(await acquired.ready).toEqual([]);
    return acquired.material;
  };
  return { library, acquire };
}

describe("Texture Size", () => {
  it("gives the size of the texture wired into it, in the pixels and in World Position Offset, without sampling it", async () => {
    const { scene, textures } = host(), doc = document({ offset: true });
    const lowered = lowerMaterialDocument(doc, { functions: {} });
    expect(lowered.ok && lowered.plan.cost.textureSamples).toBe(0);
    expect(sent(await sized(textures, scene).acquire(doc))).toEqual([[4, 2, 1 / 4, 1 / 2], [4, 2, 1 / 4, 1 / 2]]);
  });

  it("gives an unset texture parameter's as 1 by 1, the size of the white it samples", async () => {
    const { scene, textures } = host();
    expect(sent(await sized(textures, scene).acquire(document({ textureGuid: "" })))).toEqual([[1, 1, 1, 1]]);
  });

  it("follows the texture each Material Instance sets, while they share one graph", async () => {
    const { scene, textures } = host(), { library, acquire } = sized(textures, scene);
    const first = await acquire(document(), "first"), second = await acquire(document(), "second");
    const set = (textureAssetGuid: string) => library.setParameter(scene, "sized", "Map", { kind: "texture", textureAssetGuid }, { instanceKey: "second" });
    expect(set("large")).toBe(true);
    expect(sent(first)).toEqual([[4, 2, 1 / 4, 1 / 2]]);
    expect(sent(second)).toEqual([[16, 8, 1 / 16, 1 / 8]]);
    set("small");
    expect(sent(second)).toEqual([[4, 2, 1 / 4, 1 / 2]]);
  });

  it("gives the size a game has where the editor loads a smaller texture", async () => {
    const { engine, scene, textures } = host();
    const material = await sized(textures, scene).acquire(document());
    setTextureSizes(engine, new Map([["small", { width: 64, height: 32 }]]));
    expect(sent(material)).toEqual([[64, 32, 1 / 64, 1 / 32]]);
    // Every draw binds again for it, and for the same sizes once more none does.
    const rebound = vi.spyOn(scene, "resetCachedMaterial"), frame = () => engine.onBeginFrameObservable.notifyObservers(engine);
    frame();
    expect(rebound).toHaveBeenCalledTimes(1);
    setTextureSizes(engine, new Map([["small", { width: 64, height: 32 }]]));
    frame();
    expect(rebound).toHaveBeenCalledTimes(1);
    setTextureSizes(engine, new Map());
    expect(sent(material)).toEqual([[4, 2, 1 / 4, 1 / 2]]);
  });
});
