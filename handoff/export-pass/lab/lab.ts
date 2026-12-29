import fs from "node:fs";
import { createActor, createDefaultScene, createDefaultCodeAsset, createMeshComponent, parseRagdollProperties } from "@haptic/core";
import { defaultComponentAuthoringProperties } from "@haptic/runtime";
import { encodeAssetDocument, collectAssetDependencyMetadata, createDefaultMigrationRegistry } from "@haptic/assets";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
const V = createDefaultMigrationRegistry(), out: Record<string, string> = {}, g = (n: number) => `1ab00000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const game = JSON.parse(fs.readFileSync(process.argv[2]!, "utf8")); const guid = (type: string, name: string) => { const a = game.assets.find((e: any) => e.type === type && e.name === name); if (!a) throw new Error(name); return a.guid as string; };
async function put(path: string, type: string, name: string, id: string, payload: any, meta: any = {}) {
  const d = collectAssetDependencyMetadata(type, payload);
  out[path] = Buffer.from(await encodeAssetDocument({ guid: id, type, name, version: V.currentVersion(type as never), payload } as never, { ...d, ...meta } as never)).toString("base64");
}
const tex = { knight: guid("Texture", "Knight_knight_texture"), lantern: guid("Texture", "lantern_colormap"), snow: guid("Texture", "FT_PlatformerTiles_tileset"), tiles: guid("Texture", "FT_PlatformerTiles_tileset") };
const softTex = { knight: guid("Texture", "Rogue_Hooded_rogue_texture"), lantern: guid("Texture", "FT_Sky_Net"), snow: guid("Texture", "ui_navmesh"), tiles: "" };
const material = (name: string, tx = tex) => { const doc: any = createDefaultMaterialDocument(name); doc.nodes = doc.nodes.filter((n: any) => n.id === "output"); doc.edges = [];
  const node = (id: string, type: string, x: number, y: number, properties: any = {}) => doc.nodes.push({ id, type, position: { x, y }, properties }), wire = (a: string, ap: string, b: string, bp: string) => doc.edges.push({ id: `${a}${ap}${b}${bp}`, sourceNodeId: a, sourcePinId: ap, targetNodeId: b, targetPinId: bp });
  ([["albedo", tx.knight], ["bump", tx.lantern], ["rough", tx.snow]] as const).forEach(([n, t], i) => { node(n, "param.texture", 0, i * 200, { name: n, textureGuid: t }); node(n + "S", "texture.sample", 300, i * 200); wire(n, "out", n + "S", "texture"); });
  node("normal", "shading.normalMap", 600, 200, { "default:strength": [1] }); wire("bumpS", "rgb", "normal", "packed"); wire("normal", "normal", "output", "normal"); wire("albedoS", "rgb", "output", "baseColor"); wire("roughS", "r", "output", "roughness"); return doc; };
await put("assets/Lab/LAB_Hard.material.hasset", "Material", "LAB_Hard", g(1), material("LAB_Hard"));
await put("assets/Lab/LAB_Soft.material.hasset", "Material", "LAB_Soft", g(2), material("LAB_Soft", softTex));
const comp = (id: string, classId: string, p: any = {}, name?: string, position = [0, 0, 0]) => ({ id, classId, ...(name ? { name } : {}), properties: { ...defaultComponentAuthoringProperties(classId, "3d", "3d"), ...p }, parentId: null, transform: { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
const at = (x: number, y: number, z: number, s = [1, 1, 1]) => ({ position: [x * 100, y * 100, z * 100], rotation: [0, 0, 0, 1], scale: s });
const mesh = (id: string, kind: string, p: any = {}, col: any = "none") => { const m: any = createMeshComponent(id, kind, col); Object.assign(m.properties, p); return m; };
const code = `export default class LabRig extends Actor {
  soft: Material | null = null;
  gauge: number = 1;
  override async beginPlay() {
    super.beginPlay();
    const say = (name: string, value: unknown) => this.log("LAB", name, "=", typeof value === "string" ? value : JSON.stringify(value));
    const camera = this.getComponent(CameraComponent);
    say("camera default fov", camera.fieldOfView);
    camera.fieldOfView = 500; say("camera fov held", camera.fieldOfView);
    camera.fieldOfView = NaN; say("camera fov after NaN", camera.fieldOfView);
    const mirror = this.getComponent(MirrorComponent);
    mirror.resolutionScale = 9; mirror.width = -5; say("mirror", [mirror.resolutionScale, mirror.width]);
    const portal = this.getComponent(PortalComponent);
    portal.maxRecursion = 40.4; portal.resolutionScale = 0; say("portal", [portal.maxRecursion, portal.resolutionScale, portal.height]);
    const rect = this.getComponent(AreaRectLightComponent);
    rect.intensity = -3; rect.width = 0; say("rect", [rect.intensity, rect.width]);
    const added = await Engine.Component.addComponent(this.self, Text3DComponent);
    say("added text default size", added?.size);
    for (const name of ["LAB Drop", "LAB Doll A", "LAB Doll B"]) say("found " + name, !!Engine.Actor.getAllActorsOfClass(Actor).find((a) => Engine.Object.getDisplayName(a) === name));
    const boxes = Engine.Actor.getAllActorsOfClass(Actor).filter((a) => Engine.Object.getDisplayName(a) === "LAB Soft Target");
    const soft = "assets/Lab/LAB_Soft.material.hasset#${g(2)}";
    const got = await Engine.Assets.loadAssetAsync(this.soft);
    say("soft load error", got?.error ?? "");
    const loaded = this.soft; say("soft held", !!loaded);
    const target = boxes[0]?.getComponent(MeshComponent);
    if (target) target.material = loaded;
    say("soft on", !!target?.material);
    const nothing = await Engine.Assets.loadAssetsAsync([]); say("empty list error", nothing?.error ?? "");
    await Engine.Timers.delay(3);
    for (const name of ["LAB Drop", "LAB Slab"]) { const a = Engine.Actor.getAllActorsOfClass(Actor).find((x) => Engine.Object.getDisplayName(x) === name); say(name + " rests at", Math.round(a.getActorLocation().y)); }
    for (const name of ["LAB Doll A", "LAB Doll B"]) { const a = Engine.Actor.getAllActorsOfClass(Actor).find((x) => Engine.Object.getDisplayName(x) === name); const d = a.getComponent(RagdollComponent); say(name, [d?.enabled, d?.status]); }
    const hit = Engine.Physics.lineTrace({ x: 0, y: 500, z: 300 }, { x: 0, y: -500, z: 300 }); say("trace the placed slab", [hit.hit, Math.round(hit.location.y)]);
    say("done", true);
  }
}
`;
await put("assets/Lab/LabRig.code.hasset", "Code", "LabRig", g(3), { ...createDefaultCodeAsset(code), source: undefined }, { parentClass: "Actor" });
out["assets/Lab/LabRig.ts"] = Buffer.from(code).toString("base64");
const sub = `export default class LabSubsystem extends GameSubsystem {
  override init() { super.init(); this.log("LAB subsystem init"); }
  override scalabilityChanged(settings: ScalabilitySnapshot) { super.scalabilityChanged(settings); this.log("LAB subsystem heard scalability", settings.result.status, settings.result.revision); }
}
`;
await put("assets/Lab/LabSubsystem.code.hasset", "Code", "LabSubsystem", g(7), { ...createDefaultCodeAsset(sub), source: undefined }, { parentClass: "GameSubsystem" });
out["assets/Lab/LabSubsystem.ts"] = Buffer.from(sub).toString("base64");
{ const n = (id: string, type: string, x: number, y: number, data: any = {}) => ({ id, type, position: { x, y }, data }), w = (a: string, ap: string, b: string, bp: string) => ({ id: `${a}-${ap}-${b}-${bp}`, source: a, sourceHandle: ap, target: b, targetHandle: bp });
  const v = { id: "lab-soft", kind: "variable", name: "Soft", typeId: "asset", typeClassId: "Material", loading: "soft", defaultValue: g(2) }, get = (id: string, y: number) => n(id, "variables.get", 200, y, { variableName: "Soft", variableId: "lab-soft", scope: "member", implicitSelf: true, typeId: "asset", typeClassId: "Material" });
  const setM = (id: string, a: string, x: number, y: number) => n(id, a === "get" ? "variables.get" : "variables.set", x, y, { variableName: "Material", variableId: "engine:MeshComponent:var:materialGuid", scope: "member", typeId: "asset", typeClassId: "Material", classId: "MeshComponent", propertyKey: "materialGuid" });
  await put("assets/Lab/LabSoft.class.hasset", "Class", "LabSoft", g(8), { members: [v], components: [{ ...mesh("prefab-mesh", "box", { assetGuid: guid("Model", "Knight") }), name: "Body" }],
    nodes: [n("begin", "flow.event.beginPlay", 0, 0), n("wait", "timers.delay", 200, 0, { "default:duration": 1 }), get("soft", 200), n("load", "assets.asyncLoad", 500, 0), n("body", "component.getNamed", 500, 300, { componentClassId: "MeshComponent", implicitSelf: true }), setM("set", "set", 800, 0), setM("read", "get", 800, 300),
      n("same", "debug.assertEqual", 1000, 0, { "default:message": "LAB the Material read back differs" }), n("log", "debug.log", 1200, 0, { "default:message": "LAB soft Material loaded, set and read back" }), n("bad", "string.format", 800, 500, { "default:format": "LAB soft load failed {error}" }), n("logbad", "debug.log", 1000, 500)],
    edges: [w("begin", "execOut", "wait", "execIn"), w("wait", "execOut", "load", "execIn"), w("soft", "value", "load", "asset"), w("load", "completed", "set", "execIn"), w("soft", "value", "set", "value"), w("body", "out", "set", "target"), w("set", "execOut", "same", "execIn"), w("same", "execOut", "log", "execIn"), w("body", "out", "read", "target"), w("read", "value", "same", "actual"), w("soft", "value", "same", "expected"), w("load", "failed", "logbad", "execIn"), w("load", "error", "bad", "arg:error"), w("bad", "out", "logbad", "message")] }, { parentClass: "Actor" }); }
const knight = guid("Model", "Knight"), scene: any = createDefaultScene("3d");
const cam = scene.actors.find((a: any) => a.id === scene.settings.defaultCameraActorId); cam.transform = { position: [0, 220, -650], rotation: [Math.sin(.1), 0, 0, Math.cos(.1)], scale: [1, 1, 1] };
const doll = (id: string, name: string, x: number, enabled: boolean, mvt: boolean) => createActor(id, name, { transform: at(x, 1.5, 1) as never, components: [mesh(id + "m", "box", { assetGuid: guid("Model", "mannequin") }), comp(id + "r", "RagdollComponent", { ...parseRagdollProperties({}), enabled }), ...(mvt ? [comp(id + "v", "MovementComponent")] : [])] as never });
scene.actors = [...scene.actors,
  createActor("floor", "LAB Floor", { transform: at(0, -0.5, 2, [20, 1, 20]) as never, components: [mesh("floorm", "box", {}, "simple")] }),
  createActor("slab", "LAB Slab", { transform: at(0, 0.5, 3) as never, components: [mesh("slabm", "box", { materialGuid: g(1) }, "simple")] }),
  createActor("hard", "LAB Hard Knight", { transform: at(-2.5, 0, 0) as never, components: [mesh("hardm", "box", { assetGuid: knight, materialGuid: g(1) })] }),
  createActor("plain", "LAB Plain Knight", { transform: at(-1, 0, 0) as never, components: [mesh("plainm", "box", { assetGuid: knight })] }),
  createActor("softT", "LAB Soft Target", { transform: at(.6, 0, 0) as never, components: [mesh("softm", "box", { assetGuid: knight })] }),
  createActor("ball", "LAB Ball", { transform: at(2, .8, 0) as never, components: [mesh("ballm", "sphere", { materialGuid: g(1) })] }),
  createActor("drop", "LAB Drop", { transform: at(3, 3, 1) as never, components: [comp("dropr", "RigidBodyComponent"), mesh("dropm", "box", {}, "simple")] as never }),
  doll("da", "LAB Doll A", -4, true, false), doll("db", "LAB Doll B", 4.4, true, true),
  createActor("softA", "LAB Soft Knight", { classId: "LabSoft", transform: at(-1, 0, -1.5) as never, components: [{ ...mesh("softA-mesh", "box", { assetGuid: knight }), name: "Body", sourceId: "prefab-mesh" }] as never }),
  createActor("rig", "LAB Rig", { classId: "LabRig", transform: at(0, 5, 30) as never, variables: { soft: g(2) } as never, components: [comp("rc", "CameraComponent"), comp("rm", "MirrorComponent"), comp("rp", "PortalComponent"), comp("rl", "AreaRectLightComponent")] as never }),
];
await put("assets/Lab/LAB.scene.hasset", "Scene", "LAB", g(4), scene, { classReferences: ["LabRig", "LabSoft"] });
if (process.env.BROKEN) { // A Class whose number is wired into a Branch's Bool, and a Create Scene Layer without a Scene Layer: errors of the graph check.
  const p0 = { x: 0, y: 0 };
  await put("assets/Lab/LabBroken.class.hasset", "Class", "LabBroken", g(5), { nodes: [{ id: "start", type: "flow.event.tick", position: p0, data: {} }, { id: "branch", type: "flow.branch", position: { x: 300, y: 0 }, data: {} }], edges: [
    { id: "exec", source: "start", target: "branch", sourceHandle: "execOut", targetHandle: "execIn" }, { id: "delta", source: "start", target: "branch", sourceHandle: "deltaSeconds", targetHandle: "condition" }], members: [], components: [] }, { parentClass: "Actor" });
  const s2: any = structuredClone(scene); s2.actors = [...s2.actors.slice(0, 4), createActor("bad", "LAB Broken", { classId: "LabBroken" })];
  await put("assets/Lab/LABBAD.scene.hasset", "Scene", "LABBAD", g(6), s2, { classReferences: ["LabBroken"] });
}
fs.writeFileSync(process.argv[3]!, JSON.stringify(out)); console.log(Object.keys(out), Object.values(out).map((b) => b.length));
