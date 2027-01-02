import {
  createDefaultRenderTargetCaptureProperties,
  createDefaultScene,
  createDefaultSunActor,
  createSkyboxComponent,
  DEFAULT_SCENE_SUN_ACTOR_ID,
  DEFAULT_SCENE_SUN_POSITION,
  lookAtRotation,
  NEW_3D_PROJECT_EFFECTS,
  normalizeCelShadingSettings,
  normalizePixelArtSettings,
  normalizeRenderEffectsSettings,
  normalizeShadowProjectSettings,
  parseAreaRectLightProperties,
  parseDecalProperties,
  parseDeformerProperties,
  parseFogVolumeProperties,
  parseMirrorProperties,
  parseReflectionProbeProperties,
  parseOutlineProperties,
  parseSpringArmProperties,
  RENDER_TARGET_CAPTURE_QUALITY_LABELS,
  RENDER_TARGET_MODE_LABELS,
  sampleSplineArcPath,
  sampleSplinePath,
  SPLINE_DISTANCE_SUBDIVISIONS,
  splineArcPath,
  type ProjectSettings,
  type RenderTargetCaptureQuality,
  type RenderTargetMode,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
  WATER_STYLE_IDS,
  WATER_STYLES,
} from "@haptic/core";
import { engineScriptApiFor } from "@haptic/object-model";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import {
  actor,
  comp,
  importedSkyFaces,
  meshComp,
  requireRef,
  SCENE_SAVE_ORDER,
  tf,
  tfm,
  instanceComponents,
  type FeatureTestClassRef,
  type FeatureTestContext,
  type Vec3,
} from "./context";
import {
  classGraph,
  gChain,
  gExec,
  getVar,
  gNode,
  gWire,
  printString,
  setVar,
  varMember,
  type GraphNode,
} from "./graph";
import { FEATURE_TEST_CAMERA_TOUR, FEATURE_TEST_MAIN_CAMERA, FEATURE_TEST_PROFILE_VIEWS, m, metrePoint, type FeatureTestZoneId } from "./layout";

/**
 * Rendering area: lights and shadows, effects (fog volume, outline, lattice
 * deformer, 3D text, dynamic runtime mesh, spring arm), render targets and mirrors, the
 * automatic Model LOD lane, the touring main camera / sky / sun, project
 * render settings, scalability console commands and the `FT_Lights` scene.
 * Zone offsets and lengths are written in metres and converted with `m`, `tfm` and `metrePoint`.
 */

const RENDER_FOLDER = "Rendering";
const SKY_FOLDER = "Sky";
const SCENES_FOLDER = "Scenes";

/**
 * One capture per Render Target mode, plus a High Quality Scene Color capture beside the Fast one (FT_World's lake
 * capture is Full Quality); WorldNormal captures on request only. The High Quality view is a second camera over the
 * subjects at 256². Perf knob.
 */
const CAPTURES = [
  { key: "SceneColor", mode: "SceneColor", quality: "fast", size: 512, everyFrame: true, x: -9, y: 3 },
  { key: "SceneColorHighQuality", mode: "SceneColor", quality: "highQuality", size: 256, everyFrame: true, x: -3, y: 3.5 },
  { key: "DepthPass", mode: "DepthPass", quality: "fast", size: 256, everyFrame: true, x: 3, y: 4 },
  { key: "WorldNormal", mode: "WorldNormal", quality: "fast", size: 256, everyFrame: false, x: 9, y: 3 },
] as const satisfies ReadonlyArray<{
  key: string; mode: RenderTargetMode; quality: RenderTargetCaptureQuality; size: number; everyFrame: boolean; x: number; y: number;
}>;
type CaptureKey = (typeof CAPTURES)[number]["key"];

/** Horizontal distances (m) from the LOD Lane Camera to each menorah instance. */
const LOD_DISTANCES = [4, 8, 16, 32, 48] as const;
const LOD_MODEL_SCALE = 3;
const LOD_CAMERA_X = -27;

/** Unshadowed point lights in `FT_Lights` (8 × 6 grid). */
const LIGHT_GRID_COLUMNS = 8;
const LIGHT_GRID_ROWS = 6;
const LIGHT_GRID_SPACING = 3;
const LIGHT_GRID_CAMERA = { position: metrePoint([0, 16, -18]), target: metrePoint([0, 0, 6]) };

const POST_PROCESS_ENTRY_ID = "ft-render-post-process";
const LIGHT_GRID_POST_PROCESS_ENTRY_ID = "ft-render-grid-post-process";

interface RenderingRefs {
  targets: Record<CaptureKey, { renderTarget: string; monitorMaterial: string }>;
  springArm: PlacedClass;
  tourPath: PlacedClass;
  cameraTour: PlacedClass;
  dynamicMesh: PlacedClass;
  decalSpawner: PlacedClass;
  frustumWatcher: PlacedClass;
  manualCapture: PlacedClass;
  /** Material override that ripples a Mirror's reflection through a Mirror Reflection node. */
  mirrorRipple: string;
  /** Mirror-finish surface for the reflection probe booth. */
  chrome: string;
}

/** A Class plus the prefab components its scene instances copy. */
interface PlacedClass {
  ref: FeatureTestClassRef;
  components: SerializedComponent[];
}

const refsByContext = new WeakMap<FeatureTestContext, RenderingRefs>();

/**
 * Create rendering assets: Skybox Creator, Render Targets with their sampler
 * Textures and monitor Materials, the spring arm / camera tour / dynamic mesh /
 * manual capture Classes, the `ft_*` scalability commands (shading, Anti-Aliasing Method, occlusion culling) and
 * the `FT_Lights` scene.
 */
export async function buildFeatureTestRendering(ctx: FeatureTestContext): Promise<void> {
  await createSkyboxCreator(ctx);
  const targets = await createRenderTargets(ctx);
  const springArm = await saveSpringArmRig(ctx);
  const { tourPath, cameraTour } = await saveCameraTour(ctx);
  const dynamicMesh = await saveDynamicMesh(ctx);
  const decalSpawner = await saveDecalSpawner(ctx);
  const frustumWatcher = await saveFrustumWatcher(ctx);
  const manualCapture = await saveManualCapture(ctx, targets.WorldNormal.renderTarget);
  const mirrorRipple = (await ctx.createAsset("Material", RENDER_FOLDER, "FT_RenderMirrorRipple", {
    payload: mirrorRippleMaterial("FT_RenderMirrorRipple"),
  })).guid;
  await saveScalabilityCommands(ctx);
  await addLightsScene(ctx);
  const chrome = await ctx.createAsset("Material", RENDER_FOLDER, "FT_RenderChrome", { payload: chromeMaterial("FT_RenderChrome") });
  refsByContext.set(ctx, { targets, springArm, tourPath, cameraTour, dynamicMesh, decalSpawner, frustumWatcher, manualCapture, mirrorRipple, chrome: chrome.guid });
}

/**
 * Place the main camera, sky, sun and every rendering zone in the main scene,
 * then queue the project render settings.
 */
export async function placeFeatureTestRendering(ctx: FeatureTestContext): Promise<void> {
  const refs = refsByContext.get(ctx);
  if (!refs) throw new Error("FeatureTest rendering assets must be built before placement.");
  placeGlobals(ctx, refs);
  placeLights(ctx);
  placeEffects(ctx, refs);
  placeRenderTargets(ctx, refs);
  placeLodLane(ctx);
  placeProfileViews(ctx);
  ctx.patchSettings((settings) => applyRenderSettings(settings, ctx.assets.textures.colorGradingLut));
}

// ---------------------------------------------------------------------------
// Assets

/** Decode-free Skybox Creator: the imported net is the source, the six face Textures its outputs. */
async function createSkyboxCreator(ctx: FeatureTestContext): Promise<void> {
  await ctx.createAsset("SkyboxCreator", SKY_FOLDER, "FT_RenderSkyCreator", {
    payload: {
      sourceTextureGuid: requireRef(ctx.assets.textures.skyboxNet, "the Skybox Creator net Texture"),
      sourcePlacement: null,
      generatedFaces: importedSkyFaces(ctx),
    },
  });
}

async function createRenderTargets(ctx: FeatureTestContext): Promise<RenderingRefs["targets"]> {
  const targets = {} as RenderingRefs["targets"];
  for (const { key, mode, size } of CAPTURES) {
    const renderTarget = await ctx.createAsset("RenderTarget", RENDER_FOLDER, `FT_RenderTarget${key}`, {
      payload: { mode, width: size, height: size },
    });
    const texture = await ctx.createAsset("RenderTargetTexture", RENDER_FOLDER, `FT_RenderTexture${key}`, {
      payload: { renderTargetGuid: renderTarget.guid },
    });
    const name = `FT_RenderMonitor${key}`;
    const monitor = await ctx.createAsset("Material", RENDER_FOLDER, name, {
      payload: monitorMaterial(name, texture.guid),
    });
    targets[key] = { renderTarget: renderTarget.guid, monitorMaterial: monitor.guid };
  }
  return targets;
}

/** Fully metallic, nearly smooth surface: it shows the image-based lighting it reflects. */
function chromeMaterial(name: string): Record<string, unknown> {
  const doc = createDefaultMaterialDocument(name);
  const output = doc.nodes.find((node) => node.type === "output.surface");
  if (!output) throw new Error("FeatureTest chrome Material has no surface output.");
  output.properties = { ...output.properties, "default:metallic": [1], "default:roughness": [0.05] };
  return doc as unknown as Record<string, unknown>;
}

/** Unlit surface sampling a Render Target Texture into Base Color. */
export function monitorMaterial(name: string, textureGuid: string): Record<string, unknown> {
  const doc = createDefaultMaterialDocument(name);
  const output = doc.nodes.find((node) => node.type === "output.surface");
  if (!output) throw new Error("FeatureTest monitor Material has no surface output.");
  doc.shadingModel = "unlit";
  doc.nodes = [
    output,
    { id: "capture", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid } },
  ];
  doc.edges = [{
    id: `capture:rgb:${output.id}:baseColor`,
    sourceNodeId: "capture",
    sourcePinId: "rgb",
    targetNodeId: output.id,
    targetPinId: "baseColor",
  }];
  return doc as unknown as Record<string, unknown>;
}

/**
 * Unlit surface showing a Mirror's reflection through a Mirror Reflection node, its Offset rippled by two drifting
 * Perlin noises (about 1% of the screen) and tinted cool, as water or warped glass would.
 */
function mirrorRippleMaterial(name: string): Record<string, unknown> {
  const doc = createDefaultMaterialDocument(name);
  const output = doc.nodes.find((node) => node.type === "output.surface");
  if (!output) throw new Error("FeatureTest mirror Material has no surface output.");
  doc.shadingModel = "unlit";
  const at = (column: number, row: number) => ({ x: column * 300, y: row * 170 });
  doc.nodes = [
    output,
    { id: "uv", type: "input.uv", position: at(-6, 0), properties: {} },
    { id: "time", type: "input.time", position: at(-6, 1), properties: {} },
    { id: "split", type: "vector.split", position: at(-5, 0), properties: {} },
    { id: "u", type: "math.multiply", position: at(-4, 0), properties: { "default:b": [6] } },
    { id: "v", type: "math.multiply", position: at(-4, 1), properties: { "default:b": [9] } },
    { id: "drift", type: "math.multiply", position: at(-4, 2), properties: { "default:b": [0.8] } },
    { id: "coordsA", type: "vector.combine", position: at(-3, 0), properties: {} },
    { id: "coordsB", type: "vector.combine", position: at(-3, 1), properties: {} },
    { id: "noiseA", type: "noise.perlin", position: at(-2, 0), properties: {} },
    { id: "noiseB", type: "noise.perlin", position: at(-2, 1), properties: {} },
    { id: "rippleX", type: "math.multiply", position: at(-1, 0), properties: { "default:b": [0.012] } },
    { id: "rippleY", type: "math.multiply", position: at(-1, 1), properties: { "default:b": [0.012] } },
    { id: "offset", type: "vector.combine", position: at(0, 0), properties: {} },
    { id: "reflection", type: "input.mirrorReflection", position: at(1, 0), properties: {} },
    { id: "tint", type: "math.multiply", position: at(2, 0), properties: { "default:b": [0.75, 0.9, 1], "pinType:b": "vec3" } },
  ];
  const wires: [string, string, string, string][] = [
    ["uv", "uv", "split", "value"],
    ["split", "x", "u", "a"],
    ["split", "y", "v", "a"],
    ["time", "time", "drift", "a"],
    ["u", "out", "coordsA", "x"], ["v", "out", "coordsA", "y"], ["drift", "out", "coordsA", "z"],
    ["v", "out", "coordsB", "x"], ["u", "out", "coordsB", "y"], ["drift", "out", "coordsB", "z"],
    ["coordsA", "xyz", "noiseA", "coordinates"],
    ["coordsB", "xyz", "noiseB", "coordinates"],
    ["noiseA", "out", "rippleX", "a"],
    ["noiseB", "out", "rippleY", "a"],
    ["rippleX", "out", "offset", "x"], ["rippleY", "out", "offset", "y"],
    ["offset", "xy", "reflection", "offset"],
    ["reflection", "color", "tint", "a"],
    ["tint", "out", output.id, "baseColor"],
  ];
  doc.edges = wires.map(([from, fromPin, to, toPin]) => ({
    id: `${from}:${fromPin}:${to}:${toPin}`, sourceNodeId: from, sourcePinId: fromPin, targetNodeId: to, targetPinId: toPin,
  }));
  return doc as unknown as Record<string, unknown>;
}

/** Array member getter (the shared helper reads scalars only). */
function getArrayVar(id: string, member: ReturnType<typeof varMember>, x: number, y: number): GraphNode {
  const node = getVar(id, member, x, y);
  node.data.container = "array";
  return node;
}

/**
 * Orbiting rig: Tick yaws the actor, so the off-axis arm shows location and
 * rotation lag. Its Camera Probe pulls the arm in each time it sweeps through
 * the Camera Probe Wall beside the rig, then eases it back out.
 */
async function saveSpringArmRig(ctx: FeatureTestContext): Promise<PlacedClass> {
  const turnRate = varMember("ft-render-var-turn-rate", "TurnRate", "float", 40, { category: "Spring Arm" });
  const components: SerializedComponent[] = [
    { ...meshComp("prefab-post", "cylinder"), transform: tfm([0, 0.75, 0], { scale: [0.4, 1, 0.4] }) },
    { ...meshComp("prefab-target", "sphere"), transform: tfm([2, 0.75, 0], { scale: [0.6, 0.6, 0.6] }) },
    comp("prefab-arm", "SpringArmComponent", {
      ...parseSpringArmProperties({
        armLength: m(4),
        enableLocationLag: true,
        locationLagSpeed: 3,
        enableRotationLag: true,
        rotationLagSpeed: 2.5,
        drawDebugLag: true,
        cameraProbe: true,
        probeReturnSpeed: 4,
      }),
    }, tfm([2, 1, 0], { rotationDeg: [25, 0, 0] })),
    comp("prefab-camera", "CameraComponent", { fieldOfView: 70, farClip: m(300) }, undefined, { parentId: "prefab-arm" }),
  ];
  const graph = classGraph({
    members: [turnRate],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-turn-rate", turnRate, 0, 160),
      gNode("degrees", "math.mul", 240, 120),
      gNode("yaw", "struct.makeRotator", 460, 120, { "default:pitch": 0, "default:roll": 0 }),
      gNode("self", "actor.getSelf", 240, 300),
      gNode("current", "transform.getRotation", 460, 300),
      gNode("combine", "rotator.combine", 700, 200),
      gNode("turn", "transform.setRotation", 940, 0),
    ],
    edges: [
      gExec("tick", "turn"),
      gWire("tick", "deltaSeconds", "degrees", "a"),
      gWire("get-turn-rate", "value", "degrees", "b"),
      gWire("degrees", "out", "yaw", "yaw"),
      gWire("self", "out", "current", "target"),
      gWire("self", "out", "turn", "target"),
      gWire("current", "out", "combine", "a"),
      gWire("yaw", "out", "combine", "b"),
      gWire("combine", "out", "turn", "rotation"),
    ],
  });
  const ref = await ctx.saveClass({ folder: RENDER_FOLDER, name: "FT_RenderSpringArmRig", parentClass: "Actor", graph });
  return { ref, components };
}

/** World start pose of the camera tour: the Spline's first point, facing along it. */
function cameraTourStart(): { position: Vec3; ahead: Vec3 } {
  const body = { points: FEATURE_TEST_CAMERA_TOUR.points, curvature: 1, closed: true };
  const samples = sampleSplinePath(body, { subdivisions: SPLINE_DISTANCE_SUBDIVISIONS });
  const start = sampleSplineArcPath(splineArcPath(samples.map((sample) => sample.position), true), 0);
  const [x, y, z] = start.position;
  return { position: [x, y, z], ahead: [x + start.direction[0], y + start.direction[1], z + start.direction[2]] };
}

/**
 * Camera tour: `FT_RenderCameraPath` carries the closed tour Spline, and the
 * main camera `FT_RenderCameraTour` rides it. Each Tick advances Distance by
 * TourSpeed (wrapped by Get Spline Length), moves the actor to Get Location at
 * Distance Along Spline and faces the travel direction; the camera sits on a
 * lagging Spring Arm, so it trails the path smoothly in Play.
 */
async function saveCameraTour(ctx: FeatureTestContext): Promise<{ tourPath: PlacedClass; cameraTour: PlacedClass }> {
  const pathComponents: SerializedComponent[] = [
    comp("prefab-spline", "SplineComponent", { points: FEATURE_TEST_CAMERA_TOUR.points, curvature: 1, closed: true }),
  ];
  const pathRef = await ctx.saveClass({
    folder: RENDER_FOLDER,
    name: "FT_RenderCameraPath",
    parentClass: "Actor",
    graph: classGraph({ components: pathComponents }),
  });
  const splineFunction = (name: string) => {
    const fn = engineScriptApiFor("SplineComponent")?.functions?.find((entry) => entry.name === name);
    if (!fn) throw new Error(`SplineComponent has no "${name}" function.`);
    return gNode(name === "Get Spline Length" ? "length" : "sample", "functions.call", 0, 0, {
      functionName: fn.name,
      classId: "SplineComponent",
      implicitSelf: false,
      pins: fn.pins.map((pin) => ({ ...pin })),
      runtime: fn.runtime,
    });
  };
  const speed = varMember("ft-render-var-tour-speed", "TourSpeed", "float", FEATURE_TEST_CAMERA_TOUR.speed, { category: "Camera Tour" });
  const distance = varMember("ft-render-var-tour-distance", "Distance", "float", 0, { category: "Camera Tour" });
  const components: SerializedComponent[] = [
    comp("prefab-arm", "SpringArmComponent", {
      ...parseSpringArmProperties({
        armLength: m(9),
        enableLocationLag: true,
        locationLagSpeed: 1.5,
        enableRotationLag: true,
        rotationLagSpeed: 1.2,
      }),
    }, tf([0, 0, 0], { rotationDeg: [18, 0, 0] })),
    comp("prefab-cam", "CameraComponent", {
      projectionMode: "perspective",
      fieldOfView: 60,
      nearClip: m(0.1),
      farClip: m(1000),
      attemptPossessViewTarget: true,
    }, undefined, { parentId: "prefab-arm" }),
  ];
  const at = (node: GraphNode, x: number, y: number): GraphNode => ({ ...node, position: { x, y } });
  const graph = classGraph({
    members: [speed, distance],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      gNode("path", "actor.getOfClass", 0, 200, { "default:classId": pathRef.classId }),
      gNode("spline", "component.getNamed", 240, 200, { componentClassId: "SplineComponent", implicitSelf: false }),
      at(splineFunction("Get Spline Length"), 480, 0),
      getVar("get-distance", distance, 480, 260),
      getVar("get-speed", speed, 480, 360),
      gNode("step", "math.mul", 700, 320),
      gNode("advance", "math.add", 900, 260),
      gNode("wrap", "math.mod", 1100, 200),
      setVar("set-distance", distance, 1300, 0),
      at(splineFunction("Get Location at Distance Along Spline"), 1540, 0),
      gNode("ahead", "math.add", 1800, 240, { aType: "vec3", bType: "vec3" }),
      gNode("face", "rotator.lookAt", 2020, 200),
      gNode("self", "actor.getSelf", 2020, 360),
      gNode("move", "transform.setLocation", 1800, 0),
      gNode("turn", "transform.setRotation", 2260, 0),
    ],
    edges: [
      gWire("tick", "execOut", "length", "exec"),
      gWire("length", "then", "set-distance", "execIn"),
      gWire("set-distance", "execOut", "sample", "exec"),
      gWire("sample", "then", "move", "execIn"),
      ...gChain("move", "turn"),
      gWire("path", "out", "spline", "actor"),
      gWire("spline", "out", "length", "target"),
      gWire("spline", "out", "sample", "target"),
      gWire("tick", "deltaSeconds", "step", "a"),
      gWire("get-speed", "value", "step", "b"),
      gWire("get-distance", "value", "advance", "a"),
      gWire("step", "out", "advance", "b"),
      gWire("advance", "out", "wrap", "a"),
      gWire("length", "length", "wrap", "b"),
      gWire("wrap", "out", "set-distance", "value"),
      gWire("set-distance", "out", "sample", "distance"),
      gWire("sample", "location", "ahead", "a"),
      gWire("sample", "direction", "ahead", "b"),
      gWire("sample", "location", "face", "from"),
      gWire("ahead", "out", "face", "target"),
      gWire("self", "out", "move", "target"),
      gWire("sample", "location", "move", "location"),
      gWire("self", "out", "turn", "target"),
      gWire("face", "out", "turn", "rotation"),
    ],
  });
  const ref = await ctx.saveClass({ folder: RENDER_FOLDER, name: "FT_RenderCameraTour", parentClass: "Actor", graph });
  return { tourPath: { ref: pathRef, components: pathComponents }, cameraTour: { ref, components } };
}

/** Flat-shaded four-sided pyramid (2 m base, 2.2 m tall) wound for outward front faces. */
function pyramidGeometry(): { positions: number[]; indices: number[]; normals: number[]; texCoords: number[] } {
  const corners: Vec3[] = ([[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1]] as Vec3[]).map(metrePoint);
  const apex: Vec3 = metrePoint([0, 2.2, 0]);
  const round = (value: number) => Math.round(value * 10000) / 10000;
  const positions: number[] = [];
  const indices: number[] = [];
  const normals: number[] = [];
  const texCoords: number[] = [];
  corners.forEach((corner, index) => {
    const triangle = [corner, corners[(index + 1) % corners.length]!, apex];
    const [a, b, c] = triangle as [Vec3, Vec3, Vec3];
    // Same convention as the runtime's computed normals: (a - b) × (c - b).
    const u: Vec3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const v: Vec3 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(n[0], n[1], n[2]);
    for (const point of triangle) {
      indices.push(positions.length / 3);
      positions.push(...point);
      normals.push(round(n[0] / length), round(n[1] / length), round(n[2] / length));
    }
    texCoords.push(0, 0, 1, 0, 0.5, 1);
  });
  return { positions, indices, normals, texCoords };
}

/** Begin Play hands the pyramid buffers to Set Geometry; nothing renders until Play. */
async function saveDynamicMesh(ctx: FeatureTestContext): Promise<PlacedClass> {
  const setGeometry = engineScriptApiFor("DynamicRuntimeMeshComponent")?.functions?.find(
    (fn) => fn.name === "Set Geometry",
  );
  if (!setGeometry) throw new Error("DynamicRuntimeMeshComponent has no Set Geometry function.");
  const geometry = pyramidGeometry();
  const array = { container: "array" as const, category: "Geometry" };
  const positions = varMember("ft-render-var-positions", "Positions", "float", geometry.positions, array);
  const indices = varMember("ft-render-var-indices", "Indices", "int", geometry.indices, array);
  const normals = varMember("ft-render-var-normals", "Normals", "float", geometry.normals, array);
  const texCoords = varMember("ft-render-var-tex-coords", "TexCoords", "float", geometry.texCoords, array);
  const components = [
    comp("prefab-dynamic-mesh", "DynamicRuntimeMeshComponent", {
      materialGuid: ctx.assets.materials.surface ?? null,
    }),
  ];
  const graph = classGraph({
    members: [positions, indices, normals, texCoords],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("mesh", "component.getNamed", 0, 160, {
        componentClassId: "DynamicRuntimeMeshComponent",
        implicitSelf: true,
      }),
      getArrayVar("get-positions", positions, 0, 260),
      getArrayVar("get-indices", indices, 0, 360),
      getArrayVar("get-normals", normals, 0, 460),
      getArrayVar("get-tex-coords", texCoords, 0, 560),
      gNode("set-geometry", "functions.call", 420, 0, {
        functionName: setGeometry.name,
        classId: "DynamicRuntimeMeshComponent",
        implicitSelf: false,
        pins: setGeometry.pins.map((pin) => ({ ...pin })),
        runtime: setGeometry.runtime,
      }),
    ],
    edges: [
      gWire("begin", "execOut", "set-geometry", "exec"),
      gWire("mesh", "out", "set-geometry", "target"),
      gWire("get-positions", "value", "set-geometry", "positions"),
      gWire("get-indices", "value", "set-geometry", "indices"),
      gWire("get-normals", "value", "set-geometry", "normals"),
      gWire("get-tex-coords", "value", "set-geometry", "uvs"),
    ],
  });
  const ref = await ctx.saveClass({ folder: RENDER_FOLDER, name: "FT_RenderDynamicMesh", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * Spawns a pooled runtime decal of a Decal Material Instance at its own location on Begin Play via the Spawn Decal
 * node, beside a Decal component of its own on a plate of its own (a decal in a Prefab, which its Prefab Preview shows).
 * Both Materials come from the Soft Array variable Decal Materials (an asset picked on a pin would load with the Class),
 * so neither loads with the Class: Load Assets (Async) loads them first, and then the decal spawns and the component's
 * Set Variable switch to the Multiply stain applies at once, without an on-demand load warning; Get Variable reads the
 * new value back.
 */
async function saveDecalSpawner(ctx: FeatureTestContext): Promise<PlacedClass> {
  const decalMaterial = requireRef(ctx.assets.materials.decalLitInstance, "the decal Material Instance");
  const stain = requireRef(ctx.assets.materials.decalMultiply, "the Multiply decal Material");
  const decalMaterialVariable = (id: string, access: "get" | "set", x: number, y: number, extra: Record<string, unknown> = {}) =>
    gNode(id, access === "get" ? "variables.get" : "variables.set", x, y, {
      variableName: "Material", variableId: "engine:DecalComponent:var:materialGuid", scope: "member",
      typeId: "asset", typeClassId: "Material", classId: "DecalComponent", propertyKey: "materialGuid", ...extra,
    });
  const components = [
    // A plate of its own for its decal to land on, so the Prefab Preview (which has no floor) shows it.
    { ...meshComp("prefab-decal-plate", "box"), transform: tfm([1.6, -0.02, 0], { scale: [1.4, 0.04, 1.4] }) },
    comp("prefab-decal", "DecalComponent", {
      ...parseDecalProperties({ materialGuid: requireRef(ctx.assets.materials.decalGlow, "the Additive decal Material"), size: metrePoint([1.2, 1, 1.2]), tint: [1, 0.6, 0.3] }),
    }, tfm([1.6, 0, 0])),
  ];
  const materials = varMember("ft-render-var-decal-materials", "Decal Materials", "asset", [decalMaterial, stain], {
    typeClassId: "Material",
    container: "array",
    loading: "soft",
  });
  const graph = classGraph({
    members: [materials],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      getVar("get-materials", materials, 0, -160),
      gNode("spawned-material", "array.get", 160, -160, { "default:index": 0 }),
      gNode("stain-material", "array.get", 400, -160, { "default:index": 1 }),
      gNode("load-materials", "assets.asyncLoadMany", 220, 0),
      gNode("self-loc", "transform.getLocation", 0, 140),
      gNode("spawn", "decals.spawn", 440, 0, {
        "default:size": { x: m(1.5), y: m(1), z: m(1.5) },
        "default:tint": { x: 1, y: 0.9, z: 0.8, w: 1 },
        "default:opacity": 0.9,
        "default:lifetime": 0,
        "default:fadeOutDuration": 0,
      }),
      gNode("decal", "component.getNamed", 440, 300, { componentClassId: "DecalComponent", implicitSelf: true }),
      decalMaterialVariable("set-decal-material", "set", 680, 0),
      decalMaterialVariable("get-decal-material", "get", 680, 300),
      gNode("check-decal-material", "debug.assertEqual", 920, 0, {
        "default:message": "Get Variable did not read back the Decal Material Set Variable wrote",
      }),
      printString("heard", 1220, 0, "FT_RenderDecalSpawner spawned its decal and switched its own Decal Material"),
    ],
    edges: [
      gWire("get-materials", "value", "load-materials", "assets"),
      gWire("get-materials", "value", "spawned-material", "array"),
      gWire("get-materials", "value", "stain-material", "array"),
      gWire("spawned-material", "out", "spawn", "material"),
      gWire("stain-material", "out", "set-decal-material", "value"),
      gWire("stain-material", "out", "check-decal-material", "expected"),
      gWire("begin", "execOut", "load-materials", "execIn"),
      gWire("load-materials", "completed", "spawn", "execIn"),
      gWire("self-loc", "out", "spawn", "location"),
      gWire("spawn", "execOut", "set-decal-material", "execIn"),
      gWire("set-decal-material", "execOut", "check-decal-material", "execIn"),
      gWire("decal", "out", "set-decal-material", "target"),
      gWire("decal", "out", "get-decal-material", "target"),
      gWire("get-decal-material", "value", "check-decal-material", "actual"),
      gWire("check-decal-material", "execOut", "heard", "execIn"),
    ],
  });
  const ref = await ctx.saveClass({ folder: RENDER_FOLDER, name: "FT_RenderDecalSpawner", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * A crate that reads its Mesh component's read-only Inside Frustum every tick into its In View variable, so Play
 * measures that one component against the view (and no other: a Mesh no script reads is never measured).
 */
async function saveFrustumWatcher(ctx: FeatureTestContext): Promise<PlacedClass> {
  const inView = varMember("ft-render-var-in-view", "In View", "bool", false, { category: "Inside Frustum" });
  const components = [{ ...meshComp("prefab-frustum-crate", "box"), transform: tf([0, 0, 0], { scale: [0.4, 0.4, 0.4] }) }];
  const graph = classGraph({
    members: [inView],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      gNode("mesh", "component.getNamed", 0, 160, { componentClassId: "MeshComponent", implicitSelf: true }),
      gNode("inside-frustum", "variables.get", 240, 160, {
        variableName: "Inside Frustum", variableId: "engine:MeshComponent:var:insideFrustum", scope: "member",
        typeId: "bool", classId: "MeshComponent", propertyKey: "insideFrustum", getOnly: true,
      }),
      setVar("set-in-view", inView, 480, 0),
    ],
    edges: [
      gWire("tick", "execOut", "set-in-view", "execIn"),
      gWire("mesh", "out", "inside-frustum", "target"),
      gWire("inside-frustum", "value", "set-in-view", "value"),
    ],
  });
  const ref = await ctx.saveClass({ folder: RENDER_FOLDER, name: "FT_RenderFrustumWatcher", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * Every capture renders only this subject group. A full-scene capture warms
 * every main-scene shader for each pass, which misses the first-frame deadline
 * on software GL.
 */
const CAPTURE_SUBJECT_IDS = [
  "ft-render-subject-sphere",
  "ft-render-subject-box",
  "ft-render-subject-cylinder",
  "ft-render-subject-backdrop",
] as const;

/** RenderTargetCapture subclass: manual capture once the scene has settled after Begin Play. */
async function saveManualCapture(ctx: FeatureTestContext, renderTargetGuid: string): Promise<PlacedClass> {
  const components = [
    comp("prefab-capture", "RenderTargetCaptureComponent", {
      ...createDefaultRenderTargetCaptureProperties(),
      renderTargetGuid,
      captureEveryFrame: false,
      captureOnlyActors: true,
      actorIds: [...CAPTURE_SUBJECT_IDS],
      fieldOfView: 50,
      nearClip: m(0.5),
      farClip: m(30),
    }),
  ];
  const graph = classGraph({
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("settle", "timers.delay", 240, 0, { "default:duration": 0.5 }),
      gNode("self", "actor.getSelf", 240, 180),
      gNode("as-capture", "casting.cast", 480, 0, {
        "default:class": "RenderTargetCapture",
      }),
      gNode("capture", "render-target.capture", 760, 0),
    ],
    edges: [
      ...gChain("begin", "settle", "as-capture"),
      gExec("as-capture", "capture", "success"),
      gWire("self", "out", "as-capture", "object"),
      gWire("as-capture", "result", "capture", "capture"),
    ],
  });
  const ref = await ctx.saveClass({
    folder: RENDER_FOLDER,
    name: "FT_RenderCaptureManual",
    parentClass: "RenderTargetCapture",
    graph,
  });
  return { ref, components };
}

/**
 * Console commands perf agents use to flip shading, the Anti-Aliasing Method, occlusion culling and Pixel Art mid-run:
 * each a session override of a project setting, as a game's settings menu would make it.
 */
async function saveScalabilityCommands(ctx: FeatureTestContext): Promise<void> {
  const commands = [
    { name: "FT_RenderCelCommand", command: "ft_cel", node: "scalability.setRenderMode", data: { "default:mode": "cel" }, report: "Requested CEL shading" },
    { name: "FT_RenderPbrCommand", command: "ft_pbr", node: "scalability.setRenderMode", data: { "default:mode": "pbr" }, report: "Requested PBR shading" },
    // The project's method is MSAA, at the device's Anti-Aliasing Quality; FXAA draws one sample and the FXAA pass.
    {
      name: "FT_RenderFxaaCommand", command: "ft_fxaa", node: "scalability.setAntiAliasingMethod",
      data: { "default:method": "fxaa" }, report: "Requested FXAA anti-aliasing",
    },
    {
      name: "FT_RenderMsaaCommand", command: "ft_msaa", node: "scalability.setAntiAliasingMethod",
      data: { "default:method": "msaa" }, report: "Requested MSAA anti-aliasing",
    },
    // The project turns Occlusion Culling on; this keeps it on for the session even where a script turned it off.
    {
      name: "FT_RenderOcclusionCommand", command: "ft_occlusion", node: "scalability.setOcclusionCulling",
      data: { "default:enabled": true }, report: "Turned occlusion culling on",
    },
    // The project draws without Pixel Art; these draw the world as few, large, hard pixels and back, in either shading.
    {
      name: "FT_RenderPixelArtCommand", command: "ft_pixelart", node: "scalability.setPixelArtEnabled",
      data: { "default:enabled": true }, report: "Requested Pixel Art",
    },
    {
      name: "FT_RenderPixelArtOffCommand", command: "ft_pixelart_off", node: "scalability.setPixelArtEnabled",
      data: { "default:enabled": false }, report: "Requested the world without Pixel Art",
    },
    // Its Pixel Style: pixels that stay with what they show while the camera moves, and the grid fixed to the screen again.
    {
      name: "FT_RenderPixelArtWorldCommand", command: "ft_pixelart_world", node: "scalability.setPixelArtStyle",
      data: { "default:style": "world" }, report: "Requested Pixel Art fixed to the world",
    },
    {
      name: "FT_RenderPixelArtScreenCommand", command: "ft_pixelart_screen", node: "scalability.setPixelArtStyle",
      data: { "default:style": "screen" }, report: "Requested Pixel Art fixed to the screen",
    },
    // Pixel Art's own outlines, a game pixel wide in the node's dark default, around every object of the world.
    {
      name: "FT_RenderPixelArtOutlinesCommand", command: "ft_pixelart_outlines", node: "scalability.setPixelArtOutlines",
      data: { "default:enabled": true, "default:width": 1 }, report: "Requested Pixel Art outlines",
    },
    {
      name: "FT_RenderPixelArtOutlinesOffCommand", command: "ft_pixelart_outlines_off", node: "scalability.setPixelArtOutlines",
      data: { "default:enabled": false, "default:width": 1 }, report: "Requested Pixel Art without outlines",
    },
    // The project's Water Style is Bright Day: `FT_World` shows the others best.
    ...WATER_STYLE_IDS.map((style) => ({
      name: `FT_RenderWater${style[0]!.toUpperCase()}${style.slice(1)}Command`, command: `ft_water_${style.toLowerCase()}`, node: "scalability.setWaterStyle",
      data: { "default:style": style }, report: `Requested the ${WATER_STYLES[style].label} water style`,
    })),
  ];
  for (const entry of commands) {
    const graph = classGraph({
      nodes: [
        gNode("run", "flow.event.commandRun", 0, 0, {
          commandName: entry.command,
          description: `${entry.report} for this Play session`,
          category: "FeatureTest",
          parameters: [],
        }),
        gNode("apply", entry.node, 300, 0, entry.data),
        gNode("report", "debug.reportCommand", 600, 0, { "default:success": true, "default:output": entry.report }),
      ],
      // A latent node continues from Completed, the others from their one exec output.
      edges: [gExec("run", "apply"), gExec("apply", "report", entry.node === "debug.executeConsoleCommand" ? "completed" : "execOut")],
    });
    await ctx.saveClass({ folder: RENDER_FOLDER, name: entry.name, parentClass: "DebugCommand", graph });
  }
}

// ---------------------------------------------------------------------------
// Actor helpers

type LightProperties = {
  lightKind: "point" | "spot" | "directional";
  color: Vec3;
  intensity: number;
  range?: number;
  innerAngle?: number;
  outerAngle?: number;
  castShadows: boolean;
  shadowPriority?: number;
};

/** One LightComponent per actor; spot lights aim their local +Z at `target`. */
function lightActor(id: string, name: string, position: Vec3, target: Vec3 | null, properties: LightProperties): SerializedActor {
  return actor(id, name, tf(position, target ? { rotation: lookAtRotation(position, target) } : {}), [
    comp(`${id}-light`, "LightComponent", { enabled: true, shadowPriority: 0, ...properties }),
  ]);
}

function primitive(
  id: string,
  name: string,
  kind: "box" | "sphere" | "cylinder" | "plane",
  position: Vec3,
  options: { materialGuid?: string | null; rotationDeg?: Vec3; scale?: Vec3; castShadows?: boolean } = {},
): SerializedActor {
  const mesh = meshComp(`${id}-mesh`, kind, { materialGuid: options.materialGuid ?? null });
  if (options.castShadows === false) mesh.properties.castShadows = false;
  return actor(id, name, tf(position, { rotationDeg: options.rotationDeg, scale: options.scale }), [mesh]);
}

function text3d(id: string, name: string, position: Vec3, text: string, options: { size: number; color: Vec3; fontAssetGuid: string | null; rotationDeg?: Vec3; castShadows?: boolean }): SerializedActor {
  return actor(id, name, tf(position, { rotationDeg: options.rotationDeg }), [
    comp(`${id}-text`, "Text3DComponent", {
      text,
      size: options.size,
      color: options.color,
      alignment: "center",
      fontAssetGuid: options.fontAssetGuid,
      // Unlit 3D Text casts no shadow unless Cast Shadows is set.
      ...(options.castShadows !== undefined ? { castShadows: options.castShadows } : {}),
    }),
  ]);
}

function zoneAdder(ctx: FeatureTestContext, zone: FeatureTestZoneId) {
  return (next: SerializedActor) => ctx.addActor(next, { zone });
}

// ---------------------------------------------------------------------------
// Main scene placement

/** Touring main camera and its path, the default sky and the default sun, first in the shadow budget. */
function placeGlobals(ctx: FeatureTestContext, refs: RenderingRefs): void {
  const scene = ctx.mainScene;
  const previous = scene.actors.findIndex(
    (entry) => entry.id === scene.settings.defaultCameraActorId &&
      entry.components.some((component) => component.classId === "CameraComponent"),
  );
  if (previous >= 0) scene.actors.splice(previous, 1);
  const { actorId } = FEATURE_TEST_MAIN_CAMERA;
  const { pathActorId } = FEATURE_TEST_CAMERA_TOUR;
  ctx.addActor(actor(pathActorId, "Camera Tour Path", tf(), instanceComponents(pathActorId, refs.tourPath.components),
    { classId: refs.tourPath.ref.classId }));
  const start = cameraTourStart();
  ctx.addActor(actor(actorId, "Main Camera", tf(start.position, { rotation: lookAtRotation(start.position, start.ahead) }),
    instanceComponents(actorId, refs.cameraTour.components), { classId: refs.cameraTour.ref.classId }));
  scene.settings.defaultCameraActorId = actorId;

  // Exactly one skybox: the Atmosphere of the default scene, which follows the sun. `FT_Occlusion` shows face Textures.
  const skies = scene.actors.filter((entry) => entry.components.some((component) => component.classId === "SkyboxComponent"));
  if (skies.length === 0) ctx.addActor(actor("ft-render-skybox", "Skybox", tf(), [createSkyboxComponent("ft-render-skybox-component")], { locked: true }));
  for (const extra of skies.slice(1)) scene.actors.splice(scene.actors.indexOf(extra), 1);
  // Image-based lighting from that sky.
  scene.settings.environmentSource = "skybox";

  // Directional sun: shadowed, admitted before every local shadow caster.
  let sun = scene.actors.find((entry) => entry.id === DEFAULT_SCENE_SUN_ACTOR_ID);
  if (!sun) {
    sun = createDefaultSunActor(lookAtRotation(DEFAULT_SCENE_SUN_POSITION, [0, 0, 0]));
    ctx.addActor(sun);
  }
  for (const component of sun.components) {
    if (component.classId !== "LightComponent") continue;
    component.properties = { ...component.properties, castShadows: true, shadowPriority: 100 };
  }

  scene.settings.fogEnabled = true;
  scene.settings.fogMode = "exponentialSquared";
  // Fog density per world unit (0.002 per metre), in the sky's own colour: each area is clear, the farthest ones hazy.
  scene.settings.fogDensity = 0.002 / m(1);
  scene.settings.fogMatchesSky = true;
  const postProcess = requireRef(ctx.assets.materials.postProcess, "the post-process Material");
  scene.settings.postProcessStack = [
    ...scene.settings.postProcessStack.filter((entry) => entry.id !== POST_PROCESS_ENTRY_ID),
    { id: POST_PROCESS_ENTRY_ID, materialGuid: postProcess, enabled: true, scalable: true },
  ];
}

/** Shadowed spot and point (cube) lights, unshadowed colour lights, an area light and the hemispheric fill. */
function placeLights(ctx: FeatureTestContext): void {
  const zone = ctx.zone("lights");
  const add = zoneAdder(ctx, "lights");
  const surface = ctx.assets.materials.surface ?? null;
  const emissive = ctx.assets.materials.emissive ?? null;
  zone.floor();

  // Spot shadows over a small caster group (left).
  add(lightActor("ft-render-spot-shadowed", "Shadowed Spot Light", zone.at(-6, 7, -7), zone.at(-6, 0, -1), {
    lightKind: "spot", color: [1, 0.92, 0.8], intensity: 3, range: m(16), innerAngle: 25, outerAngle: 45,
    castShadows: true, shadowPriority: 50,
  }));
  add(primitive("ft-render-spot-caster-box", "Spot Caster Box", "box", zone.at(-6, 0.75, -1), { materialGuid: surface, rotationDeg: [0, 30, 0] }));
  add(primitive("ft-render-spot-caster-sphere", "Spot Caster Sphere", "sphere", zone.at(-8.5, 0.75, 1.5)));
  add(primitive("ft-render-spot-caster-cylinder", "Spot Caster Cylinder", "cylinder", zone.at(-3.5, 0.75, 1)));

  // Point light cube shadows radiating from a ring of pillars (right).
  const pointCenter = zone.at(6, 2.5, -1);
  add(lightActor("ft-render-point-shadowed", "Shadowed Point Light", pointCenter, null, {
    lightKind: "point", color: [1, 0.8, 0.55], intensity: 2.5, range: m(10), castShadows: true, shadowPriority: 40,
  }));
  add(primitive("ft-render-point-bulb", "Point Light Bulb", "sphere", pointCenter, {
    materialGuid: emissive, scale: [0.2, 0.2, 0.2], castShadows: false,
  }));
  [[-2.5, 0], [2.5, 0], [0, -2.5], [0, 2.5]].forEach(([dx, dz], index) => {
    add(primitive(`ft-render-point-pillar-${index + 1}`, `Point Shadow Pillar ${index + 1}`, "cylinder",
      zone.at(6 + dx!, 1.5, -1 + dz!), { scale: [0.6, 2, 0.6] }));
  });

  // Small props resting on the floor under the sun (front middle): their contact shadows are finer than the sun's map
  // texels, which Screen-Space Shadows fill in from Medium quality up.
  add(primitive("ft-render-contact-plank", "Contact Shadow Plank", "box", zone.at(-1, 0.03, 3), {
    materialGuid: surface, scale: [1.2, 0.04, 0.3], rotationDeg: [0, 20, 0],
  }));
  add(primitive("ft-render-contact-crate", "Contact Shadow Crate", "box", zone.at(0.8, 0.225, 3.4), { materialGuid: surface, scale: [0.3, 0.3, 0.3] }));
  add(primitive("ft-render-contact-pole", "Contact Shadow Pole", "cylinder", zone.at(1.8, 0.6, 2.8), { scale: [0.06, 0.8, 0.06] }));

  // Unshadowed colour lights over a row of spheres (back).
  const colors: Vec3[] = [[1, 0.25, 0.2], [0.3, 1, 0.35], [0.3, 0.45, 1]];
  colors.forEach((color, index) => {
    const x = -6 + index * 6;
    add(lightActor(`ft-render-color-light-${index + 1}`, `Color Point Light ${index + 1}`, zone.at(x, 1.8, 7), null, {
      lightKind: "point", color, intensity: 2, range: m(6), castShadows: false,
    }));
    add(primitive(`ft-render-color-sphere-${index + 1}`, `Color Lit Sphere ${index + 1}`, "sphere", zone.at(x, 0.75, 8.5)));
  });
  add(lightActor("ft-render-spot-unshadowed", "Unshadowed Spot Light", zone.at(0, 6, -6), zone.at(0, 0, -8), {
    lightKind: "spot", color: [0.55, 0.75, 1], intensity: 3, range: m(12), innerAngle: 20, outerAngle: 35, castShadows: false,
  }));

  // Rect area light over open floor; it is unshadowed and emits along local +Z (down).
  add(actor("ft-render-area-light", "Area Rect Light", tf(zone.at(7, 3.2, -8), { rotationDeg: [90, 0, 0] }), [
    comp("ft-render-area-light-rect", "AreaRectLightComponent", {
      ...parseAreaRectLightProperties({ width: m(4), height: m(1.5), color: [0.65, 0.8, 1], intensity: 5 }),
    }),
  ]));
  add(primitive("ft-render-area-lit-box", "Area Lit Box", "box", zone.at(7, 0.75, -8), { materialGuid: surface }));

  add(actor("ft-render-fill-light", "Hemispheric Fill Light", tf(zone.at(-10, 4, -10)), [
    comp("ft-render-fill-light-hemi", "HemisphericFillLightComponent", {
      intensity: 0.35,
      color: [0.75, 0.85, 1],
      groundColor: [0.25, 0.2, 0.15],
      enabled: true,
    }),
  ]));
}

/** 2 × 2 × 2 cage around the 1.5 m box: the top four corners pinch inward, rise and twist 35° about Y. */
function latticeTwistOffsets(): number[] {
  const half = m(0.75);
  const angle = (35 * Math.PI) / 180;
  const round = (value: number) => Math.round(value * 10000) / 10000;
  const offsets: number[] = [];
  // Index order x + rx * (y + ry * z).
  for (let z = 0; z < 2; z += 1) {
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 2; x += 1) {
        if (y === 0) {
          offsets.push(0, 0, 0);
          continue;
        }
        const px = (x * 2 - 1) * half;
        const pz = (z * 2 - 1) * half;
        const tx = (px * Math.cos(angle) + pz * Math.sin(angle)) * 0.6;
        const tz = (-px * Math.sin(angle) + pz * Math.cos(angle)) * 0.6;
        offsets.push(round(tx - px), m(0.25), round(tz - pz));
      }
    }
  }
  return offsets;
}

/** Fog volume, reflection probe booth, outlines (x-ray through a wall), lattice deformer, dynamic mesh, spring arm, 3D text, ortho camera. */
function placeEffects(ctx: FeatureTestContext, refs: RenderingRefs): void {
  const zone = ctx.zone("effects");
  const add = zoneAdder(ctx, "effects");
  const surface = ctx.assets.materials.surface ?? null;
  zone.floor();

  add(actor("ft-render-fog-volume", "Fog Volume", tf(zone.at(-7, 1.5, -6)), [
    comp("ft-render-fog-volume-box", "FogVolumeComponent", {
      ...parseFogVolumeProperties({ shape: "box", size: metrePoint([6, 3, 6]), density: 0.3 / m(1), edgeFalloff: 0.3 }),
    }),
  ]));
  add(primitive("ft-render-fog-glow", "Fog Glow Sphere", "sphere", zone.at(-7, 0.75, -6), {
    materialGuid: ctx.assets.materials.emissive ?? null,
  }));

  // Projected Decals, one Decal Material root per Blend Mode: a lit, normal-mapped Translucent floor decal and a
  // scene-owned override of it, an unlit Additive emissive ramp decal (angular fade), a Multiply stain, a lit Masked
  // decal, an unlit Opaque one, and a dynamic Spawn Decal of a Material Instance.
  const decals = ctx.assets.materials;
  const decalLit = requireRef(decals.decalLit, "the lit decal Material");
  add(actor("ft-render-decal-floor", "Lit Floor Decal", tf(zone.at(2, 0.1, 4.5)), [
    comp("ft-render-decal-floor-comp", "DecalComponent", {
      ...parseDecalProperties({ materialGuid: decalLit, size: metrePoint([2.2, 1.0, 2.2]), sortOrder: 0 }),
    }),
  ]));
  add(actor("ft-render-decal-override", "Decal With Own Tint", tf(zone.at(-0.6, 0.1, 4.5)), [{
    ...comp("ft-render-decal-override-comp", "DecalComponent", {
      ...parseDecalProperties({ materialGuid: decalLit, size: metrePoint([1.6, 1.0, 1.6]), tint: [0.9, 0.9, 1] }),
    }),
    // Scene-owned values of the Material's parameters: a private copy of it, which shares its program.
    materialInstance: { materialGuid: decalLit, parameters: { Tint: { kind: "color", value: [0.4, 0.6, 1, 1] } } },
  }]));
  add(actor("ft-render-decal-multiply", "Multiply Stain Decal", tf(zone.at(4.6, 0.1, 2.4)), [
    comp("ft-render-decal-multiply-comp", "DecalComponent", {
      ...parseDecalProperties({ materialGuid: requireRef(decals.decalMultiply, "the Multiply decal Material"), size: metrePoint([1.8, 1.0, 1.8]), sortOrder: 2 }),
    }),
  ]));
  add(actor("ft-render-decal-masked", "Masked Cells Decal", tf(zone.at(-0.6, 0.1, 6.8)), [
    comp("ft-render-decal-masked-comp", "DecalComponent", {
      ...parseDecalProperties({ materialGuid: requireRef(decals.decalMasked, "the Masked decal Material"), size: metrePoint([1.6, 1.0, 1.6]) }),
    }),
  ]));
  add(actor("ft-render-decal-opaque", "Opaque Stripes Decal", tf(zone.at(4.6, 0.1, 7.4)), [
    comp("ft-render-decal-opaque-comp", "DecalComponent", {
      ...parseDecalProperties({ materialGuid: requireRef(decals.decalOpaque, "the Opaque decal Material"), size: metrePoint([1.6, 1.0, 0.8]) }),
    }),
  ]));
  add(primitive("ft-render-decal-ramp", "Decal Test Ramp", "box", zone.at(5.5, 0.55, 5.2), {
    materialGuid: surface,
    rotationDeg: [0, 0, 28],
    scale: [2.4, 0.2, 2.0],
  }));
  add(actor("ft-render-decal-angled", "Unlit Ramp Decal", tf(zone.at(5.5, 0.6, 5.2)), [
    comp("ft-render-decal-angled-comp", "DecalComponent", {
      ...parseDecalProperties({
        materialGuid: requireRef(decals.decalGlow, "the Additive decal Material"),
        tint: [0.4, 0.9, 1.0],
        opacity: 0.85,
        size: metrePoint([2.2, 1.8, 1.8]),
        fadeAngle: 60,
        sortOrder: 1,
      }),
    }),
  ]));
  add(actor("ft-render-decal-spawner", "Runtime Decal Spawner", tf(zone.at(2, 0.1, 7.2)),
    instanceComponents("ft-render-decal-spawner", refs.decalSpawner.components), {
    classId: refs.decalSpawner.ref.classId,
  }));
  add(actor("ft-render-frustum-watcher", "Frustum Watcher", tf(zone.at(5.5, 0.2, 7.2)),
    instanceComponents("ft-render-frustum-watcher", refs.frustumWatcher.components), {
    classId: refs.frustumWatcher.ref.classId,
  }));

  // A three-walled, roofed booth: the probe captures its static walls, so the chrome ball inside
  // reflects them instead of the open sky.
  const booth = zone.at(-7, 0, 1);
  const boothAt = (x: number, y: number, z: number): Vec3 => [booth[0] + m(x), booth[1] + m(y), booth[2] + m(z)];
  add(primitive("ft-render-probe-back", "Probe Booth Back Wall", "box", boothAt(0, 1.5, 2), { materialGuid: surface, scale: [4, 3, 0.2] }));
  add(primitive("ft-render-probe-left", "Probe Booth Left Wall", "box", boothAt(-2, 1.5, 0), { materialGuid: surface, scale: [0.2, 3, 4] }));
  add(primitive("ft-render-probe-right", "Probe Booth Right Wall", "box", boothAt(2, 1.5, 0), { scale: [0.2, 3, 4] }));
  add(primitive("ft-render-probe-roof", "Probe Booth Roof", "box", boothAt(0, 3.1, 0), { scale: [4.2, 0.2, 4.2] }));
  add(primitive("ft-render-probe-ball", "Probe Chrome Ball", "sphere", boothAt(0, 0.75, 0), { materialGuid: refs.chrome }));
  add(actor("ft-render-probe", "Reflection Probe", tf(boothAt(0, 1.5, 0)), [
    comp("ft-render-probe-box", "ReflectionProbeComponent", {
      ...parseReflectionProbeProperties({ size: metrePoint([4, 3, 4]), resolution: 128 }),
    }),
  ]));
  // On the back wall, facing out of the booth: it draws live only what can move (a mannequin walking up to it) and
  // shows the booth's walls and the ball from the probe it stands in.
  add(actor("ft-render-probe-mirror", "Probe Booth Mirror", tf(boothAt(0, 1.5, 1.85)), [
    comp("ft-render-probe-mirror-surface", "MirrorComponent", { ...parseMirrorProperties({ width: m(2), height: m(1.5), reflects: "movingActors" }) }),
  ]));

  // The wall stands between the main camera and the cylinder, so only the x-ray outline shows through.
  add(actor("ft-render-outline-xray", "Outlined Cylinder", tf(zone.at(0, 0.75, -4)), [
    meshComp("ft-render-outline-xray-mesh", "cylinder"),
    comp("ft-render-outline-xray-outline", "OutlineComponent", {
      ...parseOutlineProperties({ color: [1, 0.55, 0], width: 3, throughMeshes: true }),
    }),
  ]));
  add(primitive("ft-render-outline-wall", "Outline Occluder Wall", "box", zone.at(2, 1.5, -5.5), {
    rotationDeg: [0, 127, 0], scale: [2, 2, 0.1],
  }));
  add(actor("ft-render-outline-plain", "Outlined Sphere", tf(zone.at(-1, 0.75, 1)), [
    meshComp("ft-render-outline-plain-mesh", "sphere"),
    comp("ft-render-outline-plain-outline", "OutlineComponent", {
      ...parseOutlineProperties({ color: [0.2, 0.85, 1], width: 2 }),
    }),
  ]));

  add(actor("ft-render-deformer", "Lattice Deformed Box", tf(zone.at(7, 0.75, -6)), [
    meshComp("ft-render-deformer-mesh", "box", { materialGuid: surface }),
    comp("ft-render-deformer-cage", "DeformerComponent", {
      ...parseDeformerProperties({
        targetMeshComponentId: "ft-render-deformer-mesh",
        enabled: true,
        strength: 1,
        resolution: [2, 2, 2],
        offsets: latticeTwistOffsets(),
        fitToMesh: true,
      }),
    }),
  ]));

  add(actor("ft-render-dynamic-mesh", "Dynamic Mesh Pyramid", tf(zone.at(7, 0, 2)),
    instanceComponents("ft-render-dynamic-mesh", refs.dynamicMesh.components),
    { classId: refs.dynamicMesh.ref.classId }));
  add(actor("ft-render-spring-arm", "Spring Arm Rig", tf(zone.at(-6, 0, 6)),
    instanceComponents("ft-render-spring-arm", refs.springArm.components),
    { classId: refs.springArm.ref.classId }));
  // Static wall the rig's arm crosses once per turn (the arm points along +Z at half a turn): its Camera Probe pulls in.
  add(actor("ft-render-probe-wall", "Camera Probe Wall", tf(zone.at(-8, 1.5, 8.6), { scale: [2.4 / 1.5, 3 / 1.5, 0.2 / 1.5] }), [
    meshComp("ft-render-probe-wall-mesh", "box", { collision: "simple" }),
  ]));

  const facetype = requireRef(ctx.assets.fonts.facetype, "the facetype Font");
  add(text3d("ft-render-text-facetype", "Facetype Font Text", zone.at(3, 3.4, 9), "Text3D Facetype Font", {
    size: m(0.55), color: [0.95, 0.95, 1], fontAssetGuid: facetype,
  }));
  add(text3d("ft-render-text-bundled", "Bundled ASCII Text", zone.at(3, 2.4, 9), "Text3D Bundled ASCII", {
    size: m(0.55), color: [0.6, 1, 0.7], fontAssetGuid: null,
  }));
  add(text3d("ft-render-text-shadow", "Shadow Casting Text", zone.at(3, 1.4, 9), "Text3D Casts Shadows", {
    size: m(0.55), color: [1, 0.85, 0.5], fontAssetGuid: null, castShadows: true,
  }));

  // Top-down orthographic view of the zone: `possess "Effects Ortho Camera"`.
  add(actor("ft-render-ortho-camera", "Effects Ortho Camera", tf(zone.at(0, 30, 0), { rotationDeg: [90, 0, 0] }), [
    comp("ft-render-ortho-camera-cam", "CameraComponent", {
      projectionMode: "orthographic",
      orthographicSize: m(13),
      nearClip: m(0.1),
      farClip: m(80),
    }),
  ]));
}

/**
 * Four captures (one per mode, and Scene Color at Fast and High Quality) aimed at a subject group, each shown on its
 * own monitor, and two Mirrors flanking the group: the built-in surface and a rippling Material override.
 */
function placeRenderTargets(ctx: FeatureTestContext, refs: RenderingRefs): void {
  const zone = ctx.zone("renderTargets");
  const add = zoneAdder(ctx, "renderTargets");
  zone.floor();

  // Reflective sides (local -Z) face the subjects across the zone.
  add(actor("ft-render-mirror", "Mirror", tf(zone.at(-6, 1.5, -5), { rotationDeg: [0, -90, 0] }), [
    comp("ft-render-mirror-surface", "MirrorComponent", { ...parseMirrorProperties({ width: m(4), height: m(3) }) }),
  ]));
  add(actor("ft-render-mirror-ripple", "Ripple Mirror", tf(zone.at(6, 1.5, -5), { rotationDeg: [0, 90, 0] }), [
    comp("ft-render-mirror-ripple-surface", "MirrorComponent", {
      ...parseMirrorProperties({ width: m(4), height: m(3), resolutionScale: 0.5, materialGuid: refs.mirrorRipple }),
    }),
  ]));

  add(primitive(CAPTURE_SUBJECT_IDS[0], "Capture Subject Sphere", "sphere", zone.at(-2.5, 0.75, -5), {
    materialGuid: ctx.assets.materials.emissive ?? null,
  }));
  add(primitive(CAPTURE_SUBJECT_IDS[1], "Capture Subject Box", "box", zone.at(0, 0.75, -5), {
    materialGuid: ctx.assets.materials.surface ?? null, rotationDeg: [0, 30, 0],
  }));
  add(primitive(CAPTURE_SUBJECT_IDS[2], "Capture Subject Cylinder", "cylinder", zone.at(2.5, 0.75, -5)));
  add(primitive(CAPTURE_SUBJECT_IDS[3], "Capture Backdrop", "box", zone.at(0, 1.5, -9), { scale: [4, 2, 0.2] }));

  const aim = zone.at(0, 0.75, -5);
  for (const { key, mode, quality, everyFrame, x, y } of CAPTURES) {
    const slug = key.replace(/[A-Z]/g, (letter, index: number) => `${index ? "-" : ""}${letter.toLowerCase()}`);
    const qualityLabel = RENDER_TARGET_CAPTURE_QUALITY_LABELS[quality];
    const label = quality === "fast" ? RENDER_TARGET_MODE_LABELS[mode] : `${RENDER_TARGET_MODE_LABELS[mode]} ${qualityLabel}`;
    const id = `ft-render-capture-${slug}`;
    const position = zone.at(x, y, 0);
    const transform = tf(position, { rotation: lookAtRotation(position, aim) });
    if (everyFrame) {
      add(actor(id, `${label} Capture`, transform, [
        comp(`${id}-capture`, "RenderTargetCaptureComponent", {
          ...createDefaultRenderTargetCaptureProperties(),
          renderTargetGuid: refs.targets[key].renderTarget,
          captureEveryFrame: true,
          captureOnlyActors: true,
          actorIds: [...CAPTURE_SUBJECT_IDS],
          fieldOfView: 50,
          nearClip: m(0.5),
          farClip: m(mode === "DepthPass" ? 20 : 30),
          // Fast and High Quality side by side; FT_World's lake capture is Full Quality.
          quality,
        }),
      ], { classId: "RenderTargetCapture" }));
    } else {
      add(actor(id, `${label} Manual Capture`, transform,
        instanceComponents(id, refs.manualCapture.components),
        { classId: refs.manualCapture.ref.classId }));
    }
    // Monitors sit behind the captures, outside every capture frustum.
    const monitor = `ft-render-monitor-${slug}`;
    add(primitive(monitor, `${label} Monitor`, "plane", zone.at(x, 3, 7), {
      materialGuid: refs.targets[key].monitorMaterial, scale: [3, 3, 1], castShadows: false,
    }));
    const modeLabel = RENDER_TARGET_MODE_LABELS[mode];
    const caption = !everyFrame ? `${modeLabel} (Manual)` : mode === "SceneColor" ? `${modeLabel} (${qualityLabel})` : modeLabel;
    add(text3d(`${monitor}-caption`, `${label} Caption`, zone.at(x, 0.3, 6.2), caption, {
      size: m(0.4), color: [0.9, 0.9, 0.9], fontAssetGuid: null,
    }));
  }
}

/**
 * The Feature Test Check's fixed Profile views (`FEATURE_TEST_PROFILE_VIEWS`): static cameras, outside every zone, that
 * its Profile possesses by name so a step and its baselines draw the same frame; `possess "Main Camera"` returns to
 * the tour.
 */
function placeProfileViews(ctx: FeatureTestContext): void {
  for (const view of Object.values(FEATURE_TEST_PROFILE_VIEWS)) {
    ctx.addActor(actor(view.actorId, view.name, tf(view.position, { rotation: lookAtRotation(view.position, view.target) }), [
      comp(`${view.actorId}-cam`, "CameraComponent", { fieldOfView: view.fieldOfView, nearClip: m(0.1), farClip: m(1000) }),
    ]));
  }
}

/** Dense menorah instances at growing distances from a possessable lane camera. */
function placeLodLane(ctx: FeatureTestContext): void {
  const zone = ctx.zone("lod");
  const add = zoneAdder(ctx, "lod");
  const menorah = requireRef(ctx.assets.models["hanukkah-menorah-candles"], "the menorah Model");
  zone.floor();
  const cameraPosition = zone.at(LOD_CAMERA_X, 1.8, 0);
  add(actor("ft-render-lod-camera", "LOD Lane Camera",
    tf(cameraPosition, { rotation: lookAtRotation(cameraPosition, zone.at(0, 1.2, 0)) }), [
      comp("ft-render-lod-camera-cam", "CameraComponent", { fieldOfView: 60, nearClip: m(0.1), farClip: m(200) }),
    ]));
  LOD_DISTANCES.forEach((distance, index) => {
    const id = `ft-render-lod-menorah-${index + 1}`;
    add(actor(id, `LOD Menorah ${index + 1}`,
      tf(zone.at(LOD_CAMERA_X + distance, 0, 0), {
        rotationDeg: [0, 90, 0],
        scale: [LOD_MODEL_SCALE, LOD_MODEL_SCALE, LOD_MODEL_SCALE],
      }),
      [meshComp(`${id}-mesh`, "box", { assetGuid: menorah })]));
  });
}

// ---------------------------------------------------------------------------
// FT_Lights scene and project settings

/**
 * Plain lit scene with 48 unshadowed point lights, more than any quality level's local light budget admits: the light
 * block's ranking chooses which lights draw, and the scene is the many-lights workload. Its post-process entry reads the
 * scene's depth and normals.
 */
async function addLightsScene(ctx: FeatureTestContext): Promise<void> {
  const scene: SerializedScene = createDefaultScene("3d");
  scene.name = "FT_Lights";
  // Basic 3D's empty placeholder actor has no role here.
  scene.actors = scene.actors.filter((entry) => entry.components.length > 0);
  const camera = scene.actors.find((entry) => entry.id === scene.settings.defaultCameraActorId);
  if (camera) {
    camera.transform = tf(LIGHT_GRID_CAMERA.position, {
      rotation: lookAtRotation(LIGHT_GRID_CAMERA.position, LIGHT_GRID_CAMERA.target),
    });
  }
  // A faint sun lets the local lights read, under a sky as dark.
  for (const component of scene.actors.find((entry) => entry.id === DEFAULT_SCENE_SUN_ACTOR_ID)?.components ?? []) {
    if (component.classId === "LightComponent") component.properties = { ...component.properties, intensity: 0.3 };
  }
  // Post-Processing overrides: a brighter exposure and a stronger vignette than the project's. Both are uniforms of
  // passes the project already runs, so they add no cost.
  scene.settings.effectsOverrides = { exposure: 1.25, vignette: { weight: 1.2 } };
  // The one Scene whose stack reads Scene Depth and Scene Normal: the geometry pass that fills them redraws this Scene's
  // few meshes, and no other Scene pays for it.
  scene.settings.postProcessStack = [
    ...scene.settings.postProcessStack,
    { id: LIGHT_GRID_POST_PROCESS_ENTRY_ID, materialGuid: requireRef(ctx.assets.materials.postDepthEdges, "the depth and normal post-process Material"), enabled: true, scalable: true },
  ];
  const centerZ = ((LIGHT_GRID_ROWS - 1) * LIGHT_GRID_SPACING) / 2;
  const width = LIGHT_GRID_COLUMNS * LIGHT_GRID_SPACING + 8;
  const depth = LIGHT_GRID_ROWS * LIGHT_GRID_SPACING + 8;
  ctx.addActor(actor("ft-render-grid-floor", "Grid Floor",
    tfm([0, -0.15, centerZ], { scale: [width / 1.5, 0.3 / 1.5, depth / 1.5] }),
    [meshComp("ft-render-grid-floor-mesh", "box", { collision: "simple" })]), { scene });
  const colors: Vec3[] = [[1, 0.22, 0.16], [0.18, 1, 0.28], [0.22, 0.42, 1], [1, 0.72, 0.18]];
  for (let index = 0; index < LIGHT_GRID_COLUMNS * LIGHT_GRID_ROWS; index += 1) {
    const column = index % LIGHT_GRID_COLUMNS;
    const row = Math.floor(index / LIGHT_GRID_COLUMNS);
    const number = String(index + 1).padStart(2, "0");
    ctx.addActor(lightActor(`ft-render-grid-light-${number}`, `Grid Light ${number}`,
      metrePoint([(column - (LIGHT_GRID_COLUMNS - 1) / 2) * LIGHT_GRID_SPACING, 1.2, row * LIGHT_GRID_SPACING]),
      null,
      { lightKind: "point", color: colors[index % colors.length]!, intensity: 8, range: m(4.5), castShadows: false },
    ), { scene });
  }
  const kinds = ["box", "sphere", "cylinder"] as const;
  [-6, 0, 6].forEach((x, column) => {
    [3, 9].forEach((z, row) => {
      const kind = kinds[(column + row) % kinds.length]!;
      const id = `ft-render-grid-${kind}-${column + 1}-${row + 1}`;
      ctx.addActor(primitive(id, `Grid ${kind[0]!.toUpperCase()}${kind.slice(1)} ${column + 1}-${row + 1}`, kind,
        metrePoint([x, 0.75, z - 1.5])), { scene });
    });
  });
  // At the near edge of the floor, past most of the grid's light: a ball and a long tube whose Materials have Emit Light on.
  ctx.addActor(primitive("ft-render-glow-ball", "Glowing Ball", "sphere", metrePoint([-4, 0.6, -4.5]), { materialGuid: ctx.assets.materials.lamp ?? null, scale: [0.6, 0.6, 0.6] }), { scene });
  ctx.addActor(primitive("ft-render-glow-tube", "Glowing Tube", "cylinder", metrePoint([4, 0.5, -4.5]), {
    materialGuid: ctx.assets.materials.lampInstance ?? null, scale: [0.12, 3, 0.12], rotationDeg: [0, 0, 90],
  }), { scene });
  await ctx.addSceneDocument({
    kind: "scene",
    folder: SCENES_FOLDER,
    name: "FT_Lights",
    content: scene,
    order: SCENE_SAVE_ORDER.scene,
  });
}

/**
 * Moderate-cost PBR showcase: every effect on at modest resolution scales, FSR below native. The project-owned
 * rendering choices are authored as the defaults (MSAA, Occlusion Culling on, the default shadow look), so each device's
 * Scalability alone sets their cost and a change to them is a baseline decision. Real-Time Reflections
 * apply in CEL too (`ft_cel`), so the metal and mirror surfaces keep reflecting there; CEL opts in to Reflection
 * Textures, so an imported model's metalness, roughness and specular maps would apply too.
 */
function applyRenderSettings(settings: ProjectSettings, lut: string | null): ProjectSettings {
  const render = settings.render;
  const effects = normalizeRenderEffectsSettings(render.effects);
  return {
    ...settings,
    render: {
      ...render,
      mode: "pbr",
      antiAliasing: { method: "msaa" },
      occlusionCulling: true,
      shadows: normalizeShadowProjectSettings({ filter: "pcf", softness: 0.05, autoBias: true, depthBias: 0.0001, normalBias: m(0.005), fadeFraction: 0.1 }),
      cel: normalizeCelShadingSettings(render.cel),
      // Off, at its defaults: `ft_pixelart` draws with it for a session.
      pixelArt: normalizePixelArtSettings(render.pixelArt),
      effects: {
        ...effects,
        colorPipeline: { mode: "sceneLinear" },
        toneMapping: "neutral",
        exposure: 1,
        contrast: 1.12,
        whiteBalance: { ...effects.whiteBalance, enabled: true, temperature: 6800, tint: 0 },
        vignette: { ...effects.vignette, enabled: true, weight: 0.3 },
        bloom: { ...NEW_3D_PROJECT_EFFECTS.bloom },
        upscaling: { ...effects.upscaling, enabled: true, renderScale: 0.8, sharpness: 0.2 },
        colorGrading: { enabled: lut !== null, lutTextureGuid: lut },
        ambientOcclusion: { ...NEW_3D_PROJECT_EFFECTS.ambientOcclusion, resolutionScale: 0.5, samples: 12 },
        reflections: {
          ...effects.reflections, enabled: true, resolutionScale: 0.5, maxSteps: 24, maxDistance: m(40), strength: 0.5,
        },
        volumetricLighting: {
          ...effects.volumetricLighting, enabled: true, resolutionScale: 0.5, steps: 16, maxLights: 2,
          density: 0.003 / m(1), maxDistance: m(60),
        },
      },
    },
  };
}
