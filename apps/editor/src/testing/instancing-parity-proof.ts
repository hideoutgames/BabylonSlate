/**
 * Test-build-only oracle for automatic instancing: a street of primitive crates under a shadowing sun, drawn through a
 * world view's Forward FrameGraph once with each crate a mesh of its own and once through the instance pool (Play's
 * primitive visuals), with occlusion culling off and on, then in the very frames after crates and the camera change.
 * The images must match; the pooled draws are fewer.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";
import {
  applyAuthoredLightProperties, compileMaterialPlan, createPrimitiveMesh, RENDERING_GROUP, setSceneRenderSettings,
} from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { readEngineDrawCalls } from "@haptic/render/editor-proofs";
import { sceneInstancePool, setSceneInstancing } from "@haptic/render/editor-proofs";
import { createPooledPrimitiveVisual } from "@haptic/render/editor-proofs";
import { setActorMeshMaterial } from "@haptic/render/editor-proofs";
import { applyWorldVisualGroup } from "@haptic/render/editor-proofs";
import { setSceneBindsPreviousEffects } from "@haptic/render/editor-proofs";
import { allowSceneOcclusionCulling } from "@haptic/render/editor-proofs";

const WIDTH = 192;
const HEIGHT = 108;

/** One run: the street drawn with pooling `pooled`, occlusion culling off then on. */
async function drawStreet(engine: AbstractEngine, pooled: boolean) {
  const read = async () => {
    const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
    return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
  };
  const scene = new Scene(engine);
  try {
    scene.clearColor = new Color4(0.02, 0.03, 0.05, 1);
    setSceneInstancing(scene, pooled);
    const camera = new FreeCamera("camera", new Vector3(0, 220, -800), scene);
    camera.setTarget(new Vector3(0, 100, 1000));
    camera.minZ = 10;
    camera.maxZ = 30_000;
    scene.activeCamera = camera;
    setSceneBindsPreviousEffects(scene);
    const occlusionSetting = (occlusionCulling: boolean) => setSceneRenderSettings(scene, {
      occlusionCulling, quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({}),
    });
    occlusionSetting(false);
    allowSceneOcclusionCulling(scene, "setting");
    const compile = async (name: string, color: [number, number, number]) => {
      const doc = createDefaultMaterialDocument(name);
      doc.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(`${name} did not lower`);
      const compiled = compileMaterialPlan(lowered.plan, { scene, name });
      if (!compiled.ok) throw new Error(`${name} did not compile`);
      await compiled.ready;
      return compiled.material;
    };
    const stone = await compile("stone", [0.7, 0.7, 0.7]);
    const brick = await compile("brick", [0.7, 0.35, 0.25]);
    const floor = MeshBuilder.CreateGround("floor", { width: 4000, height: 6000 }, scene);
    floor.position.z = 2000;
    floor.material = stone;
    floor.renderingGroupId = RENDERING_GROUP.world;
    // A wall occluding most of the street behind it.
    const wall = createPrimitiveMesh(scene, "wall", "box");
    wall.position.set(0, 225, 600);
    wall.scaling.set(5, 3, 0.2);
    wall.material = stone;
    wall.renderingGroupId = RENDERING_GROUP.world;
    /** A crate as Play builds a primitive visual: pooled where the Scene pools, a mesh of its own otherwise. */
    const crate = (name: string, kind: string, x: number, z: number, material = brick, scale = 1) => {
      const root: Mesh = createPooledPrimitiveVisual(scene, name, kind) ?? createPrimitiveMesh(scene, name, kind);
      root.position.set(x, 75 * scale, z);
      root.scaling.setAll(scale);
      root.rotation.y = (x + z) * 0.003;
      applyWorldVisualGroup(root, { components: [] });
      setActorMeshMaterial(root, material);
      return root;
    };
    for (let row = 0; row < 5; row++)
      for (let column = 0; column < 6; column++)
        crate(`street-${row}-${column}`, row % 2 ? "sphere" : "box", -450 + column * 180, 1000 + row * 250, column % 3 ? brick : stone);
    // In front of the wall, non-uniformly scaled ones included (their normals), and one beside it.
    for (const [index, x] of [-300, -100, 100, 300].entries()) crate(`front-${index}`, "box", x, 200, brick, index % 2 ? 0.6 : 1);
    crate("tall", "cylinder", 600, 400).scaling.set(0.7, 2.5, 0.7);
    crate("beside", "box", 800, 1200);

    const sun = new DirectionalLight("sun", new Vector3(1, -0.6, 0.3).normalize(), scene);
    applyAuthoredLightProperties(sun, { color: [1, 0.95, 0.85], intensity: 3, castShadows: true, range: 4000, outerAngle: 70, innerAngle: 40 });

    // A game's view: instances draw through the lean preparation's kept answers.
    const graph = new ForwardSceneFrameGraph(scene, { occlusion: true, leanPreparation: true });
    const drawCalls = () => readEngineDrawCalls(engine as unknown as Parameters<typeof readEngineDrawCalls>[0]);
    const draw = async () => {
      const deadline = performance.now() + 20_000;
      for (;;) {
        await graph.prepare(camera);
        const before = drawCalls();
        engine.beginFrame();
        let rendered: boolean;
        try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
        const draws = drawCalls() - before;
        if (rendered) return { pixels: await read(), draws };
        if (performance.now() > deadline) throw new Error("The view did not present");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    };
    const settle = async () => {
      let last = await draw();
      for (let frame = 0; frame < 30; frame++) last = await draw();
      return last;
    };
    const visible = await settle();
    occlusionSetting(true);
    const occluded = await settle();
    const pool = sceneInstancePool(scene).diagnostics();
    occlusionSetting(false);
    await settle();
    // Each change is captured in the frame that first shows it: what a pass keeps of still meshes (its queues, instance
    // rows, world matrices and caster boxes) must not show a frame late.
    const front = (index: number) => scene.getMeshByName(`front-${index}`) as Mesh;
    const changes: Record<string, () => void> = {
      moved: () => { front(0).position.y += 60; scene.getMeshByName("street-4-0")!.position.x -= 120; },
      turned: () => { camera.position.x += 90; camera.setTarget(new Vector3(60, 100, 1000)); },
      hidden: () => { front(1).setEnabled(false); front(2).setEnabled(false); },
      shown: () => { front(1).setEnabled(true); front(2).setEnabled(true); },
      // Drawn as a mesh of its own: its world matrix mirrors, its batch's does not.
      mirrored: () => { front(3).scaling.x *= -1; },
      unmirrored: () => { front(3).scaling.x *= -1; },
      facing: () => { front(1).billboardMode = 7; camera.position.y += 120; camera.setTarget(new Vector3(0, 60, 1000)); },
      // Three levels: the crate moves only through the pivot its parent hangs from.
      parented: () => {
        const pivot = new TransformNode("pivot", scene);
        const arm = new TransformNode("arm", scene);
        arm.parent = pivot;
        front(0).parent = arm;
        pivot.position.set(80, 40, 60);
        pivot.rotation.z = 0.3;
      },
      pivoted: () => { scene.getTransformNodeByName("pivot")!.position.x -= 200; },
      flattened: () => { front(2).scaling.y = 0.2; },
      disposed: () => { front(3).dispose(); },
    };
    const changed: Record<string, number[]> = {};
    for (const [name, change] of Object.entries(changes)) {
      change();
      changed[name] = (await draw()).pixels;
    }
    graph.dispose();
    await graph.whenReleased();
    return { visible, occluded, changed, pool: { groups: pool.groups, pooled: pool.pooled } };
  } finally {
    scene.dispose();
  }
}

export async function runInstancingParityProof() {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  try {
    const unpooled = await drawStreet(engine, false);
    const pooled = await drawStreet(engine, true);
    return {
      width: WIDTH, height: HEIGHT,
      unpooled: { visible: unpooled.visible.pixels, occluded: unpooled.occluded.pixels, ...unpooled.changed } as Record<string, number[]>,
      pooled: { visible: pooled.visible.pixels, occluded: pooled.occluded.pixels, ...pooled.changed } as Record<string, number[]>,
      draws: {
        unpooled: { visible: unpooled.visible.draws, occluded: unpooled.occluded.draws },
        pooled: { visible: pooled.visible.draws, occluded: pooled.occluded.draws },
      },
      pool: pooled.pool,
    };
  } finally {
    engine.dispose();
    canvas.remove();
  }
}
