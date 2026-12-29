/** Browser oracle: GPU object-ID picking follows shader-displaced geometry. */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { UtilityLayerRenderer } from "@babylonjs/core/Rendering/utilityLayerRenderer";
import { Scene } from "@babylonjs/core/scene";
import {
  compileMaterialPlan, gpuPickMesh, pickAtCanvas, setMeshLatticeDeformer,
} from "@haptic/render";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";

const WIDTH = 240, HEIGHT = 160;
// Orthographic 6 × 4 world units: 40 px per unit, origin at the canvas centre.
// The perspective camera frames the same 6 × 4 rectangle on the z = 0 plane.
const toPixel = (x: number, y: number) => ({ x: WIDTH / 2 + x * 0.4, y: HEIGHT / 2 - y * 0.4 });
const CAMERA_DISTANCE = 800;

/**
 * `bare` is a plain engine and scene. `editor` matches the editor viewport of a project with Large World Rendering on:
 * a floating-origin engine (`useLargeWorldRendering`) and the gizmo's utility layer rendered
 * after the scene every frame, so the last scene to render is not the one being picked.
 */
export type GpuPickProofVariant = "bare" | "editor";

export async function runGpuPickProof(variant: GpuPickProofVariant = "bare") {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH; canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: variant === "editor" });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine); scene.clearColor = new Color4(0, 0, 0, 1);
  const camera = new FreeCamera("Pick Camera", new Vector3(0, 0, -CAMERA_DISTANCE), scene);
  camera.setTarget(Vector3.Zero()); camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -300; camera.orthoRight = 300; camera.orthoTop = 200; camera.orthoBottom = -200;
  camera.minZ = 10; camera.maxZ = 3000; scene.activeCamera = camera;
  try {
    const plain = MeshBuilder.CreateBox("Plain", { size: 100 }, scene);
    plain.position.x = -200;
    plain.material = new StandardMaterial("Plain Material", scene);

    // Haptic node material moving the box 2 m right in the vertex shader.
    const graph = createDefaultMaterialDocument(); graph.shadingModel = "unlit"; graph.boundsPadding = 300;
    graph.nodes.push(
      { id: "shift", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Shift", value: [200] } },
      { id: "offset", type: "vector.combine", position: { x: 0, y: 0 }, properties: {} },
    );
    graph.edges.push(
      { id: "shift-offset", sourceNodeId: "shift", sourcePinId: "out", targetNodeId: "offset", targetPinId: "x" },
      { id: "offset-output", sourceNodeId: "offset", sourcePinId: "xyz", targetNodeId: "output", targetPinId: "worldPositionOffset" },
    );
    const lowered = lowerMaterialDocument(graph);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "Displaced" });
    if (compiled.ok === false) throw new Error(JSON.stringify(compiled.diagnostics));
    const errors = await compiled.ready; if (errors.length) throw new Error(JSON.stringify(errors));
    const displaced = MeshBuilder.CreateBox("Displaced", { size: 100 }, scene);
    displaced.material = compiled.material;

    // Frame corners and edges, where an off-centre pick projection is extreme.
    const box = (name: string, size: number, x: number, y: number, z = 0) => {
      const mesh = MeshBuilder.CreateBox(name, { size }, scene);
      mesh.position.set(x, y, z);
      mesh.material = new StandardMaterial(`${name} Material`, scene);
      return mesh;
    };
    box("Top Left", 50, -275, 175);
    box("Top Right", 50, 275, 175);
    box("Bottom Left", 50, -275, -175);
    // Drawn 2 m right of its bind pose, covering the bottom-right corner.
    const displacedCorner = MeshBuilder.CreateBox("Displaced Corner", { size: 50 }, scene);
    displacedCorner.position.set(75, -175, 0);
    displacedCorner.material = compiled.material;
    // Near is drawn first: only the depth test keeps Far from overwriting it.
    box("Near", 60, -270, 0, -100);
    box("Far", 150, -275, 0, 100);
    // An editor pick proxy (actor origin sphere): drawn by neither view, yet picked in front of what lies behind it.
    const proxy = MeshBuilder.CreateSphere("Hidden Proxy", { diameter: 60 }, scene);
    proxy.position.set(-90, -120, -100);
    proxy.visibility = 0;
    box("Behind Proxy", 40, -90, -120);

    // One-sided planes that a cage turns into their mirror image, one with its outside to the camera and one away from it.
    const plainDocument = lowerMaterialDocument(createDefaultMaterialDocument());
    if (!plainDocument.ok) throw new Error(JSON.stringify(plainDocument.diagnostics));
    const oneSided = compileMaterialPlan(plainDocument.plan, { scene, name: "One Sided" });
    if (oneSided.ok === false) throw new Error(JSON.stringify(oneSided.diagnostics));
    const oneSidedErrors = await oneSided.ready; if (oneSidedErrors.length) throw new Error(JSON.stringify(oneSidedErrors));
    const mirrorOffsets = [-50, 50].flatMap(() => [-50, 50].flatMap(() => [-50, 50].flatMap((x) => [-2 * x, 0, 0])));
    for (const [name, x, turn] of [["Mirrored Front", 0, 0], ["Mirrored Back", 100, Math.PI]] as const) {
      const plane = MeshBuilder.CreatePlane(name, { size: 50 }, scene);
      plane.position.set(x, 100, 0);
      plane.rotation.y = turn;
      plane.material = oneSided.material;
      setMeshLatticeDeformer(plane, { enabled: true, resolution: [2, 2, 2], strength: 1, offsets: mirrorOffsets,
        fitToMesh: false, boundsMin: [-50, -50, -50], boundsMax: [50, 50, 50] });
    }

    await scene.whenReadyAsync();
    const gizmoLayer = variant === "editor" ? new UtilityLayerRenderer(scene, true, true) : undefined;
    // Picks run between frames of the editor's render loop.
    engine.runRenderLoop(() => { scene.render(); gizmoLayer?.render(); });
    for (let frame = 0; frame < 3; frame++) await new Promise<void>((resolve) => scene.onAfterRenderObservable.addOnce(() => resolve()));
    const name = (mesh: { name: string } | null | undefined) => mesh === undefined ? "unavailable" : mesh?.name ?? null;
    // Every texture the pick allocates; the render loop allocates none once warm.
    const pickTargetSizes = new Set<string>();
    const createTexture = engine._createInternalTexture;
    const at = async (pixel: { x: number; y: number }) => {
      engine._createInternalTexture = function (this: typeof engine, size, ...rest) {
        const { width, height } = typeof size === "number" ? { width: size, height: size } : size;
        pickTargetSizes.add(`${width}x${height}`);
        return createTexture.call(this, size, ...rest);
      } as typeof createTexture;
      try {
        return {
          gpu: name(await gpuPickMesh(scene, pixel.x, pixel.y)),
          cpu: pickAtCanvas(scene, pixel.x, pixel.y)?.meshName ?? null,
        };
      } finally {
        engine._createInternalTexture = createTexture;
      }
    };
    const pickAll = async () => ({
      plain: await at(toPixel(-200, 0)),
      displacedDrawn: await at(toPixel(200, 0)),
      displacedBindPose: await at(toPixel(0, 0)),
      background: await at(toPixel(0, 160)),
      topLeft: await at({ x: 0.5, y: 0.5 }),
      topRight: await at({ x: WIDTH - 0.5, y: 0.5 }),
      bottomLeft: await at({ x: 0.5, y: HEIGHT - 0.5 }),
      bottomRightDisplaced: await at({ x: WIDTH - 0.5, y: HEIGHT - 0.5 }),
      displacedCornerBindPose: await at(toPixel(75, -175)),
      leftEdgeOccluded: await at({ x: 0.5, y: HEIGHT / 2 + 0.5 }),
      hiddenProxy: await at(toPixel(-90, -120)),
      mirroredFront: (await at(toPixel(0, 100))).gpu,
      mirroredBack: (await at(toPixel(100, 100))).gpu,
    });
    const orthographic = await pickAll();
    camera.mode = Camera.PERSPECTIVE_CAMERA;
    camera.fov = 2 * Math.atan(200 / CAMERA_DISTANCE);
    for (let frame = 0; frame < 2; frame++) await new Promise<void>((resolve) => scene.onAfterRenderObservable.addOnce(() => resolve()));
    const perspective = await pickAll();
    // In-place changes between taps, with no frame in between and no signal the pick listens to:
    // the next tap must still draw the changed mesh instead of selecting what lies behind it.
    const plainPixel = toPixel(-200, 0);
    const plainMaterial = plain.material as StandardMaterial;
    const before = await at(plainPixel);
    plainMaterial.markDirty(true);
    const afterMarkDirty = await at(plainPixel);
    plain.setVerticesData(VertexBuffer.ColorKind, new Float32Array(plain.getTotalVertices() * 4).fill(1));
    plain.useVertexColors = true;
    const afterVertexColors = await at(plainPixel);
    const result = { orthographic, perspective, inPlace: { before, afterMarkDirty, afterVertexColors }, pickTargetSizes: [...pickTargetSizes] };
    compiled.dispose();
    oneSided.dispose();
    return {
      floatingOriginWithGizmoLayer: scene.floatingOriginMode && !!gizmoLayer?.utilityLayerScene.floatingOriginMode,
      ...result,
    };
  } finally {
    engine.stopRenderLoop(); scene.dispose(); engine.dispose(); canvas.remove();
  }
}
