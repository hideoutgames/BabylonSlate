import { createDefaultScene, createSceneStreamingActor, parsePortalProperties, portalLinkValue, type PortalLink, type SerializedActor, type SerializedComponent, type SerializedScene } from "@haptic/core";
import { engineScriptApiFor } from "@haptic/object-model";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { actor, comp, instanceComponents, meshComp, SCENE_SAVE_ORDER, tfm, type FeatureTestContext, type Vec3 } from "./context";
import { classGraph, gExec, gNode, getComponentVar, getVar, gWire, printString, varMember } from "./graph";
import { m } from "./layout";

/**
 * `FT_Portals`: three rooms joined only by Portals. One leads to Two, Two to Three and Three back to Two, so the way
 * back from a room is not the way in. The main camera is a third-person character's own: it walks into the Portal ahead,
 * goes on for two seconds, turns round and walks into the one it came out of, from room to room for ever.
 *
 * Beside them: a Portal Material that cuts a wobbling rift with a glowing rim, a Portal that leads to itself, a window
 * (Teleport Enabled off) to a Portal of another size, drawn by a Portal Material that fades seen from the side and ends
 * at a height in the world, a ball that falls from a floor Portal to one in the ceiling for
 * ever, and a Portal whose script closes, opens and links it anew with every Portal node.
 *
 * Rooms Two and Three each stream in a column with Auto Load: it arrives as the character comes into the room, and goes
 * once it has left. In Room Two a Portal on the back wall, ahead of the character as it comes in, leads into an alcove that streams in
 * while that Portal is in view or the character near it: its Link to names the Portal in that Scene, which leads back.
 */
const PORTAL_SCENE = "FT_Portals";
const COLUMN_SCENE = "FT_PortalColumn", ALCOVE_SCENE = "FT_PortalAlcove";
const FOLDER = "Portals";
/** Metres between the rooms' middles, and a room's width, depth and height. */
const ROOM_SPACING = 30, ROOM_WIDTH = 14, ROOM_DEPTH = 9, ROOM_HEIGHT = 4;
/** The openings' size in metres; doorways are cut to it. */
const OPENING = { width: 2, height: 2.5 } as const;
const WALK_SPEED = 3;
/** The switched Portal's two ends, by member id. */
const SWITCH_VAR = { first: "ft-portal-var-first", second: "ft-portal-var-second" } as const;
/** Box primitives are 1.5 m, cylinders 1 m across; sizes here are in metres. */
const UNIT = 1.5;

const wallColors: readonly (readonly [string, readonly [number, number, number]])[] = [
  ["FT_PortalRoomOne", [0.55, 0.12, 0.09]], ["FT_PortalRoomTwo", [0.08, 0.2, 0.55]], ["FT_PortalRoomThree", [0.09, 0.4, 0.14]],
];

/** Where a Portal actor of the scene leads: each has one Portal component. */
const surfaceOf = (id: string) => `${id}-surface`;
const linkTo = (id: string): PortalLink & { $sceneValue: "reference" } => ({ $sceneValue: "reference", actorId: id, componentId: surfaceOf(id) });

function portal(id: string, name: string, position: Vec3, link: string | null, options: { rotationDeg?: Vec3; scale?: Vec3; properties?: Record<string, unknown> } = {}): SerializedActor {
  return actor(id, name, tfm(position, { rotationDeg: options.rotationDeg, scale: options.scale }), [
    comp(surfaceOf(id), "PortalComponent", {
      ...parsePortalProperties({ width: m(OPENING.width), height: m(OPENING.height), linkTo: link ? linkTo(link) : null, ...options.properties }),
    }),
  ]);
}

function block(id: string, name: string, centre: Vec3, size: Vec3, materialGuid: string | null): SerializedActor {
  return actor(id, name, tfm(centre, { scale: [size[0] / UNIT, size[1] / UNIT, size[2] / UNIT] }), [meshComp(`${id}-mesh`, "box", { collision: "simple", materialGuid })]);
}

/** A room open to the sky, its front wall (toward +Z) at z = 0 with a doorway in the middle for its Portal. */
function room(id: string, name: string, x: number, wall: string): SerializedActor[] {
  const side = (ROOM_WIDTH - OPENING.width) / 2, thickness = 0.3;
  const front = (key: string, centre: number, width: number, bottom: number) =>
    block(`${id}-front-${key}`, `${name} Front Wall ${key.toUpperCase()}`, [x + centre, (bottom + ROOM_HEIGHT) / 2, thickness / 2], [width, ROOM_HEIGHT - bottom, thickness], wall);
  return [
    block(`${id}-floor`, `${name} Floor`, [x, -0.1, -ROOM_DEPTH / 2 + 0.25], [ROOM_WIDTH, 0.2, ROOM_DEPTH + 0.5], null),
    front("a", -(OPENING.width + side) / 2, side, 0),
    front("b", (OPENING.width + side) / 2, side, 0),
    front("c", 0, OPENING.width, OPENING.height),
    block(`${id}-back`, `${name} Back Wall`, [x, ROOM_HEIGHT / 2, -ROOM_DEPTH - thickness / 2], [ROOM_WIDTH, ROOM_HEIGHT, thickness], wall),
    ...([-1, 1] as const).map((edge) => block(`${id}-side-${edge < 0 ? "a" : "b"}`, `${name} Side Wall ${edge < 0 ? "A" : "B"}`,
      [x + edge * (ROOM_WIDTH + thickness) / 2, ROOM_HEIGHT / 2, -ROOM_DEPTH / 2], [thickness, ROOM_HEIGHT, ROOM_DEPTH], wall)),
  ];
}

function surfaceMaterial(name: string, color: readonly [number, number, number]): MaterialDocument {
  const doc = createDefaultMaterialDocument(name);
  doc.nodes.find((node) => node.id === "baseColor")!.properties.value = [...color];
  return doc;
}

/** Empties `doc`'s graph and answers what adds a node to it, each input a value or another node's pin (`node.pin`, `out` if unsaid). */
function graphBuilder(doc: MaterialDocument) {
  doc.nodes = [];
  let column = 0;
  return (id: string, type: string, inputs: Readonly<Record<string, string | number[]>> = {}, properties: Record<string, unknown> = {}) => {
    for (const [pin, input] of Object.entries(inputs)) {
      if (typeof input !== "string") { properties[`default:${pin}`] = input; continue; }
      const [sourceNodeId, sourcePinId = "out"] = input.split(".") as [string, string?];
      doc.edges.push({ id: `${input}:${id}:${pin}`, sourceNodeId, sourcePinId, targetNodeId: id, targetPinId: pin });
    }
    doc.nodes.push({ id, type, position: { x: (column % 6) * 380, y: Math.floor(column / 6) * 260 }, properties });
    column++;
  };
}

/**
 * The rift: Mask is how far a pixel lies inside an ellipse whose edge Perlin noise moves with time, cut at Alpha
 * Cutoff; Emissive lights the band just inside the cut and Offset bends the view there.
 */
function riftMaterial(name: string): MaterialDocument {
  const doc = { ...createDefaultMaterialDocument(name, "portal"), alphaCutoff: 0.12 };
  const node = graphBuilder(doc);
  node("uv", "input.uv");
  node("time", "input.time");
  node("fromMiddle", "math.subtract", { a: "uv.uv", b: [0.5, 0.5] });
  node("across", "math.multiply", { a: "fromMiddle", b: [2, 2] });
  node("distance", "vector.length", { value: "across" });
  node("grain", "math.multiply", { a: "across", b: [1.6, 1.6] });
  node("axes", "vector.split", { value: "grain" });
  node("pace", "param.float", {}, { name: "Pace", value: [0.7] });
  node("phase", "math.multiply", { a: "time.time", b: "pace" });
  node("at", "vector.combine", { x: "axes.x", y: "axes.y", z: "phase" });
  node("noise", "noise.perlin", { coordinates: "at.xyz" });
  node("wobble", "math.multiply", { a: "noise", b: [0.3] });
  node("edge", "math.add", { a: "distance", b: "wobble" });
  node("inside", "math.oneMinus", { value: "edge" });
  node("rim", "math.smoothstep", { edgeA: [0.32], edgeB: [0.12], value: "inside" });
  node("glow", "param.color", {}, { name: "Glow", value: [2.6, 0.75, 0.1, 1] });
  node("light", "math.multiply", { a: "glow.rgb", b: "rim" });
  node("bend", "math.multiply", { a: "rim", b: [0.04] });
  node("offset", "math.multiply", { a: "across", b: "bend" });
  node("output", "output.portal", { mask: "inside", emissive: "light", offset: "offset" });
  return doc;
}

/**
 * The window's glass: Mask is 1 less a Fresnel, so the view fades as it is seen from the side, and falls to 0 over 40 cm
 * below Top, a height in the world.
 */
function glassMaterial(name: string): MaterialDocument {
  const doc: MaterialDocument = { ...createDefaultMaterialDocument(name, "portal"), blendMode: "translucent" };
  const node = graphBuilder(doc);
  node("world", "input.worldPosition");
  node("axes", "vector.split", { value: "world.position" });
  node("top", "param.float", {}, { name: "Top", value: [m(2.6)] });
  node("below", "math.subtract", { a: "top", b: "axes.y" });
  node("level", "math.divide", { a: "below", b: [m(0.4)] });
  node("filled", "math.saturate", { value: "level" });
  node("side", "shading.fresnel", { exponent: [2], baseReflectFraction: [0] });
  node("facing", "math.oneMinus", { value: "side" });
  node("mask", "math.multiply", { a: "filled", b: "facing" });
  node("tint", "param.color", {}, { name: "Tint", value: [0.05, 0.35, 0.6, 1] });
  node("sheen", "math.multiply", { a: "tint.rgb", b: "side" });
  node("output", "output.portal", { mask: "mask", emissive: "sheen" });
  return doc;
}

/** A Call node of an engine component's function, by its name. */
function componentCall(id: string, x: number, y: number, classId: string, name: string) {
  const fn = engineScriptApiFor(classId)?.functions?.find((entry) => entry.name === name);
  if (!fn) throw new Error(`${classId} has no "${name}" function.`);
  return gNode(id, "functions.call", x, y, { functionName: fn.name, classId, implicitSelf: false, pins: fn.pins.map((pin) => ({ ...pin })), runtime: fn.runtime });
}

/**
 * A third-person character that walks the way it faces. Each time it goes through a Portal (Event On Portal Traveled) it
 * says so, walks on for two seconds and turns round, into the Portal it came out of.
 */
async function saveWalker(ctx: FeatureTestContext, colors: Record<string, string>): Promise<{ classId: string; components: SerializedComponent[] }> {
  const part = (id: string, kind: "box" | "sphere" | "cylinder", position: Vec3, size: Vec3, materialGuid: string | null): SerializedComponent => ({
    ...meshComp(id, kind, { materialGuid }),
    transform: tfm(position, { scale: kind === "cylinder" ? [size[0], size[1] / UNIT, size[2]] : [size[0] / UNIT, size[1] / UNIT, size[2] / UNIT] }),
  });
  const components: SerializedComponent[] = [
    comp("prefab-movement", "MovementComponent", { inputSpace: "actor", maxSpeed: m(WALK_SPEED) }, undefined, { name: "Movement" }),
    part("prefab-torso", "cylinder", [0, -0.1, 0], [0.55, 1, 0.55], colors.torso!),
    part("prefab-head", "sphere", [0, 0.62, 0], [0.46, 0.46, 0.46], null),
    part("prefab-visor", "box", [0, 0.64, 0.2], [0.3, 0.1, 0.12], colors.FT_PortalRoomTwo!),
    part("prefab-legs", "box", [0, -0.74, 0], [0.4, 0.3, 0.26], null),
    { ...comp("prefab-arm", "SpringArmComponent", { armLength: m(3.8), cameraProbe: true, enableLocationLag: true, locationLagSpeed: 12 }), transform: tfm([0, 0.7, 0], { rotationDeg: [14, 0, 0] }) },
    comp("prefab-camera", "CameraComponent", { attemptPossessViewTarget: true }, undefined, { parentId: "prefab-arm" }),
  ];
  const graph = classGraph({
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      gNode("movement", "component.getNamed", 0, 180, { componentClassId: "MovementComponent", implicitSelf: true }),
      gNode("ahead", "vector.make2", 0, 320, { "default:x": 0, "default:y": 1 }),
      componentCall("convert", 280, 0, "MovementComponent", "Convert Input"),
      componentCall("walk", 560, 0, "MovementComponent", "Set Movement Input"),
      gNode("traveled", "flow.event.portalTraveled", 0, 520),
      printString("said", 280, 520, "FT_PortalWalker went through a Portal"),
      gNode("on", "timers.delay", 560, 520, { "default:duration": 2 }),
      gNode("self", "actor.getSelf", 560, 680),
      gNode("round", "struct.makeRotator", 560, 800, { "default:pitch": 0, "default:yaw": 180, "default:roll": 0 }),
      gNode("turn", "transform.addLocalRotation", 840, 520),
    ],
    edges: [
      gWire("tick", "execOut", "convert", "exec"),
      gWire("convert", "then", "walk", "exec"),
      gWire("movement", "out", "convert", "target"),
      gWire("ahead", "out", "convert", "input"),
      gWire("movement", "out", "walk", "target"),
      gWire("convert", "direction", "walk", "direction"),
      gExec("traveled", "said"),
      gExec("said", "on"),
      gExec("on", "turn"),
      gWire("self", "out", "turn", "target"),
      gWire("round", "out", "turn", "rotation"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PortalWalker", parentClass: "Actor", graph });
  return { classId: ref.classId, components };
}

/**
 * A Portal that works every Portal node in turn, for ever: Disable and Enable Teleport, Disable Portal, Link Portal to
 * its Second while closed, Enable Portal, then Link Portal back to its First while open.
 */
async function saveSwitch(ctx: FeatureTestContext): Promise<{ classId: string; components: SerializedComponent[] }> {
  const target = (id: string, name: string) => varMember(id, name, "object", null, { typeClassId: "PortalComponent", category: "Portals" });
  const first = target(SWITCH_VAR.first, "First"), second = target(SWITCH_VAR.second, "Second");
  const components = [comp("prefab-surface", "PortalComponent", { ...parsePortalProperties({ width: m(1.6), height: m(OPENING.height) }) })];
  const steps: { id: string; call: string; link?: "get-first" | "get-second"; wait: number }[] = [
    { id: "open-first", call: "Link Portal", link: "get-first", wait: 1 },
    { id: "window", call: "Disable Teleport", wait: 0.5 },
    { id: "way", call: "Enable Teleport", wait: 0.5 },
    { id: "close", call: "Disable Portal", wait: 0.3 },
    { id: "link-second", call: "Link Portal", link: "get-second", wait: 0.3 },
    { id: "open", call: "Enable Portal", wait: 2 },
  ];
  const graph = classGraph({
    members: [first, second],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("surface", "component.getNamed", 0, 200, { componentClassId: "PortalComponent", implicitSelf: true }),
      getVar("get-first", first, 0, 340),
      getVar("get-second", second, 0, 460),
      getComponentVar("enabled", "PortalComponent", "enabled", 0, 580),
      getComponentVar("teleports", "PortalComponent", "teleportEnabled", 0, 700),
      gNode("both", "boolean.and", 260, 620),
      gNode("assert-linked", "debug.assert", 280 + 4 * 460, 260, { "default:message": "Link Portal refused the Second Portal" }),
      gNode("assert-open", "debug.assert", 280 + 6 * 460, 0, { "default:message": "The switched Portal did not open again" }),
      printString("worked", 510 + 6 * 460, 0, "FT_PortalSwitch closed, linked and opened its Portal"),
      ...steps.flatMap(({ id, call, wait }, index) => [
        componentCall(id, 280 + index * 460, 0, "PortalComponent", call),
        gNode(`${id}-wait`, "timers.delay", 510 + index * 460, 0, { "default:duration": wait }),
      ]),
    ],
    edges: [
      gWire("begin", "execOut", steps[0]!.id, "exec"),
      gWire("surface", "out", "enabled", "target"),
      gWire("surface", "out", "teleports", "target"),
      gWire("enabled", "value", "both", "a"),
      gWire("teleports", "value", "both", "b"),
      gWire("both", "out", "assert-open", "condition"),
      gWire("link-second", "success", "assert-linked", "condition"),
      ...steps.flatMap(({ id, link }, index) => [
        gWire("surface", "out", id, "target"),
        ...(link ? [gWire(link, "value", id, "linkTo")] : []),
        ...(id === "link-second" ? [gWire(id, "then", "assert-linked", "execIn"), gExec("assert-linked", `${id}-wait`)]
          : id === "open" ? [gWire(id, "then", "assert-open", "execIn"), gExec("assert-open", "worked"), gExec("worked", `${id}-wait`)]
            : [gWire(id, "then", `${id}-wait`, "execIn")]),
        gWire(`${id}-wait`, "execOut", steps[(index + 1) % steps.length]!.id, "exec"),
      ]),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PortalSwitch", parentClass: "Actor", graph });
  return { classId: ref.classId, components };
}

/** A Scene to stream in: a column that says so when it arrives, and what stands around it. */
async function saveArrival(ctx: FeatureTestContext, name: string, className: string, materialGuid: string, position: Vec3, around: readonly SerializedActor[] = []): Promise<string> {
  const components = [meshComp("prefab-mesh", "cylinder", { collision: "simple", materialGuid })];
  const ref = await ctx.saveClass({ folder: FOLDER, name: className, parentClass: "Actor", graph: classGraph({
    components,
    nodes: [gNode("begin", "flow.event.beginPlay", 0, 0), printString("arrived", 280, 0, `${name} arrived by Auto Load`)],
    edges: [gExec("begin", "arrived")],
  }) });
  const scene = createDefaultScene("3d");
  scene.name = name;
  scene.actors = [];
  scene.settings.defaultCameraActorId = null;
  for (const entry of around) ctx.addActor(entry, { scene });
  ctx.addActor(actor("ft-portal-column", "Column", tfm(position, { scale: [0.8, 2, 0.8] }), instanceComponents("ft-portal-column", components), { classId: ref.classId }), { scene });
  return (await ctx.addSceneDocument({ kind: "scene", folder: "Scenes", name, content: scene, order: SCENE_SAVE_ORDER.subScene })).guid;
}

export async function buildFeatureTestPortals(ctx: FeatureTestContext): Promise<void> {
  const save = async (name: string, doc: MaterialDocument) =>
    (await ctx.createAsset("Material", FOLDER, name, { payload: doc as unknown as Record<string, unknown> })).guid;
  const colors: Record<string, string> = {};
  for (const [name, color] of wallColors) colors[name] = await save(name, surfaceMaterial(name, color));
  colors.torso = await save("FT_PortalWalkerSuit", surfaceMaterial("FT_PortalWalkerSuit", [0.85, 0.3, 0.03]));
  const rift = await save("FT_PortalRift", riftMaterial("FT_PortalRift"));
  const glass = await save("FT_PortalGlass", glassMaterial("FT_PortalGlass"));
  const walker = await saveWalker(ctx, colors), toggled = await saveSwitch(ctx);

  const scene: SerializedScene = createDefaultScene("3d");
  scene.name = PORTAL_SCENE;
  scene.actors = scene.actors.filter((entry) => entry.components.length > 0 && entry.id !== scene.settings.defaultCameraActorId);
  const add = (entry: SerializedActor) => ctx.addActor(entry, { scene });
  const middle = (index: number) => index * ROOM_SPACING;
  (["One", "Two", "Three"] as const).forEach((name, index) => {
    for (const entry of room(`ft-portal-room-${name.toLowerCase()}`, `Room ${name}`, middle(index), colors[`FT_PortalRoom${name}`]!)) add(entry);
  });

  // One leads to Two, Two to Three, Three back to Two.
  const half = OPENING.height / 2;
  add(portal("ft-portal-one", "Portal One", [middle(0), half, 0], "ft-portal-two"));
  add(portal("ft-portal-two", "Portal Two", [middle(1), half, 0], "ft-portal-three"));
  add(portal("ft-portal-three", "Portal Three", [middle(2), half, 0], "ft-portal-two"));
  // The rest hang on solid walls, two centimetres before them.
  add(portal("ft-portal-rift", "Rift Portal", [middle(0) - 4, 1.6, -0.02], "ft-portal-three", { properties: { height: m(3), materialGuid: rift } }));
  add(portal("ft-portal-itself", "Self Portal", [middle(2) + 4, half, -0.02], "ft-portal-itself"));
  add(portal("ft-portal-window", "Window Portal", [middle(1) - 4.5, 1.5, -0.02], "ft-portal-itself", { scale: [1.5, 1.2, 1], properties: { teleportEnabled: false, resolutionScale: 0.5, maxRecursion: 1, materialGuid: glass } }));
  // Out of the floor into the ceiling: a ball that falls for ever. The floor Portal lies in a curb, above the ground.
  const well: Vec3 = [middle(1) + 4.5, 0, -4.5];
  add(portal("ft-portal-floor", "Floor Portal", [well[0], 0.5, well[2]], "ft-portal-ceiling", { rotationDeg: [90, 0, 0], properties: { width: m(2), height: m(2) } }));
  add(portal("ft-portal-ceiling", "Ceiling Portal", [well[0], 4.5, well[2]], "ft-portal-floor", { rotationDeg: [-90, 0, 0], properties: { width: m(2), height: m(2) } }));
  for (const [key, x, z, width, depth] of [["a", -1.1, 0, 0.2, 2.4], ["b", 1.1, 0, 0.2, 2.4], ["c", 0, -1.1, 2, 0.2], ["d", 0, 1.1, 2, 0.2]] as const) {
    add(block(`ft-portal-curb-${key}`, `Floor Portal Curb ${key.toUpperCase()}`, [well[0] + x, 0.25, well[2] + z], [width, 0.5, depth], colors.torso!));
  }
  add(actor("ft-portal-ball", "Falling Ball", tfm([well[0], 3, well[2]], { scale: [0.4, 0.4, 0.4] }), [
    meshComp("ft-portal-ball-mesh", "sphere", { materialGuid: colors.torso! }),
    comp("ft-portal-ball-body", "RigidBodyComponent", { motionType: "dynamic", mass: 1, linearDamping: 0.8 }),
    comp("ft-portal-ball-collider", "ColliderComponent", { shape: { kind: "sphere", radius: m(0.75) } }),
  ]));

  add(actor("ft-portal-switch", "Switched Portal", tfm([middle(0) + 4, half, -0.02]), instanceComponents("ft-portal-switch", toggled.components), {
    classId: toggled.classId, variables: { [SWITCH_VAR.first]: linkTo("ft-portal-two"), [SWITCH_VAR.second]: linkTo("ft-portal-three") },
  }));
  const column = await saveArrival(ctx, COLUMN_SCENE, "FT_PortalArrival", colors.torso!, [0, 1.5, 0]);
  for (const [index, name] of [[1, "two"], [2, "three"]] as const) {
    const streaming = createSceneStreamingActor(`ft-portal-stream-${name}`, column, COLUMN_SCENE, tfm([middle(index) - 5.5, 0, -7.5]));
    // The rooms are 30 m apart: only the one the character is in is near enough.
    Object.assign(streaming.components[0]!.properties, { autoLoad: true, boundsCenter: [0, m(1.5), 0], boundsSize: [m(1), m(3), m(1)], loadDistance: m(12), unloadDistance: m(16), unloadDelay: 1 });
    add({ ...streaming, name: `Column Stream ${name === "two" ? "Two" : "Three"}` });
  }
  // Nothing stands there until the alcove streams in, its own Portal included.
  const alcove = middle(-1), alcoveScene = await saveArrival(ctx, ALCOVE_SCENE, "FT_PortalAlcoveArrival", colors.FT_PortalRoomOne!, [0, 1.5, -5],
    [...room("ft-portal-alcove-room", "Alcove", 0, colors.FT_PortalRoomThree!), portal("ft-portal-alcove-exit", "Alcove Exit", [0, half, 0], null)]);
  add(portal("ft-portal-alcove", "Alcove Portal", [middle(1) - 2.3, half, -ROOM_DEPTH + 0.02], null, {
    rotationDeg: [0, 180, 0], properties: { linkTo: portalLinkValue({ streamingActorId: "ft-portal-stream-alcove", actorId: "ft-portal-alcove-exit", componentId: surfaceOf("ft-portal-alcove-exit") }), linkBack: true },
  }));
  const alcoveStream = createSceneStreamingActor("ft-portal-stream-alcove", alcoveScene, ALCOVE_SCENE, tfm([alcove, 0, 0]));
  Object.assign(alcoveStream.components[0]!.properties, { autoLoad: true, boundsCenter: [0, m(ROOM_HEIGHT / 2), m(-ROOM_DEPTH / 2)], boundsSize: [m(ROOM_WIDTH + 1), m(ROOM_HEIGHT + 1), m(ROOM_DEPTH + 1)], loadDistance: m(8), unloadDistance: m(10), unloadDelay: 1 });
  add({ ...alcoveStream, name: "Alcove Stream" });
  add(actor("ft-portal-walker", "Portal Walker", tfm([middle(0), 0.95, -5]), instanceComponents("ft-portal-walker", walker.components), { classId: walker.classId }));
  scene.settings.defaultCameraActorId = "ft-portal-walker";

  await ctx.addSceneDocument({ kind: "scene", folder: "Scenes", name: PORTAL_SCENE, content: scene, order: SCENE_SAVE_ORDER.scene });
}
