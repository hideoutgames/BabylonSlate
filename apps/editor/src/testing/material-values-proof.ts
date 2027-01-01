/**
 * Test-build-only reader of what Material nodes give: each graph is drawn on a plane or a sphere through the production
 * scene view as an unlit color, its value brought from `range` to 0 to 1, and the middle pixel is read back.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { compileMaterialPlan } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@haptic/render/babylon-registrations";

const SIZE = 32;

export interface MaterialValueCase {
  /** Node id, node type, and the literal of each unwired pin. */
  nodes: ReadonlyArray<readonly [id: string, type: string, pins?: Readonly<Record<string, readonly number[]>>]>;
  wires?: ReadonlyArray<readonly [source: string, sourcePin: string, target: string, targetPin: string]>;
  read: readonly [node: string, pin: string];
  range: readonly [low: number, high: number];
  /** The plane drawn, facing the camera unless turned (radians). */
  mesh?: { scale?: [number, number, number]; rotation?: [number, number, number]; position?: [number, number, number] };
  /** The plane is the mesh of an imported Model: under its Import Scale, turned a quarter about Z and scaled by its file. */
  model?: boolean;
}

export async function runMaterialValuesProof(cases: readonly MaterialValueCase[]): Promise<number[][]> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine), view = new SceneRenderCoordinator(scene);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -300), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -10;
    camera.orthoRight = camera.orthoTop = 10;
    scene.activeCamera = camera;
    const read: number[][] = [];
    for (const { nodes, wires = [], read: [node, pin], range: [low, high], mesh: { scale = [1, 1, 1], rotation = [0, 0, 0], position = [0, 0, 0] } = {}, model } of cases) {
      const doc = createDefaultMaterialDocument("Value");
      doc.shadingModel = "unlit";
      doc.twoSided = true;
      doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
      const add = (id: string, type: string, pins: Readonly<Record<string, readonly number[]>> = {}) => doc.nodes.push({
        id, type, position: { x: 0, y: 0 },
        properties: Object.fromEntries(Object.entries(pins).map(([key, value]) => [type.startsWith("const.") ? key : materialPinDefaultPropertyKey(key), [...value]])),
      });
      const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
        doc.edges.push({ id: `${sourceNodeId}.${sourcePinId}-${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
      for (const [id, type, pins] of nodes) add(id, type, pins);
      for (const edge of wires) wire(...edge);
      add("shown", "math.remap", { fromMin: [low], fromMax: [high] });
      wire(node, pin, "shown", "value");
      wire("shown", "out", "output", "baseColor");
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      const compiled = compileMaterialPlan(lowered.plan, { scene, name: "value" });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const problems = await compiled.ready;
      if (problems.length) throw new Error(JSON.stringify(problems));
      const plane = MeshBuilder.CreatePlane("plane", { size: 90 }, scene);
      const component = model ? new TransformNode("component", scene) : plane;
      component.scaling.fromArray(scale);
      component.rotation.fromArray(rotation);
      component.position.fromArray(position);
      if (model) {
        const importScale = new TransformNode("__importScale", scene);
        importScale.parent = component;
        importScale.scaling.setAll(100);
        plane.parent = importScale;
        plane.rotation.z = Math.PI / 2;
        plane.scaling.set(0.5, 0.25, 0.5);
      }
      plane.material = compiled.material;
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 2;) {
        engine.beginFrame();
        const result = view.render();
        engine.endFrame();
        settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        if (performance.now() > deadline) {
          const effects = Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects);
          throw new Error(`${nodes.at(-1)![1]} did not draw: ${JSON.stringify(effects.map((effect) => effect.getCompilationError()).filter(Boolean))}`);
        }
        if (settled < 2) await new Promise<void>((resolve) => setTimeout(resolve, 4));
      }
      const pixels = await engine.readPixels(SIZE / 2, SIZE / 2, 1, 1), bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, 3);
      read.push(Array.from(bytes, (byte) => {
        const encoded = byte / 255;
        return low + (encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4) * (high - low);
      }));
      component.dispose();
      compiled.dispose();
    }
    return read;
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
