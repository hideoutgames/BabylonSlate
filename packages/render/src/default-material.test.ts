import { afterEach, describe, expect, it, vi } from "vitest";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { DerivativeBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/derivativeBlock";
import {
  componentCount,
  lowerMaterialDocument,
  type MaterialDocument,
  type MaterialOperand,
} from "@haptic/shader-graph";
import {
  ENGINE_DEFAULT_CHECKER_GREYS,
  ENGINE_DEFAULT_FLAT_BRIGHTNESS,
  createEngineDefaultMaterial,
  engineDefaultMaterialDocument,
  installEngineDefaultMaterial,
  isEngineDefaultMaterial,
  syncEngineDefaultMaterialEmission,
} from "./default-material";
import { ViewportShadingOverlay } from "./viewport-shading-mode";
import { HapticLightingBlock } from "./haptic-lighting-block";
import { sceneRenderingSettings, updateSceneRenderingSettings } from "./render-settings";
import { createPrimitiveMesh } from "./scene-loader";
import { applySceneEnvironment } from "./scene-illumination";
import { createDefaultScene, metres } from "@haptic/core";
import { isUnlitMaterial } from "./unlit-material";
import { nodeBlockName } from "./test-support/material-node-blocks";

const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
  [];

afterEach(() => {
  while (handles.length > 0) {
    const handle = handles.pop();
    handle?.scene.dispose();
    handle?.engine.dispose();
  }
});

/** World-space distance one screen pixel spans to the right (`dx`) and down (`dy`) at the evaluated point. */
interface PixelFootprint {
  dx: number[];
  dy: number[];
}

/**
 * Evaluates a lowered surface graph's Base Color on the CPU at one world-space point, with GLSL semantics for each
 * node the engine default uses. A conversion splats a Float or keeps a vector's leading channels. With a footprint the
 * graph runs, as a GPU fragment quad does, on the pixel and its right and lower neighbours, so Fwidth is
 * |value(right) − value| + |value(below) − value|; without one Fwidth is 0, a pixel smaller than any cell.
 */
function evaluateBaseColor(document: MaterialDocument, position: number[], normal: number[], footprint?: PixelFootprint): number[] {
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error(lowered.diagnostics.map((row) => row.message).join("; "));
  const offset = (step: number[]) => position.map((value, index) => value + step[index]!);
  const lanes = footprint ? [position, offset(footprint.dx), offset(footprint.dy)] : [position];
  const results = new Map<string, Record<string, number[][]>>();
  const read = (operand: MaterialOperand, lane: number): number[] => {
    if (operand.kind === "constant") return operand.value;
    let value = results.get(operand.operationId)![operand.pinId]![lane]!;
    for (const { from, to } of operand.conversions ?? []) {
      const source = value;
      value = Array.from({ length: componentCount(to) }, (_, index) =>
        from === "float" ? source[0]! : (source[index] ?? 1));
    }
    return value;
  };
  const zip = (values: number[][], combine: (...components: number[]) => number) =>
    Array.from({ length: Math.max(...values.map((value) => value.length)) }, (_, index) =>
      combine(...values.map((value) => value[value.length === 1 ? 0 : index]!)));
  for (const operation of lowered.plan.operations) {
    if (operation.nodeType === "derivative.fwidth") {
      const [centre, right = centre, below = centre] = lanes.map((_, lane) => read(operation.inputs.value!, lane));
      const width = zip([centre!, right!, below!], (c, r, b) => Math.abs(r - c) + Math.abs(b - c));
      results.set(operation.id, { out: lanes.map(() => width) });
      continue;
    }
    const perLane = lanes.map((point, lane) => {
      const pin = (id: string) => read(operation.inputs[id]!, lane);
      const out = (value: number[]) => ({ out: value });
      switch (operation.nodeType) {
        case "input.worldPosition": return { position: point };
        case "input.worldNormal": return { normal };
        case "const.vec3":
        case "const.color":
        case "param.float": return out(operation.properties.value as number[]);
        case "math.add": return out(zip([pin("a"), pin("b")], (a, b) => a + b));
        case "math.subtract": return out(zip([pin("a"), pin("b")], (a, b) => a - b));
        case "math.multiply": return out(zip([pin("a"), pin("b")], (a, b) => a * b));
        case "math.divide": return out(zip([pin("a"), pin("b")], (a, b) => a / b));
        case "math.max": return out(zip([pin("a"), pin("b")], Math.max));
        case "math.clamp": return out(zip([pin("value"), pin("min"), pin("max")], (value, min, max) => Math.min(Math.max(value, min), max)));
        case "math.reciprocal": return out(pin("value").map((value) => 1 / value));
        case "math.saturate": return out(pin("value").map((value) => Math.min(Math.max(value, 0), 1)));
        case "math.step": return out(zip([pin("edge"), pin("value")], (edge, value) => (value < edge ? 0 : 1)));
        case "math.mix": return out(zip([pin("a"), pin("b"), pin("alpha")], (a, b, t) => a + (b - a) * t));
        case "math.abs": return out(pin("value").map(Math.abs));
        case "math.floor": return out(pin("value").map(Math.floor));
        case "math.fract": return out(pin("value").map((value) => value - Math.floor(value)));
        case "vector.split": {
          const [x, y, z, w] = pin("value");
          return { x: [x!], y: [y!], z: [z!], w: [w!] };
        }
        case "vector.combine": {
          const [x, y, z, w] = ["x", "y", "z", "w"].map((id) => pin(id)[0]!);
          return { xy: [x!, y!], xyz: [x!, y!, z!], xyzw: [x!, y!, z!, w!] };
        }
        case "vector.dot": return out([zip([pin("a"), pin("b")], (a, b) => a * b).reduce((sum, term) => sum + term, 0)]);
        default: throw new Error(`No CPU evaluation for ${operation.nodeType}`);
      }
    });
    results.set(operation.id, Object.fromEntries(Object.keys(perLane[0]!).map((pinId) =>
      [pinId, perLane.map((outputs) => (outputs as Record<string, number[]>)[pinId]!)])));
  }
  return read(lowered.plan.outputs.baseColor!, 0);
}

function rawScene(): Scene {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  handles.push({ engine, scene });
  return scene;
}

describe("engine default material", () => {
  it("is a lit checker Material", async () => {
    const scene = rawScene();
    new HemisphericLight("fill", Vector3.Up(), scene);
    const material = createEngineDefaultMaterial(scene);
    // Its colour comes from the graph, not the Material Output's constants.
    const lowered = lowerMaterialDocument(engineDefaultMaterialDocument());
    expect(lowered.ok && [lowered.plan.outputs.baseColor?.kind, lowered.plan.outputs.emissive?.kind]).toEqual(["operation", "operation"]);
    const box = createPrimitiveMesh(scene, "box", "box");
    scene.defaultMaterial = material;
    // Its shaders load asynchronously.
    await vi.waitFor(() => expect(material.isReadyForSubMesh(box, box.subMeshes[0]!)).toBe(true));
    // Lit by the light block: it reads the lights from their uniform buffer and compiles no light defines.
    expect(material.attachedBlocks.some((block) => block instanceof HapticLightingBlock)).toBe(true);
    expect(box.subMeshes[0]!.effect?.defines).not.toMatch(/#define LIGHT\d/);
    expect(material.compiledShaders).toContain("uniform HapticLights");
  });

  // Points are in metres; world units are centimetres, so a 1.5 m box primitive shows six cells along each edge.
  it("draws square world-aligned 25 cm cells, so scaling a mesh never stretches them", () => {
    const [light, dark] = ENGINE_DEFAULT_CHECKER_GREYS;
    const document = engineDefaultMaterialDocument();
    const greys = (normal: number[], points: number[][]) =>
      points.map((point) => evaluateBaseColor(document, point.map(metres), normal)[0]);
    const up = [0, 1, 0];
    // A ground plane: the cells run along X and Z, and its height (on a cell boundary, or just under it) never matters.
    expect(greys(up, [[0.1, 0, 0.1], [0.3, 0, 0.1], [0.3, 0, 0.3], [-0.1, 0, 0.1]])).toEqual([light, dark, light, dark]);
    expect(greys(up, [[0.1, 0, 0.1], [0.1, -0.0001, 0.1], [0.1, 0.3, 0.1]])).toEqual([light, light, light]);
    // The same cell width at the far end of a box stretched four times along X.
    expect(greys(up, [[2.6, 0.75, 0.1], [2.8, 0.75, 0.1]])).toEqual([light, dark]);
    // Side and front faces lying on a cell boundary use their own plane.
    expect(greys([-1, 0, 0], [[-0.75, 0.1, 0.1], [-0.75, 0.1, 0.35], [-0.75, 0.6, 0.1]])).toEqual([light, dark, light]);
    expect(greys([0, 0, -1], [[0.1, 0.1, -0.75], [0.35, 0.1, -0.75]])).toEqual([light, dark]);
    // A 45° slope still takes exactly one plane: Y wins the tie, so the cells run along X and Z.
    expect(greys([0, Math.SQRT1_2, Math.SQRT1_2], [[0.1, 0.9, 0.1], [0.1, 0.6, 0.35]])).toEqual([light, dark]);
  });

  // The checker is computed, not sampled from a texture, so no mipmap averages it: without screen-space filtering a
  // far or grazing surface picks light or dark per pixel at random and shimmers (moire) as the camera moves.
  it("filters its cells by the pixel's footprint, fading them to their average grey where a pixel spans a cell", async () => {
    const [light, dark] = ENGINE_DEFAULT_CHECKER_GREYS;
    const average = (light + dark) / 2;
    const document = engineDefaultMaterialDocument();
    const up = [0, 1, 0];
    // Points and footprints are in metres, as above.
    const grey = (point: number[], footprint: PixelFootprint) => evaluateBaseColor(document, point.map(metres), up,
      { dx: footprint.dx.map(metres), dy: footprint.dy.map(metres) })[0]!;
    // Up close (a centimetre per pixel, 25 pixels per cell) each cell keeps its own grey.
    const near = { dx: [0.01, 0, 0], dy: [0, 0, 0.01] };
    expect([grey([0.1, 0, 0.1], near), grey([0.35, 0, 0.1], near)]).toEqual([light, dark]);
    // Far away (a metre, four cells, per pixel) every pixel draws the same average, wherever it lands.
    const far = { dx: [1, 0, 0], dy: [0, 0, 1] };
    for (const point of [[0.1, 0, 0.1], [0.35, 0, 0.1], [20.6, 0, -13.2], [-7.9, 0, 31.05]])
      expect(grey(point, far)).toBeCloseTo(average, 6);
    // At a grazing angle a pixel is narrow across the view and long along it; the long axis alone averages the cells.
    const grazing = { dx: [0.01, 0, 0], dy: [0, 0, 2] };
    for (const point of [[0.1, 0, 40.1], [0.35, 0, 40.1], [0.35, 0, 40.4]])
      expect(grey(point, grazing)).toBeCloseTo(average, 6);
    // A pixel straddling a cell edge mixes the two greys, so the edge is antialiased rather than stair-stepped.
    const edge = grey([0.25, 0, 0.1], { dx: [0.02, 0, 0], dy: [0, 0, 0.02] });
    expect(edge).toBeGreaterThan(dark);
    expect(edge).toBeLessThan(light);
    // The GPU program takes the footprint from Babylon's derivative block, which writes dFdx/dFdy in GLSL and
    // dpdx/dpdy in WGSL, and still compiles.
    const scene = rawScene();
    new HemisphericLight("fill", Vector3.Up(), scene);
    const material = createEngineDefaultMaterial(scene);
    const box = createPrimitiveMesh(scene, "box", "box");
    scene.defaultMaterial = material;
    await vi.waitFor(() => expect(material.isReadyForSubMesh(box, box.subMeshes[0]!)).toBe(true));
    expect(material.attachedBlocks.some((block) => block instanceof DerivativeBlock)).toBe(true);
  });

  it("gives a mesh whose scaling turns non-uniform after its first readiness check the program of one that starts so", async () => {
    const scene = rawScene();
    new HemisphericLight("fill", Vector3.Up(), scene);
    const material = createEngineDefaultMaterial(scene);
    scene.defaultMaterial = material;
    const [early, late] = ["early", "late"].map((name) => createPrimitiveMesh(scene, name, "box"));
    for (const mesh of [early!, late!]) mesh.scaling.set(12, 0.2, 12);
    const ready = (...meshes: Mesh[]) => vi.waitFor(() => {
      for (const mesh of meshes) expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
    });
    // A load's warm-up and readiness probes can check a mesh before its first world matrix.
    await ready(early!);
    scene.incrementRenderId();
    for (const mesh of [early!, late!]) mesh.computeWorldMatrix(true);
    await ready(early!, late!);
    expect(early!.subMeshes[0]!.effect!.defines).toMatch(/NONUNIFORMSCALING/);
    expect(early!.subMeshes[0]!.effect).toBe(late!.subMeshes[0]!.effect);
  });

  it("emits its checker in a 2D scene, which has no lights, and not in 3D", async () => {
    const scene = rawScene();
    const material = installEngineDefaultMaterial(scene) as NodeMaterial;
    material.freeze();
    const emissionBlock = nodeBlockName(engineDefaultMaterialDocument(), "emission");
    const emission = () => (material.attachedBlocks.find((block) => block.name === emissionBlock) as { value?: unknown } | undefined)?.value;
    applySceneEnvironment(scene, createDefaultScene("2d"));
    expect(emission()).toBe(1);
    expect(material.isFrozen).toBe(true);
    applySceneEnvironment(scene, createDefaultScene("3d"));
    expect(emission()).toBe(0);
    await vi.waitFor(() => expect(material.compiledShaders).toContain("uniform HapticMaterial"));
  });

  it("shows its checker once in a 2D Unlit viewport (the Scene Layer tab), as a layer Scene's emission does in Play", () => {
    const scene = rawScene();
    const material = installEngineDefaultMaterial(scene) as NodeMaterial;
    createPrimitiveMesh(scene, "box", "box");
    const emissionBlock = nodeBlockName(engineDefaultMaterialDocument(), "emission");
    const emission = () => (material.attachedBlocks.find((block) => block.name === emissionBlock) as { value?: unknown } | undefined)?.value;
    applySceneEnvironment(scene, createDefaultScene("2d"));
    const shading = new ViewportShadingOverlay(scene);
    // Unlit draws Base Color as it is: the emission would add the checker a second time.
    shading.setMode("unlit");
    expect(emission()).toBe(0);
    applySceneEnvironment(scene, createDefaultScene("2d"));
    expect(emission()).toBe(0);
    shading.setMode("pbr");
    expect(emission()).toBe(1);
    // A layer Scene (no lights, no Unlit mode) emits it, so Play shows the Base Color the tab shows.
    const layer = rawScene();
    const onLayer = installEngineDefaultMaterial(layer) as NodeMaterial;
    syncEngineDefaultMaterialEmission(layer, true);
    expect((onLayer.attachedBlocks.find((block) => block.name === emissionBlock) as { value?: unknown }).value).toBe(1);
  });

  it("draws its greys brighter where no exposure lifts them: in CEL, in 2D and Unlit, and a Scene already in CEL from the start", () => {
    const brightnessBlock = nodeBlockName(engineDefaultMaterialDocument(), "brightness");
    const brightness = (material: NodeMaterial) => (material.attachedBlocks.find((block) => block.name === brightnessBlock) as { value?: unknown } | undefined)?.value;
    const scene = rawScene();
    const material = installEngineDefaultMaterial(scene) as NodeMaterial;
    createPrimitiveMesh(scene, "box", "box");
    expect(brightness(material)).toBe(1);
    updateSceneRenderingSettings(scene, { mode: "cel" });
    expect(brightness(material)).toBe(ENGINE_DEFAULT_FLAT_BRIGHTNESS);
    updateSceneRenderingSettings(scene, { mode: "pbr" });
    expect(brightness(material)).toBe(1);
    applySceneEnvironment(scene, createDefaultScene("2d"));
    expect(brightness(material)).toBe(ENGINE_DEFAULT_FLAT_BRIGHTNESS);
    applySceneEnvironment(scene, createDefaultScene("3d"));
    const shading = new ViewportShadingOverlay(scene);
    shading.setMode("unlit");
    expect(brightness(material)).toBe(ENGINE_DEFAULT_FLAT_BRIGHTNESS);
    shading.setMode("pbr");
    expect(brightness(material)).toBe(1);
    // The lighter grey is then a new surface Material's Base Color: the graph multiplies linear light.
    const linear = new Color3(ENGINE_DEFAULT_CHECKER_GREYS[0], 0, 0).toLinearSpace(true).r;
    expect(new Color3(linear * ENGINE_DEFAULT_FLAT_BRIGHTNESS, 0, 0).toGammaSpace(true).r).toBeCloseTo(0.8, 2);

    const cel = rawScene();
    updateSceneRenderingSettings(cel, { mode: "cel" });
    const inCel = createEngineDefaultMaterial(cel);
    expect(brightness(inCel)).toBe(ENGINE_DEFAULT_FLAT_BRIGHTNESS);
    inCel.dispose();
    expect(sceneRenderingSettings(cel).listeners.size).toBe(0);
  });

  it("installs as scene.defaultMaterial and reuses the same instance", () => {
    const scene = rawScene();
    const first = installEngineDefaultMaterial(scene);
    const second = installEngineDefaultMaterial(scene);

    expect(scene.defaultMaterial).toBe(first);
    expect(second).toBe(first);
    expect(isEngineDefaultMaterial(scene.defaultMaterial)).toBe(true);
  });

  it("replaces Babylon's Standard default material", () => {
    const scene = rawScene();
    const previous = scene.defaultMaterial;
    expect(previous).toBeInstanceOf(StandardMaterial);
    expect(previous.name).toBe("default material");

    const installed = installEngineDefaultMaterial(scene);
    expect(scene.defaultMaterial).toBe(installed);
    expect(installed).not.toBe(previous);
    expect(isEngineDefaultMaterial(previous)).toBe(false);
  });

  it("leaves a primitive mesh with no authored material on the engine default", () => {
    const scene = rawScene();
    installEngineDefaultMaterial(scene);
    const mesh = createPrimitiveMesh(scene, "box", "box");

    expect(mesh.material).toBeNull();
    expect(isEngineDefaultMaterial(scene.defaultMaterial)).toBe(true);
  });

  it("does not replace a pivot marker's explicit material", () => {
    const scene = rawScene();
    installEngineDefaultMaterial(scene);
    const pivot = createPrimitiveMesh(scene, "origin", "pivot");

    expect(pivot.material).not.toBeNull();
    expect(isEngineDefaultMaterial(pivot.material)).toBe(false);
    expect(isUnlitMaterial(pivot.material)).toBe(true);
  });

  it("does not replace an already assigned sprite-style material", () => {
    const scene = rawScene();
    installEngineDefaultMaterial(scene);
    const mesh = createPrimitiveMesh(scene, "sprite", "box");
    const spriteMat = new StandardMaterial("albedo:tex", scene);
    spriteMat.disableLighting = true;
    mesh.material = spriteMat;
    installEngineDefaultMaterial(scene);

    expect(mesh.material).toBe(spriteMat);
    expect(isEngineDefaultMaterial(mesh.material)).toBe(false);
  });
});
