/**
 * Test-build-only proof of the switches that choose while a Material compiles. A row of planes, one of them an instance and
 * one covered by a Decal, draws Materials whose Quality Switch gives another color at each level, under a Post-Process Material that adds blue at
 * High, through the production scene view and as the engine's frames do it (`MaterialLibrary.refreshQuality` once a frame): what each frame shows is read back while the level
 * changes. SwiftShader links inside the call, so "still compiling" is injected: an Effect created while the change is held
 * reports not ready, as a parallel-compile driver reports a link in flight. Then a Material Instance turns a Static Switch.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import "@babylonjs/core/Meshes/instancedMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderingQuality, qualityPresetPatch, type QualityLevel } from "@haptic/core";
import { MaterialLibrary, refreshDecalMaterials, warmDecalMaterials } from "@haptic/render";
import { sceneDecalStats, setDecalMaterialSource, setSceneBindsPreviousEffects, setSceneRenderSettings, spawnDynamicDecal } from "@haptic/render/editor-proofs";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, materializeMaterialInstance, type MaterialDocument, type MaterialDomain } from "@haptic/shader-graph";
import "@haptic/render/babylon-registrations";

const MATERIALS = 4, WIDTH = 192, HEIGHT = 32, HELD_FRAMES = 6;

function unlit(name: string, domain: MaterialDomain = "surface") {
  const doc = createDefaultMaterialDocument(name, domain);
  doc.shadingModel = "unlit";
  doc.nodes = doc.nodes.filter((node) => node.id === "output");
  doc.edges = [];
  const add = (id: string, type: string, properties: Record<string, unknown> = {}) => doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  const wire = (from: string, pin: string, to: string, target: string) =>
    doc.edges.push({ id: `${from}-${to}-${target}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: target });
  return { doc, add, wire };
}

/** Red at Low and green at High, by another graph for each Material, so each compiles programs of its own. */
function switching(index: number, domain: MaterialDomain = "surface"): MaterialDocument {
  const { doc, add, wire } = unlit(`Switching ${index}`, domain);
  add("switch", "logic.qualitySwitch");
  for (const [pin, value] of [["low", [1, 0, 0]], ["high", [0, 1, 0]]] as const) {
    add(pin, "const.vec3", { value });
    let last = pin as string;
    for (let step = 0; step <= index; step++) {
      add(`${pin}${step}`, "math.saturate");
      wire(last, "out", `${pin}${step}`, "value");
      last = `${pin}${step}`;
    }
    wire(last, "out", "switch", pin);
  }
  wire("switch", "out", "output", "baseColor");
  return doc;
}

/** The scene's red and green, and a blue of 0 at Low and 1 at High. */
function grading(): MaterialDocument {
  const { doc, add, wire } = unlit("Grading", "postProcess");
  add("scene", "input.sceneColor");
  add("uv", "input.screenUv");
  wire("uv", "uv", "scene", "uv");
  add("keep", "math.multiply");
  add("red and green", "const.vec3", { value: [1, 1, 0] });
  add("switch", "logic.qualitySwitch");
  add("add", "math.add");
  add("none", "const.vec3", { value: [0, 0, 0] });
  add("blue", "const.vec3", { value: [0, 0, 1] });
  add("held", "math.saturate");
  wire("scene", "color", "keep", "a");
  wire("red and green", "out", "keep", "b");
  wire("none", "out", "switch", "low");
  wire("blue", "out", "held", "value");
  wire("held", "out", "switch", "high");
  wire("keep", "out", "add", "a");
  wire("switch", "out", "add", "b");
  wire("add", "out", "output", "color");
  return doc;
}

export interface MaterialSwitchFrame {
  rendered: boolean;
  /** What each plane showed, and then the pass over them: L or H for the color of a level, else its bytes. */
  shown: string;
  /** Materials built in it, and the milliseconds of that. */
  builds: number;
  buildMs: number;
}

export async function runMaterialSwitchProof() {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine), view = new SceneRenderCoordinator(scene, { compileHolds: true });
  const library = new MaterialLibrary({
    onMaterialReady: refreshDecalMaterials,
    warmReplacement: (_, material) => warmDecalMaterials(scene, [material]),
  });
  try {
    setSceneBindsPreviousEffects(scene);
    const level = (materials: QualityLevel) => setSceneRenderSettings(scene, { quality: normalizeRenderingQuality(qualityPresetPatch(materials, "materials")) });
    const camera = new FreeCamera("camera", new Vector3(0, 0, -300), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -WIDTH / 2;
    camera.orthoRight = WIDTH / 2;
    camera.orthoBottom = -HEIGHT / 2;
    camera.orthoTop = HEIGHT / 2;
    scene.activeCamera = camera;
    level("low");
    const own = Array.from({ length: MATERIALS }, (_, index) => {
      const plane = MeshBuilder.CreatePlane(`plane ${index}`, { size: HEIGHT }, scene);
      plane.material = library.resolve(scene, `material-${index}`, switching(index));
      return plane;
    });
    const ground = MeshBuilder.CreatePlane("ground", { size: HEIGHT }, scene), black = new StandardMaterial("black", scene);
    black.disableLighting = true;
    ground.material = black;
    const planes: AbstractMesh[] = [...own, own[0]!.createInstance("instance"), ground];
    planes.forEach((plane, index) => { plane.position.x = (index + 0.5) * HEIGHT - WIDTH / 2; });
    setDecalMaterialSource(scene, { resolve: (guid) => library.resolve(scene, guid, switching(MATERIALS, "decal")) });
    const up = Quaternion.RotationAxis(Vector3.Right(), -Math.PI / 2);
    spawnDynamicDecal(scene, { materialGuid: "decal", position: [ground.position.x, 0, 0], rotation: [up.x, up.y, up.z, up.w], size: [HEIGHT, HEIGHT, HEIGHT] });
    const passes = view.attachPostProcess({ scene, camera, library, documentFor: () => grading(), stack: [{ id: "grading", materialGuid: "grading", enabled: true, order: 0 }] });
    const read = async () => {
      const pixels = await engine.readPixels(0, HEIGHT / 2, WIDTH, 1), bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      const colors = planes.map((_, index) => Array.from(bytes.subarray((index + 0.5) * HEIGHT * 4).subarray(0, 3)));
      const over = colors.every(([, , b]) => b === 0) ? "L" : colors.every(([, , b]) => b === 255) ? "H" : "-";
      return colors.map(([r, g, b]) => r === 255 && g === 0 ? "L" : r === 0 && g === 255 ? "H" : `(${r} ${g} ${b})`).join("") + over;
    };
    const draw = (steady: boolean) => {
      engine.beginFrame();
      const result = view.render(!steady);
      engine.endFrame();
      return result.rendered && (steady || result.readyForPresentation);
    };
    const deadline = performance.now() + 60_000;
    const wait = async () => {
      if (performance.now() > deadline) throw new Error("The Materials did not settle.");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    const decalShown = () => sceneDecalStats(scene).draws > 0 && sceneDecalStats(scene).pending === 0;
    for (let settled = 0; settled < 2; await wait()) settled = draw(false) && decalShown() ? settled + 1 : 0;
    const before = await read();

    // The driver: every Effect created while held reports not ready until released.
    const held = new Set<Effect>();
    let holding = true, compiled = 0;
    const createEffect = engine.createEffect.bind(engine) as (...args: unknown[]) => Effect;
    engine.createEffect = ((...args: unknown[]) => {
      const known = programs(), effect = createEffect(...args);
      if (programs() > known) compiled += 1;
      if (holding && programs() > known) {
        held.add(effect);
        const isReady = effect.isReady.bind(effect);
        effect.isReady = () => !held.has(effect) && isReady();
      }
      return effect;
    }) as typeof engine.createEffect;
    const programs = () => Object.keys((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects).length;
    level("high");
    if (!passes.refreshMaterials()) throw new Error("The pass asks for another graph.");
    const frames: MaterialSwitchFrame[] = [];
    for (let more = true; more || !/^H+$/.test(frames.at(-1)!.shown); await wait()) {
      if (frames.length === HELD_FRAMES + MATERIALS) { holding = false; held.clear(); }
      const known = new Set(scene.materials), start = performance.now();
      more = library.refreshQuality();
      const buildMs = performance.now() - start, builds = scene.materials.filter((material) => !known.has(material)).length;
      frames.push({ rendered: draw(true), shown: await read(), builds, buildMs });
    }
    const heldFrames = frames.slice(0, HELD_FRAMES + MATERIALS).length;

    // A Material Instance that turns a Static Switch: its first use compiles, the next of the same choice does not.
    const { doc: root, add, wire } = unlit("Root");
    add("wet", "param.staticSwitch", { name: "Wet", value: false, "default:whenFalse": [0.5] });
    add("tint", "param.color", { name: "Tint", value: [0, 1, 0, 1] });
    wire("tint", "rgb", "wet", "whenTrue");
    wire("wet", "out", "output", "baseColor");
    passes.dispose();
    const plane = own[0]!;
    const turn = async (guid: string, overrides: Parameters<typeof materializeMaterialInstance>[2]) => {
      compiled = 0;
      const start = performance.now();
      const acquired = library.acquire(scene, guid, materializeMaterialInstance(root, "root", overrides));
      if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
      const buildMs = performance.now() - start, problems = await acquired.ready;
      if (problems.length) throw new Error(JSON.stringify(problems));
      plane.material = acquired.material;
      for (let settled = 0; settled < 2; await wait()) settled = draw(false) ? settled + 1 : 0;
      const ms = performance.now() - start;
      draw(true);
      const pixels = await engine.readPixels(HEIGHT / 2, HEIGHT / 2, 1, 1);
      return { buildMs, ms, programs: compiled, color: Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, 3)) };
    };
    const wet = { kind: "staticSwitch", value: true } as const;
    return {
      before, frames, heldFrames,
      dry: await turn("dry", {}),
      wet: await turn("wet", { Wet: wet }),
      wetBlue: await turn("wet-blue", { Wet: wet, Tint: { kind: "color", value: [0, 0, 1, 1] } }),
    };
  } finally {
    library.dispose();
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
