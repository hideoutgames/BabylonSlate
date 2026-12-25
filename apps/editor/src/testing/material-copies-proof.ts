/**
 * Test-build-only proof that Materials drawing one shared graph (`copyCompiledMaterial`: an actor's own parameter
 * values) draw what whole builds of their own do. One lit, shadowed scene whose boxes each override a colour, a scalar,
 * a texture or all of them on an Opaque and on a Masked Material (whose shadow and outline passes read the overrides
 * too), drawn through the production scene view. `reference` gives each box a Material asset of its own, built whole,
 * with the same values. The spec compares the frames byte for byte: as first drawn, after a script's writes, with the
 * Materials frozen as Play has them, after writes to frozen Materials, and once some copies are gone.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderingQuality, normalizeShadowSettings, type MaterialParameterValue } from "@haptic/core";
import { applyAuthoredLightProperties, configureEditorRenderingGroups, MaterialLibrary } from "@haptic/render";
import { pendingDriverEffects, setSceneRenderSettings } from "@haptic/render/editor-proofs";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";

const SIZE = 192;

type Values = Record<string, MaterialParameterValue>;
const color = (r: number, g: number, b: number): MaterialParameterValue => ({ kind: "color", value: [r, g, b, 1] });
const float = (value: number): MaterialParameterValue => ({ kind: "float", value });
const texture = (textureAssetGuid: string): MaterialParameterValue => ({ kind: "texture", textureAssetGuid });

/** Albedo × Tint, and Roughness; Masked cuts where the Albedo's alpha is below its Cut. */
function paint(name: string, masked: boolean): MaterialDocument {
  const doc = createDefaultMaterialDocument(name);
  const add = (id: string, type: string, properties: Record<string, unknown> = {}) =>
    doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties } as MaterialDocument["nodes"][number]);
  const wire = (from: string, pin: string, to: string, target: string) => {
    doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== to || edge.targetPinId !== target);
    doc.edges.push({ id: `${from}-${to}-${target}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: target });
  };
  add("tint", "param.color", { name: "Tint", value: [0.8, 0.8, 0.8, 1] });
  add("rough", "param.float", { name: "Roughness", value: [0.6] });
  add("albedo", "param.texture", { name: "Albedo", textureGuid: "checks" });
  add("uv", "input.uv");
  add("sample", "texture.sample");
  add("tinted", "math.multiply");
  wire("albedo", "out", "sample", "texture");
  wire("uv", "uv", "sample", "uv");
  wire("sample", "rgb", "tinted", "a");
  wire("tint", "rgb", "tinted", "b");
  wire("tinted", "out", "output", "baseColor");
  wire("rough", "out", "output", "roughness");
  if (masked) {
    doc.blendMode = "masked";
    doc.twoSided = true;
    add("cut", "param.float", { name: "Cut", value: [1] });
    add("kept", "math.multiply");
    wire("sample", "a", "kept", "a");
    wire("cut", "out", "kept", "b");
    wire("kept", "out", "output", "alphaClip");
  }
  return doc;
}

/** Each box's own values: none, one of each kind, and all of them. */
const OVERRIDES: readonly { masked: boolean; values: Values }[] = [
  { masked: false, values: {} },
  { masked: false, values: { Tint: color(0.9, 0.15, 0.1) } },
  { masked: false, values: { Roughness: float(0.08) } },
  { masked: false, values: { Albedo: texture("stripes") } },
  { masked: false, values: { Tint: color(0.2, 0.7, 0.9), Roughness: float(0.3), Albedo: texture("stripes") } },
  { masked: true, values: {} },
  { masked: true, values: { Tint: color(0.2, 0.9, 0.3), Albedo: texture("stripes") } },
  { masked: true, values: { Cut: float(0.2) } },
];

/** What a script writes later: the box, the parameter and its value (null resets it to the Material's). */
type Write = readonly [box: number, name: string, value: MaterialParameterValue | null];
const WRITES: readonly Write[] = [
  [1, "Tint", color(0.1, 0.2, 0.95)], [2, "Roughness", float(0.9)], [3, "Albedo", texture("checks")], [4, "Tint", null],
  [5, "Albedo", texture("stripes")], [7, "Cut", float(1)],
];
const FROZEN_WRITES: readonly Write[] = [
  [1, "Roughness", float(0.05)], [2, "Tint", color(0.95, 0.8, 0.1)], [3, "Albedo", texture("stripes")], [6, "Albedo", null], [7, "Cut", float(0.6)],
];

export async function runMaterialCopiesProof({ reference }: { reference: boolean }) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  // Numeric fixtures: eight by eight texels in two colours and alphas.
  const pattern = (name: string, first: (x: number, y: number) => boolean, a: number[], b: number[]) => {
    const data = new Uint8Array(64 * 4);
    for (let at = 0; at < 64; at++) data.set(first(at % 8, at >> 3) ? a : b, at * 4);
    const made = RawTexture.CreateRGBATexture(data, 8, 8, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    made.name = name;
    return made;
  };
  const textures: Record<string, Texture> = {
    checks: pattern("checks", (x, y) => ((x >> 1) + (y >> 1)) % 2 === 0, [250, 240, 230, 255], [60, 70, 90, 90]),
    stripes: pattern("stripes", (x) => (x >> 1) % 2 === 0, [240, 120, 60, 255], [90, 200, 120, 60]),
  };
  const library = new MaterialLibrary({ resolveTexture: (guid) => textures[guid] ?? null });
  try {
    scene.clearColor = new Color4(0.05, 0.06, 0.09, 1);
    configureEditorRenderingGroups(scene);
    setSceneRenderSettings(scene, {
      mode: "pbr", quality: normalizeRenderingQuality({}),
      shadows: normalizeShadowSettings({ cascades: 1, mapSize: 1024, distance: 3000 }),
    });
    const camera = new FreeCamera("Main Camera", new Vector3(0, 620, -760), scene);
    camera.setTarget(new Vector3(0, 20, 60));
    camera.minZ = 10;
    camera.maxZ = 8000;
    scene.activeCamera = camera;
    const documents = [paint("paint", false), paint("cut", true)];
    /** The library's options for a box's Material: a copy's key, or for the reference an asset of its own. */
    const owner = (box: number) => {
      const masked = OVERRIDES[box]!.masked;
      const guid = masked ? "cut" : "paint";
      return { doc: documents[masked ? 1 : 0]!, guid: reference ? `${guid}-${box}` : guid, options: reference ? {} : { instanceKey: `box-${box}` } };
    };
    const floor = MeshBuilder.CreateGround("floor", { width: 1600, height: 1600 }, scene);
    floor.material = library.resolve(scene, "floor", createDefaultMaterialDocument("floor"));
    floor.receiveShadows = true;
    const boxes = OVERRIDES.map(({ values }, box) => {
      const mesh = MeshBuilder.CreateBox(`box-${box}`, { size: 120 }, scene);
      mesh.position.set(-270 + (box % 4) * 180, 90, box < 4 ? -60 : 200);
      mesh.rotation.y = 0.4;
      mesh.receiveShadows = true;
      const { guid, doc, options } = owner(box);
      mesh.material = library.resolve(scene, guid, doc, { ...options, parameters: new Map(Object.entries(values)) });
      return mesh;
    });
    const sky = new HemisphericLight("sky", Vector3.Up(), scene);
    sky.intensity = 0.4;
    const sun = new DirectionalLight("sun", new Vector3(0.5, -1, 0.7).normalize(), scene);
    applyAuthoredLightProperties(sun, { intensity: 2.5, castShadows: true });

    const view = new SceneRenderCoordinator(scene, {});
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 16));
    /** Six frames in a row drawn ready with nothing compiling, then the last one's pixels, read in its own task. */
    const settled = async (): Promise<number[]> => {
      const limit = performance.now() + 60_000;
      for (let ready = 0; ;) {
        const compiling = pendingDriverEffects(engine).length > 0;
        engine.beginFrame();
        let result: ReturnType<typeof view.render>;
        try { result = view.render(); } finally { engine.endFrame(); }
        const shadowed = (sun.getShadowGenerator() as ShadowGenerator | null) !== null;
        ready = !compiling && shadowed && result.rendered && result.readyForPresentation && !pendingDriverEffects(engine).length ? ready + 1 : 0;
        if (ready >= 6) {
          const pixels = await engine.readPixels(0, 0, SIZE, SIZE);
          return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
        }
        if (performance.now() > limit) throw new Error("The view did not settle.");
        await tick();
      }
    };
    const write = (writes: readonly Write[]) => {
      for (const [box, name, value] of writes) {
        const { guid, options } = owner(box);
        const taken = value ? library.setParameter(scene, guid, name, value, options) : library.resetParameter(scene, guid, name, options);
        if (!taken) throw new Error(`Box ${box} refused its ${name}.`);
      }
    };
    const images: Record<string, number[]> = {};
    images.first = await settled();
    write(WRITES);
    images.written = await settled();
    for (const { material } of boxes) material!.freeze();
    images.frozen = await settled();
    write(FROZEN_WRITES);
    images.frozenWritten = await settled();
    // Two copies of each Material go; what the others draw does not change.
    for (const box of [1, 3, 5]) {
      const { guid, options } = owner(box);
      boxes[box]!.dispose();
      if (reference) library.release(scene, guid);
      else library.releaseInstance(options.instanceKey!);
    }
    images.released = await settled();
    const blocks = new Set(boxes.flatMap(({ material }) => (material as { attachedBlocks?: unknown[] } | null)?.attachedBlocks ?? []));
    view.dispose();
    let done = false;
    const released = view.whenReleased().finally(() => { done = true; });
    while (!done) { engine.beginFrame(); engine.endFrame(); await tick(); }
    await released;
    return { images, blocks: blocks.size, renderer: engine.getGlInfo().renderer };
  } finally {
    library.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
