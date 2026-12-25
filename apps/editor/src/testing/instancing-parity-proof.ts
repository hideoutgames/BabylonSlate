/**
 * Test-build-only oracle for automatic instancing: a street of primitive crates under a shadowing sun, drawn through a
 * world view's Forward FrameGraph once with each crate a mesh of its own and once through the instance pool (Play's
 * primitive visuals), with occlusion culling off and on, then in the very frames after crates and the camera change.
 * The images must match; the pooled draws are fewer. A second oracle walks a crowd of pooled crates to its places and
 * compares each frame with the crowd built standing there.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";
import {
  applyAuthoredLightProperties, compileMaterialPlan, createPrimitiveMesh, RENDERING_GROUP, setSceneRenderSettings, verifyRenderChangeJournal,
} from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { readEngineDrawCalls } from "@haptic/render/editor-proofs";
import { sceneInstancePool, setSceneInstancing } from "@haptic/render/editor-proofs";
import { createPooledPrimitiveVisual } from "@haptic/render/editor-proofs";
import { setActorMeshMaterial } from "@haptic/render/editor-proofs";
import { applyWorldVisualGroup } from "@haptic/render/editor-proofs";
import { setSceneBindsPreviousEffects } from "@haptic/render/editor-proofs";
import { allowSceneOcclusionCulling, sceneShadowController } from "@haptic/render/editor-proofs";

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

const CROWD_COLUMNS = 30, CROWD_ROWS = 24;
/** Frames a crowd walks: past the ones after which its view's cull asks each mesh (`BUSY_FRAMES`). */
const CROWD_FRAMES = 12;

/**
 * A crowd of pooled crates, each under a root as Play builds an actor's visual, at step `from` of its walk, moved on
 * to step `to` a frame at a time: every root moves in every frame. A sun and a point light shadow it, and a wall
 * occludes some of it. The image, and how the frame's kept answers fared.
 */
async function drawCrowd(engine: AbstractEngine, from: number, to: number, verify = false) {
  const scene = new Scene(engine);
  try {
    scene.clearColor = new Color4(0.02, 0.03, 0.05, 1);
    setSceneInstancing(scene, true);
    const camera = new FreeCamera("camera", new Vector3(0, 900, -1400), scene);
    camera.setTarget(new Vector3(0, 0, 700));
    camera.minZ = 10;
    camera.maxZ = 30_000;
    scene.activeCamera = camera;
    setSceneBindsPreviousEffects(scene);
    setSceneRenderSettings(scene, { occlusionCulling: true, quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({}) });
    allowSceneOcclusionCulling(scene, "setting");
    const floor = MeshBuilder.CreateGround("floor", { width: 6000, height: 6000 }, scene);
    floor.renderingGroupId = RENDERING_GROUP.world;
    const wall = createPrimitiveMesh(scene, "wall", "box");
    wall.position.set(0, 150, 300);
    wall.scaling.set(6, 3, 0.2);
    wall.renderingGroupId = RENDERING_GROUP.world;
    const roots = Array.from({ length: CROWD_COLUMNS * CROWD_ROWS }, (_, index) => {
      const root = createPooledPrimitiveVisual(scene, `walker-${index}`, index % 3 ? "box" : "sphere") ?? createPrimitiveMesh(scene, `walker-${index}`, "box");
      applyWorldVisualGroup(root, { components: [] });
      return root;
    });
    const stand = (step: number) => roots.forEach((root, index) => {
      const column = index % CROWD_COLUMNS, row = Math.floor(index / CROWD_COLUMNS), way = index % 2 ? 1 : -1;
      root.position.set((column - CROWD_COLUMNS / 2) * 90 + way * step * 7, 30 + (index % 5) * step, row * 90 - 300 + step * 11);
      root.rotation.y = index + step * 0.1 * way;
      root.scaling.set(0.4, 0.4 + (index % 4) * 0.1, 0.4);
      root.computeWorldMatrix(true);
    });
    stand(from);
    applyAuthoredLightProperties(new DirectionalLight("sun", new Vector3(1, -0.8, 0.3).normalize(), scene),
      { color: [1, 0.95, 0.85], intensity: 2, castShadows: true, range: 4000, outerAngle: 70, innerAngle: 40 });
    applyAuthoredLightProperties(new PointLight("lamp", new Vector3(-300, 260, 0), scene),
      { color: [0.4, 0.6, 1], intensity: 3, castShadows: true, range: 900, outerAngle: 70, innerAngle: 40 });
    const graph = new ForwardSceneFrameGraph(scene, { occlusion: true, leanPreparation: true });
    const draw = async () => {
      const deadline = performance.now() + 20_000;
      for (;;) {
        await graph.prepare(camera);
        engine.beginFrame();
        let rendered: boolean;
        try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
        if (rendered) return;
        if (performance.now() > deadline) throw new Error("The crowd did not present");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    };
    // Standing where it starts until every program and map has drawn.
    for (let frame = 0; frame < 30; frame++) await draw();
    if (verify) verifyRenderChangeJournal(true);
    for (let step = from + 1; step <= to; step++) {
      stand(step);
      await draw();
    }
    verifyRenderChangeJournal(false);
    const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
    const { frustumCull, leanPreparation } = graph.diagnostics();
    const { heals, mismatches, missedKinds, moved } = sceneShadowController(scene).journalDiagnostics();
    graph.dispose();
    await graph.whenReleased();
    return {
      pixels: Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)),
      work: { heals, mismatches, missedKinds, moved, directFrames: frustumCull?.directFrames ?? 0, cullHeals: frustumCull?.heals ?? 0, leanHeals: leanPreparation?.heals ?? 0 },
    };
  } finally {
    verifyRenderChangeJournal(false);
    scene.dispose();
  }
}

/** An Engine on a canvas of the proof's size, for as long as `run` takes. */
async function withProofEngine<T>(run: (engine: AbstractEngine) => Promise<T>): Promise<T> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  try {
    return await run(engine);
  } finally {
    engine.dispose();
    canvas.remove();
  }
}

/** The crowd after its walk, the same crowd built standing there, one still at its start, and a walk with every frame checked in full. */
export const runMovingCrowdProof = () => withProofEngine(async (engine) => ({
  walked: await drawCrowd(engine, 0, CROWD_FRAMES),
  stood: await drawCrowd(engine, CROWD_FRAMES, CROWD_FRAMES),
  started: await drawCrowd(engine, 0, 0),
  checked: await drawCrowd(engine, 0, CROWD_FRAMES, true),
}));

export const runInstancingParityProof = () => withProofEngine(async (engine) => {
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
});
