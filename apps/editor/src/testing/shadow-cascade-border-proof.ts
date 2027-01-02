/**
 * Test-build-only proof of what the sun's shadow does where one cascade hands over to the next. A floor under a sun with
 * a long wall, whose shadow has one straight edge running away from the camera across every border, and thin casters
 * whose shadows show detail: a fence, a lattice and a small tree. It measures how soft the edge is by view depth, how
 * much a shadow jumps as it passes a border, and what a frame costs. World units are centimetres.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { type AntiAliasingMethod, normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";
import { applyAuthoredLightProperties, captureShadowDiagnostics, compileMaterialPlan, setSceneRenderSettings } from "@haptic/render";
import "@haptic/render/babylon-registrations";
import { type AtlasCascadedShadowGenerator, findSceneShadowController, setAuthoredLightEnabled, setSceneBindsPreviousEffects } from "@haptic/render/editor-proofs";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";

/** What the camera walks toward: a point on the floor in the shadows of the thin casters. */
const TARGET = new Vector3(0, 0, -15);
const EYE_HEIGHT = 160;
/** The sun comes over the casters toward the camera, from the left. */
const SUN = new Vector3(0.3, -0.6, -0.55).normalize();
/** The wall stands along this line, a little off the view's own direction, so that its shadow's edge crosses the maps' texels at an angle. */
const WALL = new Vector3(Math.sin(0.2), 0, Math.cos(0.2));

export interface CascadeBorderOptions {
  level: "low" | "medium" | "high" | "ultra";
  width: number;
  height: number;
  antiAliasing: AntiAliasingMethod;
  /** Changes the sun's map once it exists, before it is measured. */
  adjust?: (generator: AtlasCascadedShadowGenerator) => void;
  /** Changes the text of a surface's fragment shader as it compiles. */
  shader?: (source: string) => string;
  /** Shadow settings over the level's. */
  shadows?: Record<string, unknown>;
}

/** How soft the wall's shadow is at a view depth: the width over which it goes from a tenth to nine tenths lit. */
export interface EdgeWidth { depth: number; centimetres: number; pixels: number; samples: number }

const linear = (byte: number) => (byte / 255) ** 2.2;

async function surface(scene: Scene, name: string, color: readonly number[]) {
  const doc = createDefaultMaterialDocument(name);
  doc.twoSided = true;
  doc.nodes.find((node) => node.id === "baseColor")!.properties.value = [...color];
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  output[materialPinDefaultPropertyKey("metallic")] = [0];
  output[materialPinDefaultPropertyKey("roughness")] = [0.9];
  output[materialPinDefaultPropertyKey("environmentInfluence")] = [0];
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error("The surface did not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name });
  if (!compiled.ok) throw new Error("The surface did not compile");
  await compiled.ready;
  return compiled.material;
}

/** Thin casters behind the target, whose shadows fall over it. */
function buildCasters(scene: Scene): Mesh[] {
  const meshes: Mesh[] = [];
  const bar = (from: Vector3, to: Vector3, thickness: number) => {
    const mesh = MeshBuilder.CreateBox("bar", { width: thickness, depth: thickness, height: Vector3.Distance(from, to) }, scene);
    mesh.position = Vector3.Center(from, to);
    const up = to.subtract(from).normalize();
    mesh.rotation.set(Math.acos(up.y), Math.atan2(up.x, up.z), 0);
    meshes.push(mesh);
  };
  const at = (x: number, y: number, z: number) => new Vector3(x, y, z);
  // A fence: posts 5 cm thick, two rails, pales 2 cm thick.
  for (let x = -330; x <= -130; x += 100) bar(at(x, 0, 60), at(x, 110, 60), 5);
  for (const y of [35, 90]) bar(at(-330, y, 60), at(-130, y, 60), 3);
  for (let x = -320; x < -130; x += 14) bar(at(x, 5, 60), at(x, 105, 60), 2);
  // A lattice: laths 2.5 cm wide, 18 cm apart.
  for (const x of [-95, 45]) bar(at(x, 0, 70), at(x, 150, 70), 5);
  bar(at(-95, 150, 70), at(45, 150, 70), 5);
  for (let along = -140; along <= 140; along += 18) for (const lean of [1, -1]) {
    // Clipped to the frame, 140 cm square from 10 cm up.
    const lo = Math.max(0, along), hi = Math.min(140, 140 + along);
    if (hi - lo < 8) continue;
    const x = (value: number) => lean > 0 ? -95 + value : 45 - value;
    bar(at(x(lo), 10 + lo - along, 70), at(x(hi), 10 + hi - along, 70), 2.5);
  }
  // A small tree: a trunk, branches that fork three times, and leaves.
  const leaves: Vector3[] = [];
  const grow = (from: Vector3, direction: Vector3, length: number, thickness: number, forks: number, turn: number) => {
    const to = from.add(direction.scale(length));
    bar(from, to, thickness);
    if (!forks) { leaves.push(to); return; }
    for (let index = 0; index < 3; index++) {
      const around = turn + index * 2.1, side = at(Math.cos(around), 0.15, Math.sin(around));
      grow(to, direction.scale(0.8).add(side.scale(0.65)).normalize(), length * 0.68, thickness * 0.55, forks - 1, around + 0.7);
    }
  };
  grow(at(190, 0, 90), at(0, 1, 0), 60, 7, 3, 0.4);
  leaves.forEach((place, index) => {
    const leaf = MeshBuilder.CreatePlane("leaf", { width: 5, height: 9 }, scene);
    leaf.position = place;
    leaf.rotation.set(index * 1.3, index * 2.1, index * 0.7);
    meshes.push(leaf);
  });
  return meshes;
}

/** The scene, drawn by the production frame graph, and what can be asked of it. */
export async function openCascadeBorder(options: CascadeBorderOptions) {
  const { width, height } = options;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(width, height);
  let rewritten = 0;
  if (options.shader) {
    const create = engine.createEffect.bind(engine) as (...args: unknown[]) => unknown;
    engine.createEffect = ((base: { fragmentSource?: string }, ...rest: unknown[]) => {
      const source = base?.fragmentSource;
      if (!source?.includes("hapticSunLookup sun = hapticSunCascade(P);")) return create(base, ...rest);
      rewritten += 1;
      return create({ ...base, fragmentSource: options.shader!(source) }, ...rest);
    }) as typeof engine.createEffect;
  }
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.45, 0.6, 0.78, 1);
  const camera = new FreeCamera("camera", Vector3.Zero(), scene);
  camera.fov = Math.PI / 3;
  camera.minZ = 10;
  camera.maxZ = 100_000;
  scene.activeCamera = camera;
  setSceneBindsPreviousEffects(scene);
  setSceneRenderSettings(scene, {
    mode: "pbr",
    antiAliasing: { method: options.antiAliasing },
    effects: normalizeRenderEffectsSettings(undefined),
    quality: normalizeRenderingQuality({}),
    shadows: normalizeShadowSettings({ profile: options.level, ...options.shadows }),
  });
  const floor = MeshBuilder.CreateGround("floor", { width: 20_000, height: 20_000 }, scene);
  floor.material = await surface(scene, "floor", [0.62, 0.58, 0.5]);
  const casters = buildCasters(scene), wood = await surface(scene, "wood", [0.32, 0.2, 0.12]);
  // The wall stands to the right of the camera's way, its shadow's far edge from its top.
  const wall = MeshBuilder.CreateBox("wall", { width: 10, height: 200, depth: 6000 }, scene);
  wall.rotation.y = Math.atan2(WALL.x, WALL.z);
  casters.push(wall);
  for (const mesh of casters) mesh.material = wood;
  const showWall = (shown: boolean) => { for (const mesh of casters) mesh.setEnabled((mesh === wall) === shown); };
  showWall(false);
  const sky = new HemisphericLight("sky", Vector3.Up(), scene);
  applyAuthoredLightProperties(sky, { color: [0.7, 0.8, 1], intensity: 0.5, castShadows: false, range: 1200, outerAngle: 70, innerAngle: 40, groundColor: [0.4, 0.4, 0.4] });
  const sun = new DirectionalLight("sun", SUN, scene);
  applyAuthoredLightProperties(sun, { color: [1, 0.95, 0.85], intensity: 2, castShadows: true, range: 4000, outerAngle: 70, innerAngle: 40 });
  const graph = new ForwardSceneFrameGraph(scene);
  const render = async () => {
    await graph.prepare(camera);
    engine.beginFrame();
    try { graph.render(camera, false); } finally { engine.endFrame(); }
  };
  const map = () => sun.getShadowGenerator() as unknown as AtlasCascadedShadowGenerator | null;
  const settle = async () => {
    const deadline = performance.now() + 120_000;
    let adjusted: unknown = null;
    for (let ready = 0; ready < 3;) {
      await render();
      const generator = map();
      if (generator && adjusted !== generator) { options.adjust?.(generator); adjusted = generator; ready = 0; }
      ready = generator && graph.readiness(camera).ready ? ready + 1 : 0;
      if (performance.now() > deadline) throw new Error("The scene did not settle");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  };
  /** Puts the camera so that the target lies at a view depth of `distance`, seen from standing height or `eye`. */
  const place = (distance: number, eye = EYE_HEIGHT, target = TARGET) => {
    camera.position.set(target.x, eye, target.z - Math.sqrt(distance * distance - eye * eye));
    camera.setTarget(target);
  };
  const read = async () => {
    const pixels = await engine.readPixels(0, 0, width, height);
    return new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  };
  place(600);
  await settle();
  /** How much of the sun each pixel takes (0 to 1): the picture between one without the sun and one without its shadow. */
  const sunShare = async () => {
    await render();
    const drawn = (await read()).slice();
    sun.shadowEnabled = false;
    await render(); await render();
    const open = (await read()).slice();
    setAuthoredLightEnabled(sun, false);
    await render(); await render();
    const dark = (await read()).slice();
    setAuthoredLightEnabled(sun, true);
    sun.shadowEnabled = true;
    await settle();
    return Float32Array.from({ length: width * height }, (_, pixel) => {
      const at = pixel * 4, full = linear(open[at]!) - linear(dark[at]!);
      return full > 0.02 ? (linear(drawn[at]!) - linear(dark[at]!)) / full : Number.NaN;
    });
  };
  /** The floor's point under each pixel, with its view depth. Rows from the bottom, as pixels are read. */
  const floorAt = (x: number, y: number) => {
    const tan = Math.tan(camera.fov / 2), right = camera.getDirection(Vector3.Right()), up = camera.getDirection(Vector3.Up()), forward = camera.getDirection(Vector3.Forward());
    const u = ((x + 0.5) / width * 2 - 1) * tan * width / height, v = ((y + 0.5) / height * 2 - 1) * tan;
    const ray = forward.add(right.scale(u)).add(up.scale(v));
    if (ray.y > -1e-4) return null;
    const depth = camera.position.y / -ray.y;
    return { point: camera.position.add(ray.scale(depth)), depth };
  };
  /** Puts the wall so that the straight edge of its shadow runs through the origin, along `WALL`; the vector across it. */
  const wallEdgeThroughOrigin = () => {
    // The top edge's shadow lies this far along the sun from the wall's foot.
    const reach = SUN.scale(200 / -SUN.y), across = new Vector3(WALL.z, 0, -WALL.x);
    const edgeOffset = Vector3.Dot(reach, across) + Math.sign(Vector3.Dot(reach, across)) * 5;
    wall.position = across.scale(-edgeOffset).add(new Vector3(0, 100, 0));
    return across;
  };
  return {
    engine, scene, camera, sun, canvas,
    rewritten: () => rewritten,
    render, settle, place, read,
    density: () => map()!.cascadeDensity,
    lengths: () => [...map()!.cascadeLengths],
    blend: () => map()!.cascadeBlendPercentage,
    tiles: () => map()!.tiles.map(({ size }) => size),
    /** The edge of the wall's shadow in slices of view depth `step` deep, from `from` to `to`, with the camera's eye on it. */
    async edgeWidths(from: number, to: number, step: number, reachAcross = 20): Promise<EdgeWidth[]> {
      showWall(true);
      // The camera's middle follows the edge.
      const middle = (from + to) / 2, across = wallEdgeThroughOrigin();
      const slices = Array.from({ length: Math.ceil((to - from) / step) }, () => [] as { off: number; lit: number }[]);
      // From high up, where the floor is seen least at a slant, and from several places beside each other.
      for (let view = 0; view < 4; view++) {
        place(middle, middle * 0.7, new Vector3((view - 1.5) * middle * 0.02, 0, 0));
        await settle();
        const share = await sunShare();
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const lit = share[y * width + x]!;
          if (Number.isNaN(lit)) continue;
          const floorPoint = floorAt(x, y);
          if (!floorPoint || floorPoint.depth < from || floorPoint.depth >= to) continue;
          const off = Vector3.Dot(floorPoint.point, across);
          if (Math.abs(off) < reachAcross) slices[Math.floor((floorPoint.depth - from) / step)]!.push({ off, lit });
        }
      }
      showWall(false);
      return slices.map((points, index) => {
        const depth = from + (index + 0.5) * step, perPixel = 2 * depth * Math.tan(camera.fov / 2) / height;
        points.sort((a, b) => a.off - b.off);
        // The mean over a window of the sorted points, which rises or falls once across the edge.
        const window = Math.max(5, Math.floor(points.length / 150)), mean = points.map((_, at) => {
          const part = points.slice(Math.max(0, at - window), at + window + 1);
          return part.reduce((sum, { lit }) => sum + lit, 0) / part.length;
        });
        const rises = mean.length > 0 && mean.at(-1)! > mean[0]!;
        const crossing = (level: number) => {
          const at = mean.findIndex((value, place) => place > 0 && (rises ? value >= level : value <= level));
          return at < 0 ? Number.NaN : points[at]!.off;
        };
        const centimetres = Math.abs(crossing(0.9) - crossing(0.1));
        return { depth, centimetres, pixels: centimetres / perPixel, samples: points.length };
      });
    },
    /** What the light block's reads are said to be, per cascade (`shadowViewFetches`). */
    reads: () => captureShadowDiagnostics(scene).lights.find(({ type }) => type === "DirectionalLight")!.generator!.projections.map(({ reads }) => reads!),
    /**
     * Drawn with `countShadowReads`: how many of the floor's pixels in each of the reported bands took how many reads of
     * the shadow map, apart by whether they are drawn wholly lit, wholly shadowed or between. Two views at each border.
     */
    async countedReads() {
      wallEdgeThroughOrigin();
      for (const mesh of casters) mesh.setEnabled(true);
      const cascades = this.reads(), count = () => ({ lit: {} as Record<number, number>, shadowed: {} as Record<number, number>, between: {} as Record<number, number> });
      const counted = cascades.map((bands) => bands.map(count));
      for (const end of this.density().slice(0, -1).map((cascade) => cascade.end)) for (const across of [0, 60]) {
        place(end, end * 0.7, new Vector3(across, 0, 0));
        await settle();
        await render();
        const pixels = await read();
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const depth = floorAt(x, y)?.depth, at = (y * width + x) * 4;
          // Blue marks the floor.
          if (depth === undefined || pixels[at + 2] !== 255) continue;
          const cascade = this.density().findIndex((one) => depth < one.end);
          if (cascade < 0) continue;
          const bands = cascades[cascade]!, band = bands.filter(({ from }) => depth >= from).length - 1;
          // Not within a hand's breadth of a change, where rounding may put a pixel on either side.
          if (band < 0 || [...bands.map(({ from }) => from), this.density()[cascade]!.end].some((from) => Math.abs(depth - from) < 5)) continue;
          const kind = pixels[at + 1]! > 200 ? "lit" : pixels[at + 1]! < 50 ? "shadowed" : "between", reads = Math.round(pixels[at]! / READ_STEP);
          const tally = counted[cascade]![band]![kind];
          tally[reads] = (tally[reads] ?? 0) + 1;
        }
      }
      showWall(false);
      return counted;
    },
    /** Milliseconds a frame takes on this machine while the camera moves, so that the sun's map draws: whole, and without the map's own passes. */
    async cost(distance: number, frames = 15) {
      const controller = findSceneShadowController(scene)!;
      const median = async () => {
        const times: number[] = [];
        for (let frame = 0; frame < frames; frame++) {
          place(distance + frame * 0.5);
          await graph.prepare(camera);
          const started = performance.now();
          engine.beginFrame();
          graph.render(camera, false);
          engine.endFrame();
          await engine.readPixels(0, 0, 1, 1);
          times.push(performance.now() - started);
        }
        return times.sort((a, b) => a - b)[frames >> 1]!;
      };
      place(distance);
      await settle();
      const whole = await median(), draws = controller.shadowDrawCalls();
      controller.setDebug("sunpasses", false);
      const withoutPasses = await median();
      controller.setDebug("sunpasses", true);
      return { whole, withoutPasses, draws };
    },
    /**
     * The jump a shadow makes as it passes `border`, apart from everything else that changes as the camera moves: the
     * floor within 15 cm of the border's view depth, drawn once from the cascade before it and once from the one after,
     * by the same camera, with the thin casters' shadows at several places across it. `change` is the mean difference
     * and `largest` its 95th percentile, both as shares of the whole step from sunlit to shadowed; `detail` is how much
     * of the shadows' contrast the farther cascade keeps.
     */
    async jump(border: number) {
      const generator = map()!, end = generator.cascadeEnds[border]!, strip = generator.cascadeBlendPercentage * generator.cascadeLengths[border]!;
      const ends = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(generator), "cascadeEnds")!.get!;
      let moved = 0;
      // Only what the light block is told of: the maps stay as they are.
      Object.defineProperty(generator, "cascadeEnds", { configurable: true, get: () => ends.call(generator).map((value: number, index: number) => index === border ? value + moved : value) });
      const near: number[] = [], far: number[] = [];
      let low = 255, high = 0;
      try {
        for (let offset = -75; offset <= 75; offset += 30) {
          place(end + offset);
          const pictures: Uint8Array[] = [];
          for (const shift of [strip + 20, -20]) {
            moved = shift;
            await render(); await render();
            pictures.push((await read()).slice());
          }
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const seen = floorAt(x, y);
            if (!seen || Math.abs(seen.depth - end) > 15 || Math.abs(seen.point.x) > 330 || seen.point.z > 45 || seen.point.z < -110) continue;
            const at = (y * width + x) * 4 + 1, before = linear(pictures[0]![at]!), after = linear(pictures[1]![at]!);
            near.push(before); far.push(after);
            low = Math.min(low, before); high = Math.max(high === 0 ? before : high, before);
          }
        }
      } finally { delete (generator as unknown as Record<string, unknown>).cascadeEnds; }
      const differences = near.map((value, index) => Math.abs(value - far[index]!) / (high - low)).sort((a, b) => a - b);
      const spread = (values: number[]) => { const mean = values.reduce((a, b) => a + b, 0) / values.length; return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length); };
      return { end, strip, points: near.length, change: differences.reduce((a, b) => a + b, 0) / differences.length, largest: differences[Math.floor(differences.length * 0.95)]!, detail: spread(far) / spread(near) };
    },
    dispose() {
      graph.dispose();
      scene.dispose();
      engine.dispose();
      canvas.remove();
    },
  };
}

/** How far apart two counts of reads lie in the red a pixel is drawn with, of 255. */
const READ_STEP = 6;

/**
 * A surface's fragment shader that draws, instead of light, how often a pixel reads the shadow map (red, `READ_STEP` a
 * read), whether the sun's shadow there is whole, none or between (green: 0, 1 or a half) and that it is the pale floor, not a dark caster (blue).
 */
function countShadowReads(source: string): string {
  const put = (text: string, line: string, instead: string) => {
    if (!text.includes(line)) throw new Error(`The light block's shader has no line "${line}"`);
    return text.replaceAll(line, instead);
  };
  const tap = "float hapticAtlasTap(vec2 uv, float layer, float depth) {";
  const faded = "if (sun.fades) sunShadow = mix(sunShadow, 1.0, sun.fade);\n      for";
  const lights = "hapticDirectLights(hapticS, hapticP, hapticN, hapticV, hapticDiffuseLight, hapticSpecularLight);";
  let counted = put(source, tap, `int hapticProofReads = 0;\nfloat hapticProofSun = 1.0;\n${tap}\n  hapticProofReads++;`);
  counted = put(counted, faded, `hapticProofSun = sunShadow;\n      ${faded}`);
  return put(counted, lights, `${lights}
hapticDiffuseLight = hapticToLinear(vec3(float(hapticProofReads) * ${(READ_STEP / 255).toFixed(6)}, hapticProofSun <= 0.0 ? 0.0 : hapticProofSun >= 1.0 ? 1.0 : 0.5, step(0.15, hapticS.diffuse.g))) / max(hapticS.diffuse, vec3(1e-4));
hapticSpecularLight = vec3(0.0);`);
}

/** What the reads of the sun's shadow map are said to be at a quality level, per cascade and band of view depth, and what the pixels there take. */
export async function runCascadeReadsProof(level: CascadeBorderOptions["level"], cappedSkip = false) {
  const view = await openCascadeBorder({ level, width: 800, height: 600, antiAliasing: "off", shader: countShadowReads });
  try {
    findSceneShadowController(view.scene)!.setDebug("cappedskip", cappedSkip);
    await view.settle();
    return { ends: view.density().map(({ end }) => end), reads: view.reads(), counted: await view.countedReads(), rewritten: view.rewritten() };
  } finally { view.dispose(); }
}

/** The border between the first two cascades, or the second and third: where it lies and what the edge does there. */
export async function runCascadeBorderProof(level: CascadeBorderOptions["level"], border: 0 | 1) {
  const view = await openCascadeBorder({ level, width: 800, height: 600, antiAliasing: "off" });
  try {
    const cascades = view.density(), end = cascades[border]!.end, blend = view.blend() * view.lengths()[border]!;
    const edge = await view.edgeWidths(end * 0.8, end * 1.2, end * 0.02, border ? 60 : 20);
    return { cascades, blend, tiles: view.tiles(), edge, jump: await view.jump(border) };
  } finally { view.dispose(); }
}
