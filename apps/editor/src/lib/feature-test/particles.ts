import { STANDARD_GRAVITY } from "@haptic/core";
import {
  createDefaultParticleSystemPayload,
  normalizeParticleEmitterPayload,
  type ParticleEmitterPayload,
  type ParticleSpace,
  type ParticleSystemPayload,
} from "@haptic/assets";
import { engineScriptApiFor } from "@haptic/object-model";
import {
  PARTICLE_REROUTE_NODE_TYPE,
  createDefaultParticleGraphDocument,
  newParticleNodeProperties,
  withParticleSpawnPreset,
  type ParticleGraphDocument,
} from "@haptic/particle-graph";
import { newAssetFileName, type CreatableAssetType } from "../content-browser-helpers";
import { instanceOverrideKeys } from "../component-overrides";
import {
  actor,
  comp,
  instanceComponents,
  meshComp,
  requireRef,
  tf,
  type FeatureTestClassRef,
  type FeatureTestContext,
  type Vec3,
} from "./context";
import { classGraph, gExec, gNode, gWire, printString } from "./graph";
import { m, metrePoint, stressPoint } from "./layout";
import { FEATURE_TEST_SPRITE_SHEET } from "./imports";
import { FEATURE_TEST_MATERIAL_NAMES, featureTestMaterialAssetGuid } from "./materials";
import { featureTestGlobalParameterCollection } from "./scripting";
import { FEATURE_TEST_TWO_D_CHARACTERS_LAYER } from "./two-d";

/** Folder under `assets/FeatureTest/` for every Particle Emitter, Particle Graph and Particle System. */
const FEATURE_TEST_PARTICLES_FOLDER = "Particles";

/** Asset names, so sibling FeatureTest modules can look the assets up by path. */
const FEATURE_TEST_PARTICLE_NAMES = {
  fountainEmitter: "FT_FxFountainEmitter",
  sparksEmitter: "FT_FxSparksEmitter",
  smokeEmitter: "FT_FxSmokeEmitter",
  stressEmitter: "FT_FxStressEmitter",
  flashEmitter: "FT_FxFlashEmitter",
  glowGraph: "FT_FxGlowGraph",
  /** A flipbook: Sprite Sheet and Animate Sprite Sheet over the generated 4 × 4 sheet. */
  sheetGraph: "FT_FxSheetGraph",
  /** Mesh Shape, Noise, Normalized Lerp, Local Variable, Update Angle (Degrees) and Spawn Emitter. */
  surfaceGraph: "FT_FxSurfaceSparksGraph",
  /** Mixes the Basic fountain emitter and the CPU Particle Graph in one System. */
  showcase: "FT_FxShowcase",
  sparks: "FT_FxSparks",
  smoke: "FT_FxSmoke",
  sheet: "FT_FxSheet",
  surface: "FT_FxSurfaceSparks",
  /** Heavy GPU workload, placed only in `FT_Stress`. */
  stress: "FT_FxStress",
  /** A Once burst that `FT_FxFlashRelay` replays from Event On Particles Finished. */
  flash: "FT_FxFlash",
  flashRelay: "FT_FxFlashRelay",
  /** Spawns the flash with Spawn Particles at Location and Spawn Particles Attached. */
  spawner: "FT_FxSpawner",
  /** Sets Glow Rate and Spark Tint while playing, reads Glow Rate back, then resets it. */
  glowPulse: "FT_FxGlowPulse",
} as const;

const NAMES = FEATURE_TEST_PARTICLE_NAMES;
const FOLDER = FEATURE_TEST_PARTICLES_FOLDER;

/**
 * Stress knobs: each `FT_Stress` actor holds about min(capacity, rate × lifetime)
 * = 4000 live GPU particles (the CPU fallback caps at 512 per emitter).
 */
const STRESS_CAPACITY = 4096;
const STRESS_RATE = 2000;
const STRESS_LIFETIME = 2;
/** Region-local (x, z) of each stress actor; one System per actor. */
const STRESS_GRID: ReadonlyArray<readonly [number, number]> = [
  [-6, -8],
  [6, -8],
  [-6, 8],
  [6, 8],
];

/** Guid of a particle asset this module created. */
function featureTestParticleAssetGuid(
  ctx: FeatureTestContext,
  type: Extract<CreatableAssetType, "ParticleEmitter" | "ParticleGraph" | "ParticleSystem">,
  name: string,
): string {
  const asset = ctx.registry.getByPath(ctx.storagePath(FOLDER, newAssetFileName(type, name)));
  return requireRef(asset?.header.guid, `${type} ${name}`);
}

/**
 * Particle Emitters (Basic module stacks on GPU, one per blend style), a CPU
 * Particle Graph and Particle Systems: one mixing both emitter kinds, two
 * single-emitter Systems and the dedicated stress System. Every emitter uses a
 * particle-domain Material (the smoke uses a particle-domain Material Instance).
 */
export async function buildFeatureTestParticles(ctx: FeatureTestContext): Promise<void> {
  const soft = requireRef(ctx.assets.materials.particle, "the particle Material");
  const glow = requireRef(ctx.assets.materials.particleAdditive, "the additive particle Material");
  const sheetMaterial = requireRef(ctx.assets.materials.particleSheet, "the sprite sheet particle Material");
  const smokeMaterial = featureTestMaterialAssetGuid(ctx, "MaterialInstance", FEATURE_TEST_MATERIAL_NAMES.particleSmoke);

  const fountain = await saveEmitter(ctx, NAMES.fountainEmitter, fountainEmitter(soft));
  const sparks = await saveEmitter(ctx, NAMES.sparksEmitter, sparksEmitter(glow));
  const smoke = await saveEmitter(ctx, NAMES.smokeEmitter, smokeEmitter(smokeMaterial));
  const stress = await saveEmitter(ctx, NAMES.stressEmitter, stressEmitter(glow));
  const graph = (
    await ctx.createAsset("ParticleGraph", FOLDER, NAMES.glowGraph, {
      payload: payload(glowGraph(NAMES.glowGraph, glow, featureTestGlobalParameterCollection(ctx))),
    })
  ).guid;

  const sheetGraph = (
    await ctx.createAsset("ParticleGraph", FOLDER, NAMES.sheetGraph, {
      payload: payload(sheetFlipbookGraph(NAMES.sheetGraph, sheetMaterial)),
    })
  ).guid;
  await saveSystem(ctx, NAMES.sheet, [sheetGraph], "world");
  const flashEmitterGuid = await saveEmitter(ctx, NAMES.flashEmitter, flashEmitter(glow));
  const surfaceGraph = (
    await ctx.createAsset("ParticleGraph", FOLDER, NAMES.surfaceGraph, {
      payload: payload(surfaceSparksGraph(NAMES.surfaceGraph, glow, flashEmitterGuid)),
    })
  ).guid;
  await saveSystem(ctx, NAMES.surface, [surfaceGraph], "world");

  const showcase = await saveSystem(ctx, NAMES.showcase, [fountain, graph], "world");
  const sparkBursts = await saveSystem(ctx, NAMES.sparks, [sparks], "world");
  await saveSystem(ctx, NAMES.smoke, [smoke], "local");
  await saveSystem(ctx, NAMES.stress, [stress], "world");
  const flash = await saveSystem(ctx, NAMES.flash, [flashEmitterGuid], "world");
  flashRelays.set(ctx, await saveFlashRelay(ctx, flash));
  spawners.set(ctx, await saveSpawner(ctx, flash));
  glowPulses.set(ctx, await saveGlowPulse(ctx, showcase, sparkBursts));
}

const spawners = new WeakMap<FeatureTestContext, FeatureTestClassRef>();

/** What `FT_FxGlowPulse` sets Glow Rate to on Begin Play, and reads back. */
const GLOW_RATE = 240;

/** Lines the particle Classes print once their checks pass; the main scene's check requires each. */
const FEATURE_TEST_PARTICLE_LINES = {
  spawner: "FT_FxSpawner spawned FT_FxFlash at its location and attached",
  glowPulse: `FT_FxGlowPulse read Glow Rate ${GLOW_RATE} back`,
} as const;

/**
 * Fire-and-forget effects: Begin Play spawns the flash above the actor with Spawn Particles
 * At Location and on the actor with Spawn Particles Attached, asserts both handles are valid,
 * and Auto Destroy removes them once they finish.
 */
async function saveSpawner(ctx: FeatureTestContext, flash: string): Promise<FeatureTestClassRef> {
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("wait", "timers.delay", 240, 0, { "default:duration": 0.5 }),
      gNode("self", "actor.getSelf", 240, 200),
      gNode("where", "transform.getLocation", 480, 200),
      gNode("at", "particles.spawnAtLocation", 480, 0, { "default:system": flash }),
      gNode("check-at", "debug.assertIsValid", 740, 0, { "default:message": "Spawn Particles at Location returned no effect" }),
      gNode("attached", "particles.spawnAttached", 1000, 0, { "default:system": flash, "default:locationOffset": { x: 0, y: m(1), z: 0 } }),
      gNode("check-attached", "debug.assertIsValid", 1260, 0, { "default:message": "Spawn Particles Attached returned no effect" }),
      printString("heard", 1520, 0, FEATURE_TEST_PARTICLE_LINES.spawner),
    ],
    edges: [
      gExec("begin", "wait"),
      gExec("wait", "at"),
      gExec("at", "check-at"),
      gExec("check-at", "attached"),
      gExec("attached", "check-attached"),
      gExec("check-attached", "heard"),
      gWire("self", "out", "where", "target"),
      gWire("where", "out", "at", "location"),
      gWire("at", "effect", "check-at", "object"),
      gWire("self", "out", "attached", "attachTo"),
      gWire("attached", "effect", "check-attached", "object"),
    ],
  });
  return ctx.saveClass({ folder: FOLDER, name: NAMES.spawner, parentClass: "Actor", graph });
}

/** A Get node for one of the Class's own Particle components. */
function particleComponentRef(id: string, x: number, y: number, component: { id: string; name: string }) {
  return gNode(id, "variables.get", x, y, {
    variableName: component.name,
    typeId: "object",
    typeClassId: "ParticleComponent",
    implicitSelf: true,
    componentId: component.id,
  });
}

/** A call of a Particle component function on a wired component; `data` sets pin defaults. */
function particleCall(id: string, x: number, y: number, name: string, data: Record<string, unknown> = {}) {
  const fn = engineScriptApiFor("ParticleComponent")?.functions?.find((entry) => entry.name === name);
  if (!fn) throw new Error(`ParticleComponent has no "${name}" function.`);
  return gNode(id, "functions.call", x, y, {
    functionName: fn.name,
    classId: "ParticleComponent",
    implicitSelf: false,
    pins: fn.pins.map((pin) => ({ ...pin })),
    runtime: fn.runtime,
    ...data,
  });
}

/** The Flash Relay Class, saved by `buildFeatureTestParticles` and placed by `placeFeatureTestParticles`. */
const flashRelays = new WeakMap<FeatureTestContext, { ref: FeatureTestClassRef; components: ReturnType<typeof comp>[] }>();

/**
 * A Once flash that replays itself. Begin Play plays it again while the first run still emits,
 * so its Retrigger applies (Overlap keeps the first run as a ghost, Restart cuts it). Event On
 * Particles Finished asserts that the component's Is Playing already reads false, waits, and
 * calls its Restart. Each call targets the Flash component.
 */
async function saveFlashRelay(ctx: FeatureTestContext, flash: string) {
  const components = [comp("prefab-flash", "ParticleComponent", { particleSystemGuid: flash, playOnStart: true }, undefined, { name: "Flash" })];
  const graph = classGraph({
    components,
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("finished", "flow.event.particlesFinished", 0, 0, {
        componentId: "prefab-flash",
        eventQualifier: "Flash",
        title: "Event On Particles Finished (Flash)",
      }),
      particleComponentRef("flash", -260, 300, { id: "prefab-flash", name: "Flash" }),
      particleCall("playing", 0, 200, "Is Playing", { pure: true }),
      gNode("stopped", "boolean.not", 240, 200),
      gNode("check", "debug.assert", 260, 0, { "default:message": "Is Playing read true in Event On Particles Finished" }),
      gNode("wait", "timers.delay", 520, 0, { "default:duration": 0.75 }),
      particleCall("replay", 780, 0, "Restart"),
      gNode("begin", "flow.event.beginPlay", 0, 400),
      gNode("early", "timers.delay", 260, 400, { "default:duration": 0.15 }),
      particleCall("retrigger", 520, 400, "Play"),
    ],
    edges: [
      gWire("flash", "value", "playing", "target"),
      gWire("flash", "value", "replay", "target"),
      gWire("flash", "value", "retrigger", "target"),
      gExec("finished", "check"),
      gWire("playing", "playing", "stopped", "in"),
      gWire("stopped", "out", "check", "condition"),
      gExec("check", "wait"),
      // Particle component functions are Calls: their exec pins are `exec` and `then`.
      gWire("wait", "execOut", "replay", "exec"),
      gExec("begin", "early"),
      gWire("early", "execOut", "retrigger", "exec"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.flashRelay, parentClass: "Actor", graph });
  return { ref, components };
}

/** The Glow Pulse Class, saved by `buildFeatureTestParticles` and placed by `placeFeatureTestParticles`. */
const glowPulses = new WeakMap<FeatureTestContext, { ref: FeatureTestClassRef; components: ReturnType<typeof comp>[] }>();

/**
 * Particle parameters from a Class graph, through each Particle component's own functions:
 * Begin Play raises the Glow component's Glow Rate and tints the Sparks component (only its
 * System declares Spark Tint), asserts that Get Float Parameter finds Glow Rate, and resets it
 * after two seconds.
 */
async function saveGlowPulse(ctx: FeatureTestContext, showcase: string, sparks: string) {
  const components = [
    comp("prefab-glow", "ParticleComponent", { particleSystemGuid: showcase, playOnStart: true }, undefined, { name: "Glow" }),
    comp("prefab-sparks", "ParticleComponent", { particleSystemGuid: sparks, playOnStart: true }, undefined, { name: "Sparks" }),
  ];
  const graph = classGraph({
    components,
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      particleComponentRef("glow", 0, 260, { id: "prefab-glow", name: "Glow" }),
      particleComponentRef("sparks", 260, 260, { id: "prefab-sparks", name: "Sparks" }),
      particleCall("rate", 260, 0, "Set Float Parameter", { "default:name": "Glow Rate", "default:value": GLOW_RATE }),
      particleCall("tint", 520, 0, "Set Color Parameter", { "default:name": "Spark Tint", "default:value": { x: 1, y: 0.45, z: 0.1, w: 1 } }),
      // Get Float Parameter has no exec pins: a Pure Call, read where the asserts need it.
      particleCall("read", 520, 220, "Get Float Parameter", { "default:name": "Glow Rate", pure: true }),
      gNode("check", "debug.assert", 780, 0, { "default:message": "Get Float Parameter did not find Glow Rate" }),
      gNode("check-rate", "debug.assertEqual", 910, 220, { "default:expected": GLOW_RATE, "default:message": "Get Float Parameter did not read the Glow Rate Set Float Parameter gave" }),
      printString("heard", 910, -200, FEATURE_TEST_PARTICLE_LINES.glowPulse),
      gNode("wait", "timers.delay", 1040, 0, { "default:duration": 2 }),
      particleCall("reset", 1300, 0, "Reset Parameter", { "default:name": "Glow Rate" }),
    ],
    edges: [
      gWire("glow", "value", "rate", "target"),
      gWire("sparks", "value", "tint", "target"),
      gWire("glow", "value", "read", "target"),
      gWire("glow", "value", "reset", "target"),
      gWire("begin", "execOut", "rate", "exec"),
      gWire("rate", "then", "tint", "exec"),
      gWire("tint", "then", "check", "execIn"),
      gWire("read", "found", "check", "condition"),
      gWire("read", "value", "check-rate", "actual"),
      gExec("check", "check-rate"),
      gExec("check-rate", "heard"),
      gExec("heard", "wait"),
      gWire("wait", "execOut", "reset", "exec"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.glowPulse, parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * `Particles` zone: floor and four Particle Component actors (mixed fountain
 * and graph, mist around the fountain, spark bursts, rising smoke). The stress
 * System goes only into `FT_Stress` (`particles` region), one actor per grid cell.
 */
export async function placeFeatureTestParticles(ctx: FeatureTestContext): Promise<void> {
  const zone = ctx.zone("particles");
  zone.floor();
  const system = (name: string) => featureTestParticleAssetGuid(ctx, "ParticleSystem", name);
  const emitterActor = (
    id: string,
    name: string,
    systemGuid: string,
    position: Vec3,
    sorting?: { sortingLayer: string; orderInLayer: number },
  ) =>
    actor(`ft-fx-${id}`, name, tf(position), [
      comp(`ft-fx-${id}-particles`, "ParticleComponent", { particleSystemGuid: systemGuid, playOnStart: true, ...sorting }),
    ]);

  // Overlapping alpha-blended systems: the fountain is on the project's custom
  // Characters layer (FT_2D adds it), the mist on Default with a higher order.
  // The layer outranks the order, so the fountain water draws over the mist.
  const fountain = zone.at(-7, 0.1, -2);
  ctx.addActor(
    emitterActor("showcase", "Fountain and Glow Graph", system(NAMES.showcase), fountain, {
      sortingLayer: FEATURE_TEST_TWO_D_CHARACTERS_LAYER,
      orderInLayer: 0,
    }),
    { zone: "particles" },
  );
  ctx.addActor(
    emitterActor("mist", "Fountain Mist", system(NAMES.smoke), fountain, { sortingLayer: "Default", orderInLayer: 5 }),
    { zone: "particles" },
  );
  // Spark Bursts overrides its System's Spark Intensity: twice the burst count of the default.
  const sparkBursts = emitterActor("sparks", "Spark Bursts", system(NAMES.sparks), zone.at(0, 1.2, -2));
  sparkBursts.components[0]!.properties.parameterOverrides = { "Spark Intensity": [2] };
  ctx.addActor(sparkBursts, { zone: "particles" });
  ctx.addActor(emitterActor("smoke", "Rising Smoke", system(NAMES.smoke), zone.at(7, 0.1, -2)), { zone: "particles" });
  // Actor scale scales the effect: the same smoke as an exact enlargement, twice as large (size, shape, speed, Gravity).
  ctx.addActor(actor("ft-fx-smoke-large", "Rising Smoke (Scale 2)", tf(zone.at(10, 0.1, -8), { scale: [2, 2, 2] }), [
    comp("ft-fx-smoke-large-particles", "ParticleComponent", { particleSystemGuid: system(NAMES.smoke), playOnStart: true }),
  ]), { zone: "particles" });
  ctx.addActor(emitterActor("sheet", "Sprite Sheet Flipbook", system(NAMES.sheet), zone.at(-7, 1.2, 4)), { zone: "particles" });
  // Mesh Shape (Owner Mesh) spawns on this actor's own sphere.
  const surface = emitterActor("surface", "Mesh Surface Sparks", system(NAMES.surface), zone.at(-3.5, 1, -2));
  surface.components.unshift(meshComp("ft-fx-surface-mesh", "sphere"));
  ctx.addActor(surface, { zone: "particles" });
  const relay = flashRelays.get(ctx);
  if (!relay) throw new Error("FeatureTest could not find the Flash Relay Class");
  ctx.addActor(actor("ft-fx-flash-relay", "Flash Relay", tf(zone.at(0, 1.5, 4)), instanceComponents("ft-fx-flash-relay", relay.components), {
    classId: relay.ref.classId,
  }), { zone: "particles" });
  // The same Class with Retrigger Restart: its early Play cuts the first run instead of overlapping it.
  const restartComponents = instanceComponents("ft-fx-flash-restart", relay.components).map((component, index) => ({
    ...component,
    properties: { ...component.properties, retrigger: "restart" },
    overrideKeys: instanceOverrideKeys(relay.components[index]!, ["retrigger"]),
  }));
  ctx.addActor(actor("ft-fx-flash-restart", "Flash Relay (Restart)", tf(zone.at(3, 1.5, 4)), restartComponents, {
    classId: relay.ref.classId,
  }), { zone: "particles" });
  const pulse = glowPulses.get(ctx);
  if (!pulse) throw new Error("FeatureTest could not find the Glow Pulse Class");
  ctx.addActor(actor("ft-fx-glow-pulse", "Glow Pulse", tf(zone.at(7, 0.1, 4)), instanceComponents("ft-fx-glow-pulse", pulse.components), {
    classId: pulse.ref.classId,
  }), { zone: "particles" });

  const spawner = spawners.get(ctx);
  if (!spawner) throw new Error("FeatureTest could not find the Spawner Class");
  ctx.addActor(actor("ft-fx-spawner", "Particle Spawner", tf(zone.at(-3, 1.5, 4)), [], { classId: spawner.classId }), { zone: "particles" });

  const stress = system(NAMES.stress);
  STRESS_GRID.forEach(([x, z], index) => {
    ctx.addActor(
      emitterActor(`stress-${index + 1}`, `Particle Stress ${index + 1}`, stress, stressPoint("particles", [x, 2, z])),
      { scene: ctx.stressScene },
    );
  });
}

// ---------------------------------------------------------------------------
// Asset writers

async function saveEmitter(ctx: FeatureTestContext, name: string, emitter: ParticleEmitterPayload): Promise<string> {
  return (await ctx.createAsset("ParticleEmitter", FOLDER, name, { payload: payload(emitter) })).guid;
}

async function saveSystem(
  ctx: FeatureTestContext,
  name: string,
  emitterGuids: string[],
  space: ParticleSpace,
): Promise<string> {
  const system: ParticleSystemPayload = { ...createDefaultParticleSystemPayload(), emitterGuids, space };
  return (await ctx.createAsset("ParticleSystem", FOLDER, name, { payload: payload(system) })).guid;
}

function payload(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Basic emitters (module stacks; normalized so every stored field is valid)

/** Alpha-blended (Normal) water fountain: cone, bursts, size and color curves, rotation, drag, gravity. */
function fountainEmitter(materialGuid: string): ParticleEmitterPayload {
  return normalizeParticleEmitterPayload({
    emitter: { loop: "infinite", duration: 3, prewarm: 2, capacity: 512 },
    spawn: {
      rate: { mode: "constant", value: 60 },
      bursts: { enabled: true, entries: [{ time: 0, count: 48, cycles: 0, interval: 1.5 }] },
    },
    shape: {
      kind: "cone",
      radius: m(0.15),
      angle: 0.5,
      radiusRange: 1,
      heightRange: 1,
      emitFromSpawnPointOnly: false,
      direction: { mode: "radial", randomizer: 0.1 },
    },
    initialize: {
      lifetime: { mode: "constant", value: 2 },
      speed: { mode: "range", min: m(4), max: m(6) },
      size: { mode: "curve", keys: [{ t: 0, value: m(0.2) }, { t: 0.3, value: m(0.45) }, { t: 1, value: m(0.1) }] },
      color: {
        mode: "curve",
        keys: [
          { t: 0, color: [0.55, 0.85, 1, 1] },
          { t: 0.6, color: [0.3, 0.55, 1, 0.8] },
          { t: 1, color: [0.2, 0.3, 0.9, 0] },
        ],
      },
      rotation: { enabled: true, start: { mode: "range", min: 0, max: 6.28 }, speed: { mode: "constant", value: 2 } },
    },
    overLife: { drag: { enabled: true, amount: { mode: "constant", value: 0.05 } } },
    forces: { gravity: { enabled: true, acceleration: metrePoint([0, -6, 0]) } },
    render: { materialGuid, blendMode: "standard", billboard: "all" },
  });
}

/** A short Once burst; its drain ends the Flash Relay's playback. */
function flashEmitter(materialGuid: string): ParticleEmitterPayload {
  return normalizeParticleEmitterPayload({
    emitter: { loop: "once", duration: 0.3, prewarm: 0, capacity: 64 },
    spawn: {
      rate: { mode: "constant", value: 0 },
      bursts: { enabled: true, entries: [{ time: 0, count: 40, cycles: 1, interval: 1 }] },
    },
    shape: { kind: "sphere", radius: m(0.2), radiusRange: 1, direction: { mode: "radial", randomizer: 0.2 } },
    initialize: {
      lifetime: { mode: "constant", value: 0.6 },
      speed: { mode: "range", min: m(2), max: m(3) },
      size: { mode: "constant", value: m(0.2) },
      color: { mode: "curve", keys: [{ t: 0, color: [1, 0.9, 0.5, 1] }, { t: 1, color: [1, 0.4, 0.1, 0] }] },
    },
    render: { materialGuid, blendMode: "additive", billboard: "all" },
  });
}

/** Additive stretched sparks: two repeating bursts, a rate curve, a Speed curve times Speed Over Life, and a speed limit. */
function sparksEmitter(materialGuid: string): ParticleEmitterPayload {
  return normalizeParticleEmitterPayload({
    emitter: { loop: "infinite", duration: 2, prewarm: 0, capacity: 512 },
    spawn: {
      rate: { mode: "curve", keys: [{ t: 0, value: 40 }, { t: 0.5, value: 5 }, { t: 1, value: 40 }] },
      bursts: {
        enabled: true,
        entries: [
          { time: 0, count: 96, cycles: 0, interval: 1 },
          { time: 0.5, count: 32, cycles: 0, interval: 1 },
        ],
      },
    },
    shape: { kind: "sphere", radius: m(0.2), radiusRange: 0.5, direction: { mode: "radial", randomizer: 0.3 } },
    initialize: {
      lifetime: { mode: "range", min: 0.6, max: 1.2 },
      speed: { mode: "curve", keys: [{ t: 0, value: m(8) }, { t: 0.3, value: m(5) }, { t: 1, value: m(4) }] },
      size: { mode: "range", min: m(0.08), max: m(0.16) },
      color: {
        mode: "curve",
        keys: [
          { t: 0, color: [1, 0.9, 0.5, 1] },
          { t: 0.4, color: [1, 0.5, 0.1, 1] },
          { t: 1, color: [0.6, 0.1, 0, 0] },
        ],
      },
      scale: { enabled: true, x: { mode: "constant", value: 1 }, y: { mode: "range", min: 2, max: 3 } },
    },
    overLife: {
      velocity: { enabled: true, multiplier: { mode: "curve", keys: [{ t: 0, value: 1 }, { t: 1, value: 0.3 }] } },
      speedLimit: { enabled: true, limit: { mode: "constant", value: m(6) }, damping: 0.3 },
    },
    forces: { gravity: { enabled: true, acceleration: [0, -STANDARD_GRAVITY, 0] } },
    render: { materialGuid, blendMode: "additive", billboard: "stretched" },
    // Spark Intensity scales the bursts; Spark Tint tints the sparks.
    bindings: [
      { target: "spawn.burstScale", parameterName: "Spark Intensity", defaultValue: [1] },
      { target: "init.colorTint", parameterName: "Spark Tint", defaultValue: [1, 0.9, 0.7, 1] },
    ],
  });
}

/** Alpha-blended Y-billboard smoke: directed cylinder, growing size, fade in/out, spin, drag and wind; each puff as dense as its own Param 1. */
function smokeEmitter(materialGuid: string): ParticleEmitterPayload {
  return normalizeParticleEmitterPayload({
    emitter: { loop: "infinite", duration: 4, prewarm: 4, capacity: 256 },
    spawn: { rate: { mode: "constant", value: 18 } },
    shape: {
      kind: "cylinder",
      radius: m(0.6),
      height: m(0.2),
      radiusRange: 1,
      direction: { mode: "directed", direction1: [-0.15, 1, -0.15], direction2: [0.15, 1, 0.15] },
    },
    initialize: {
      lifetime: { mode: "range", min: 3, max: 4 },
      speed: { mode: "range", min: m(0.6), max: m(1) },
      size: { mode: "curve", keys: [{ t: 0, value: m(0.6) }, { t: 1, value: m(2.2) }] },
      color: {
        mode: "curve",
        keys: [
          { t: 0, color: [0.55, 0.55, 0.6, 0] },
          { t: 0.15, color: [0.6, 0.6, 0.65, 0.6] },
          { t: 1, color: [0.75, 0.75, 0.8, 0] },
        ],
      },
      rotation: {
        enabled: true,
        start: { mode: "range", min: 0, max: 6.28 },
        speed: { mode: "range", min: -0.4, max: 0.4 },
      },
    },
    overLife: {
      drag: { enabled: true, amount: { mode: "curve", keys: [{ t: 0, value: 0 }, { t: 1, value: 0.2 }] } },
      dynamicParameters: { enabled: true, param1: { mode: "range", min: 0.6, max: 1.2 } },
    },
    forces: { gravity: { enabled: true, acceleration: metrePoint([0.3, 0.2, 0]) } },
    render: { materialGuid, blendMode: "standard", billboard: "y" },
  });
}

/** Deterministic GPU load: constant rate and lifetime, max capacity, prewarmed to steady state. */
function stressEmitter(materialGuid: string): ParticleEmitterPayload {
  return normalizeParticleEmitterPayload({
    emitter: { loop: "infinite", duration: 2, prewarm: STRESS_LIFETIME, capacity: STRESS_CAPACITY },
    spawn: { rate: { mode: "constant", value: STRESS_RATE } },
    shape: { kind: "sphere", radius: m(2), radiusRange: 1, direction: { mode: "radial", randomizer: 0 } },
    initialize: {
      lifetime: { mode: "constant", value: STRESS_LIFETIME },
      speed: { mode: "constant", value: m(0.5) },
      size: { mode: "constant", value: m(0.2) },
      color: { mode: "constant", color: [0.3, 0.6, 1, 1] },
    },
    render: { materialGuid, blendMode: "additive", billboard: "all" },
  });
}

// ---------------------------------------------------------------------------
// Particle Graph (CPU node particles)

/**
 * Create Particle (Random size per particle, wired through a Reroute knot) → Sphere Shape → Apply Velocity
 * → Gravity (gentle lift) → Update Color (Initial Color × Gradient over
 * Normalized Age) → Emitter Output at 90/s. One Particle output feeds one node.
 */
export function glowGraph(name: string, materialGuid: string, globalParameters: string): ParticleGraphDocument {
  const graph = createDefaultParticleGraphDocument(name);
  graph.materialGuid = materialGuid;
  graph.settings = { capacity: 512, loop: "infinite", duration: 4, prewarm: 1, blendMode: "additive", billboard: "all" };
  const edit = (id: string, properties: Record<string, unknown>, x?: number) => {
    const found = graph.nodes.find((entry) => entry.id === id);
    if (!found) throw new Error(`FeatureTest Particle Graph has no "${id}" node.`);
    Object.assign(found.properties, properties);
    if (x !== undefined) found.position = { ...found.position, x };
  };
  edit("create", { "default:lifetime": [1.8] });
  edit("shape", { "default:radius": [m(0.6)] });
  edit("gradient", {
    stops: [
      { position: 0, value: [0.5, 0.9, 1, 1] },
      { position: 0.5, value: [0.7, 0.5, 1, 0.9] },
      { position: 1, value: [0.4, 0.1, 0.8, 0] },
    ],
  });
  edit("updateColor", {}, 1850);
  edit("output", {}, 2270);
  // Emit Rate is the Glow Rate parameter, so gameplay and the System can retune it by name.
  graph.parameters = [{ id: "ft-fx-glow-rate", name: "Glow Rate", type: "float", defaultValue: [90] }];
  graph.nodes.push(
    {
      id: "glowRate",
      type: "input.parameter",
      position: { x: 1850, y: 300 },
      properties: { parameterId: "ft-fx-glow-rate", valueType: "float" },
    },
    {
      // Emit Power is FT_GlobalParams' Wind Strength (1 m/s), which the Data Probe sets to 2.5 m/s in Play.
      id: "windStrength",
      type: "global.parameter",
      position: { x: -450, y: 120 },
      properties: { collectionGuid: globalParameters, parameterId: "ft-global-wind-strength", valueType: "float" },
    },
    {
      id: "gravity",
      type: "force.gravity",
      position: { x: 1430, y: 0 },
      properties: { ...newParticleNodeProperties("force.gravity"), "default:acceleration": [0, m(1.5), 0] },
    },
    {
      id: "sizeRandom",
      type: "random.range",
      position: { x: -450, y: 300 },
      properties: { ...newParticleNodeProperties("random.range"), "default:min": [m(0.12)], "default:max": [m(0.35)] },
    },
    // A Reroute knot on the Random → Size wire; it builds exactly as the direct wire.
    { id: "sizeKnot", type: PARTICLE_REROUTE_NODE_TYPE, position: { x: -150, y: 340 }, properties: {} },
  );
  graph.edges = graph.edges.filter((entry) => entry.id !== "e-velocity-color");
  graph.edges.push(
    { id: "e-velocity-gravity", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "gravity", targetPinId: "particle" },
    { id: "e-gravity-color", sourceNodeId: "gravity", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
    { id: "e-size-knot", sourceNodeId: "sizeRandom", sourcePinId: "out", targetNodeId: "sizeKnot", targetPinId: "in" },
    { id: "e-knot-create", sourceNodeId: "sizeKnot", sourcePinId: "out", targetNodeId: "create", targetPinId: "size" },
    { id: "e-wind-create", sourceNodeId: "windStrength", sourcePinId: "out", targetNodeId: "create", targetPinId: "emitPower" },
    { id: "e-glowRate-output", sourceNodeId: "glowRate", sourcePinId: "out", targetNodeId: "output", targetPinId: "emitRate" },
  );
  return graph;
}

/**
 * Sprite Sheet flipbook: a slow stream of large particles, each born on a random cell of the
 * generated 4 × 4 sheet (Sprite Sheet, Random Start Cell) and stepping through all 16 cells at
 * 8 frames a second (Animate Sprite Sheet, Loop), drawn by the sheet Material.
 */
export function sheetFlipbookGraph(name: string, materialGuid: string): ParticleGraphDocument {
  const graph = createDefaultParticleGraphDocument(name);
  graph.materialGuid = materialGuid;
  graph.settings = { capacity: 64, loop: "infinite", duration: 4, prewarm: 1, blendMode: "standard", billboard: "all" };
  const edit = (id: string, properties: Record<string, unknown>) => {
    const found = graph.nodes.find((entry) => entry.id === id);
    if (!found) throw new Error(`FeatureTest Particle Graph has no "${id}" node.`);
    Object.assign(found.properties, properties);
  };
  edit("create", { "default:emitPower": [m(0.6)], "default:lifetime": [3], "default:size": [m(0.8)], "default:color": [1, 1, 1, 1] });
  edit("shape", { "default:radius": [m(0.4)] });
  edit("output", { "default:emitRate": [6] });
  const { columns, rows } = FEATURE_TEST_SPRITE_SHEET;
  graph.nodes.push(
    {
      id: "sheet",
      type: "sprite.setup",
      position: { x: 860, y: -200 },
      properties: {
        ...newParticleNodeProperties("sprite.setup"),
        columns,
        rows,
        startCell: 0,
        endCell: columns * rows - 1,
        framesPerSecond: 8,
        loop: true,
        randomStartCell: true,
      },
    },
    { id: "animate", type: "update.basicSprite", position: { x: 1100, y: -200 }, properties: {} },
  );
  graph.edges = graph.edges.filter((entry) => entry.id !== "e-velocity-color");
  graph.edges.push(
    { id: "e-velocity-sheet", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "sheet", targetPinId: "particle" },
    { id: "e-sheet-animate", sourceNodeId: "sheet", sourcePinId: "out", targetNodeId: "animate", targetPinId: "particle" },
    { id: "e-animate-color", sourceNodeId: "animate", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
  );
  return graph;
}

/**
 * The Particle Graph authoring nodes on one emitter: particles spawn on the owning actor's sphere
 * (Mesh Shape, Owner Mesh, along its normals), turn upward over their life (Normalized Lerp from
 * their Direction to up, × 1.5 m/s in Update Direction), drift on the built-in Noise, keep one
 * random size each (Random every read → Local Variable, Particle scope → Update Size), spin at
 * 180°/s (Age × 180 → Update Angle (Degrees)) and, as each dies, play the flash (Spawn Emitter,
 * On Death; Limit 4, Min Interval 0.25 s).
 */
export function surfaceSparksGraph(name: string, materialGuid: string, flashEmitterGuid: string): ParticleGraphDocument {
  const graph = createDefaultParticleGraphDocument(name);
  graph.materialGuid = materialGuid;
  graph.settings = { capacity: 128, loop: "infinite", duration: 4, prewarm: 0, blendMode: "additive", billboard: "all" };
  const shape = graph.nodes.find((entry) => entry.id === "shape");
  const create = graph.nodes.find((entry) => entry.id === "create");
  const output = graph.nodes.find((entry) => entry.id === "output");
  if (!shape || !create || !output) throw new Error("FeatureTest Particle Graph is missing its default spine.");
  shape.type = "shape.mesh";
  shape.properties = { ...newParticleNodeProperties("shape.mesh"), source: "ownerMesh", useMeshNormals: true };
  Object.assign(create.properties, { "default:emitPower": [m(1)], "default:lifetime": [1.2] });
  Object.assign(output.properties, { "default:emitRate": [24] });
  const node = (id: string, type: string, x: number, y: number, properties: Record<string, unknown> = {}) =>
    graph.nodes.push({ id, type, position: { x, y }, properties: { ...newParticleNodeProperties(type), ...properties } });
  node("steer", "update.direction", 860, -200);
  node("noise", "update.noise", 1100, -200, { "default:strength": metrePoint([1.5, 1.5, 1.5]) });
  node("spin", "update.angleDegrees", 1500, -200);
  node("size", "update.size", 1700, -200);
  node("spawn", "trigger.spawn", 1900, -200, { emitterGuid: flashEmitterGuid, limit: 4, minInterval: 0.25 });
  node("direction", "input.contextual.direction", 200, -500);
  node("ageRatio", "input.contextual.normalizedAge", 200, -400);
  node("upward", "math.nlerp", 450, -450, { "default:b": [0, 1, 0] });
  node("speed", "math.multiply", 650, -450, { "default:b": [m(1.5)] });
  node("age", "input.contextual.age", 1100, -500);
  node("spinRate", "math.multiply", 1300, -500, { "default:b": [180] });
  node("sizeRandom", "random.range", 1300, -650, { valueType: "float", lock: "everyRead", "default:min": [m(0.06)], "default:max": [m(0.2)] });
  node("keepSize", "utility.localVariable", 1500, -650, { scope: "particle" });
  // Spine: Create → Mesh Shape → Update Direction → Noise → Apply Velocity → Update Angle (Degrees)
  // → Update Size → Spawn Emitter → Update Color → Emitter Output.
  graph.edges = graph.edges.filter((entry) => entry.id !== "e-shape-velocity" && entry.id !== "e-velocity-color");
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    graph.edges.push({ id: `e-${sourceNodeId}-${targetNodeId}-${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  wire("shape", "out", "steer", "particle");
  wire("steer", "out", "noise", "particle");
  wire("noise", "out", "velocity", "particle");
  wire("velocity", "out", "spin", "particle");
  wire("spin", "out", "size", "particle");
  wire("size", "out", "spawn", "particle");
  wire("spawn", "out", "updateColor", "particle");
  wire("direction", "out", "upward", "a");
  wire("ageRatio", "out", "upward", "alpha");
  wire("upward", "out", "speed", "a");
  wire("speed", "out", "steer", "direction");
  wire("age", "out", "spinRate", "a");
  wire("spinRate", "out", "spin", "angle");
  wire("sizeRandom", "out", "keepSize", "value");
  wire("keepSize", "out", "size", "size");
  return withParticleSpawnPreset(graph, "spawn", "death");
}
