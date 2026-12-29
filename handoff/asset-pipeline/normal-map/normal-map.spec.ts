// How a build lights a tangent-space normal map, in the viewport and in Play. A colour tilted to +U must be bright with the light on the
// +U side, one tilted to +V's opposite (the image's up) with the light from up.
import { writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createMeshComponent, lookAtRotation, type SerializedActor, type SerializedScene } from "../../../packages/core/src/index";
import { encodeAssetDocument } from "../../../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../../../packages/assets/src/migration";
import { encodeGlbJsonBin } from "../../../packages/assets/src/importers/glb-parse";
import { minimalProjectFiles } from "../../../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument } from "../../../packages/shader-graph/src/document";
import { guidForPath } from "../../../e2e/material-graph";
import { openMinimalTestProject } from "../../../e2e/minimal-project";
import { openContentBrowser, openMainScene, waitForSceneViewportReady } from "../../../e2e/open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "../../../e2e/play";
import { setPreviewScene } from "../../../e2e/preview-parity";
import { answerIdentity, outputFolder } from "../out";
test.use({ deviceScaleFactor: 1, viewport: { width: 1600, height: 1000 } });
const OUT = outputFolder("normal-map");
const versions = createDefaultMigrationRegistry();
type V3 = [number, number, number];
const TILT = { T: [1, 0.5, 0.5] as V3, B: [0.5, 1, 0.5] as V3 };

function png(rgb: V3): Uint8Array {
  const n = 4, raw = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) raw.set(rgb.map((c) => Math.round(c * 255)), y * (n * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head[8] = 8; head[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
/** A 1 m quad facing glTF +Z, U right and V down seen from its front; `mirrored` runs U leftward. Tangents as the specification defines them for that UV; `turned` authors them a quarter turn away from the UV. */
function quad(kind: "tangents" | "none" | "mirrored" | "turned", tilt: V3): Uint8Array {
  const m = kind === "mirrored"; const P = [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]];
  const position = Float32Array.from(P.flat()), normal = Float32Array.from(P.flatMap(() => [0, 0, 1])), uv = Float32Array.from(P.flatMap(([x, y]) => [m ? 0.5 - x! : x! + 0.5, 0.5 - y!]));
  // T along +U. cross(N, T) * w must be the image's up, glTF +Y here: w is 1, or -1 where U is mirrored.
  const tangent = Float32Array.from(P.flatMap(() => kind === "turned" ? [0, 1, 0, 1] : m ? [-1, 0, 0, -1] : [1, 0, 0, 1])), index = Uint16Array.from([0, 1, 2, 0, 2, 3]);
  const image = png(tilt), parts: Uint8Array[] = [position, normal, uv, tangent, index, image].map((a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  const views: object[] = [], chunks: Buffer[] = []; let at = 0;
  for (const part of parts) { views.push({ buffer: 0, byteOffset: at, byteLength: part.byteLength }); const pad = (4 - (part.byteLength % 4)) % 4; chunks.push(Buffer.from(part), Buffer.alloc(pad)); at += part.byteLength + pad; }
  const attributes: Record<string, number> = { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }; if (kind !== "none") attributes.TANGENT = 3;
  return encodeGlbJsonBin({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: "Quad" }], meshes: [{ primitives: [{ attributes, indices: 4, material: 0 }] }],
    materials: [{ name: "Tilt", pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 1 }, normalTexture: { index: 0 } }], textures: [{ source: 0 }], images: [{ bufferView: 5, mimeType: "image/png" }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0] }, { bufferView: 1, componentType: 5126, count: 4, type: "VEC3" }, { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" }, { bufferView: 3, componentType: 5126, count: 4, type: "VEC4" }, { bufferView: 4, componentType: 5123, count: 6, type: "SCALAR" }],
    bufferViews: views, buffers: [{ byteLength: at }] } as never, new Uint8Array(Buffer.concat(chunks)));
}

const id = (n: number) => `00000000-0000-4000-8000-0000000009${n.toString(16).padStart(2, "0")}`;
const MATS: Record<string, { guid: string; domain: "surface" | "decal"; kind: "T" | "B" | "flat" | "uv"; twoSided?: boolean }> = {
  T: { guid: id(1), domain: "surface", kind: "T" }, B: { guid: id(2), domain: "surface", kind: "B" }, flat: { guid: id(3), domain: "surface", kind: "flat" }, uv: { guid: id(4), domain: "surface", kind: "uv" },
  T2: { guid: id(5), domain: "surface", kind: "T", twoSided: true }, B2: { guid: id(6), domain: "surface", kind: "B", twoSided: true }, uv2: { guid: id(7), domain: "surface", kind: "uv", twoSided: true },
  decalT: { guid: id(8), domain: "decal", kind: "T" }, decalB: { guid: id(9), domain: "decal", kind: "B" }, decalUv: { guid: id(10), domain: "decal", kind: "uv" },
};
function material(name: string): Record<string, unknown> {
  const { domain, kind, twoSided } = MATS[name]!; const doc = createDefaultMaterialDocument(name, domain); const output = doc.nodes.find((node) => node.type.startsWith("output."))!;
  doc.twoSided = twoSided === true; doc.nodes = [output]; doc.edges = []; const at = { x: -400, y: 0 };
  output.properties = { ...output.properties, "default:baseColor": [0.8, 0.8, 0.8], "default:roughness": [1], ...(domain === "surface" ? { "default:specular": [0] } : {}) };
  if (kind === "uv") { doc.shadingModel = "unlit"; doc.nodes.push({ id: "uv", type: "input.uv", position: at, properties: {} }, { id: "split", type: "vector.split", position: at, properties: {} }, { id: "join", type: "vector.combine", position: at, properties: {} });
    doc.edges.push({ id: "1", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "split", targetPinId: "value" }, { id: "2", sourceNodeId: "split", sourcePinId: "x", targetNodeId: "join", targetPinId: "x" }, { id: "3", sourceNodeId: "split", sourcePinId: "y", targetNodeId: "join", targetPinId: "y" }, { id: "4", sourceNodeId: "join", sourcePinId: "xyz", targetNodeId: output.id, targetPinId: "baseColor" }); }
  else if (kind !== "flat") { doc.nodes.push({ id: "map", type: "shading.normalMap", position: at, properties: { "default:packed": TILT[kind] } }); doc.edges.push({ id: "1", sourceNodeId: "map", sourcePinId: "normal", targetNodeId: output.id, targetPinId: "normal" }); }
  return doc as unknown as Record<string, unknown>;
}

const FACE: [number, number, number, number] = [0, 1, 0, 0]; // half a turn about Y: an imported model's front (+Z) to the camera at -Z
const HALF = Math.SQRT1_2, FOV = 0.5, DISTANCE = 2000, VIEW_H = 2 * DISTANCE * Math.tan(FOV / 2);
type Item = { key: string; row: "T" | "B"; x: number; y: number; build: (pass: "lit" | "uv") => SerializedActor[] };

function items(models: Record<string, string>): Item[] {
  const list: Item[] = []; const add = (key: string, build: (row: "T" | "B", x: number, y: number, pass: "lit" | "uv", actorId: string) => SerializedActor[]) => {
    const n = list.length / 2, x = -480 + (n % 8) * 137, top = n < 8 ? 380 : 40;
    for (const row of ["T", "B"] as const) { const y = top - (row === "B" ? 140 : 0); list.push({ key, row, x, y, build: (pass) => build(row, x, y, pass, `${key}-${row}`) }); } };
  const mesh = (kind: string, options: { rotation?: [number, number, number, number]; scale?: V3; twoSided?: boolean } = {}) => (row: "T" | "B", x: number, y: number, pass: "lit" | "uv", actorId: string) => {
    const c = createMeshComponent(`${actorId}-mesh`, kind); const s = options.twoSided ? "2" : ""; c.properties.materialGuid = MATS[pass === "uv" ? `uv${s}` : `${row}${s}`]!.guid;
    return [createActor(actorId, actorId, { transform: { position: [x, y, 0], rotation: options.rotation ?? [0, 0, 0, 1], scale: options.scale ?? [1, 1, 1] }, components: [c] })]; };
  const model = (kind: string, own: boolean, options: { rotation?: [number, number, number, number]; scale?: V3; twoSided?: boolean } = {}) => (row: "T" | "B", x: number, y: number, pass: "lit" | "uv", actorId: string) => {
    const c = createMeshComponent(`${actorId}-mesh`, "model"); const s = options.twoSided ? "2" : ""; c.properties.assetGuid = models[`${kind}${row}`]!; c.properties.materialGuid = pass === "uv" ? MATS[`uv${s}`]!.guid : own ? null : MATS[`${row}${s}`]!.guid;
    return [createActor(actorId, actorId, { transform: { position: [x, y, 0], rotation: options.rotation ?? FACE, scale: options.scale ?? [1, 1, 1] }, components: [c] })]; };
  add("plane", mesh("plane")); add("box", mesh("box")); add("sphere", mesh("sphere"));
  add("tangents", model("tangents", false)); add("noTangents", model("none", false)); add("mirroredUv", model("mirrored", false));
  add("decal", (row, x, y, pass, actorId) => { const wall = createMeshComponent(`${actorId}-wall`, "plane"); wall.properties.materialGuid = MATS.flat!.guid;
    return [createActor(`${actorId}-wall`, `${actorId}-wall`, { transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [wall] }),
      createActor(actorId, actorId, { transform: { position: [x, y, 0], rotation: [-HALF, 0, 0, HALF], scale: [1, 1, 1] }, components: [{ id: `${actorId}-d`, classId: "DecalComponent", parentId: null, properties: { enabled: true, materialGuid: MATS[pass === "uv" ? "decalUv" : `decal${row}`]!.guid, tint: [1, 1, 1], opacity: 1, size: [96, 50, 96], fadeAngle: 180, sortOrder: 0, cullDistance: 0 } }] })]; });
  add("turnedTangents", model("turned", false));
  add("tangents, own material", model("tangents", true)); add("noTangents, own material", model("none", true)); add("mirroredUv, own material", model("mirrored", true)); add("turnedTangents, own material", model("turned", true));
  add("plane, scale -1", mesh("plane", { scale: [-1, 1, 1] })); add("tangents, scale -1", model("tangents", false, { scale: [-1, 1, 1] }));
  add("plane, back", mesh("plane", { rotation: FACE, twoSided: true })); add("tangents, back", model("tangents", false, { rotation: [0, 0, 0, 1], twoSided: true }));
  return list;
}

function light(from: V3): SerializedActor {
  const source = createDefaultScene("3d").actors.find((actor) => actor.components.some((c) => c.classId === "LightComponent"))!;
  const actor = structuredClone(source); actor.id = "the-light"; actor.transform = { position: [0, 0, 0], rotation: lookAtRotation(from, [0, 0, 0]), scale: [1, 1, 1] };
  actor.components = actor.components.filter((c) => c.classId === "LightComponent"); actor.components[0]!.properties = { ...actor.components[0]!.properties, castShadows: false, color: [1, 1, 1] }; return actor;
}
function sceneOf(actors: SerializedActor[], from: V3, distance = DISTANCE): SerializedScene {
  const scene = createDefaultScene("3d"); scene.settings.grid.showGrid = false; scene.settings.environmentColor = [0, 0, 0]; scene.settings.environmentSource = "none"; if ("fog" in scene.settings) (scene.settings.fog as unknown as { enabled: boolean }).enabled = false;
  const camera = structuredClone(scene.actors.find((actor) => actor.components.some((c) => c.classId === "CameraComponent"))!); camera.transform = { position: [0, 0, -distance], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  camera.components.find((c) => c.classId === "CameraComponent")!.properties.fieldOfView = (FOV * 180) / Math.PI; scene.actors = [camera, light(from), ...actors]; return scene;
}
const view = (page: Page, distance = DISTANCE) => page.evaluate(([d, fov]) => (globalThis as unknown as { __hapticViewportTest: { setShadowCaptureView: (p: number[], t: number[], f: number) => void } }).__hapticViewportTest.setShadowCaptureView([0, 0, -d!], [0, 0, 0], fov!), [distance, FOV]);
type Px = { width: number; height: number; data: Buffer };
async function decode(page: Page, shot: Buffer): Promise<Px> {
  const r = await page.evaluate(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d")!; g.drawImage(i, 0, 0); const px = g.getImageData(0, 0, c.width, c.height).data; let s = ""; for (let k = 0; k < px.length; k += 32768) s += String.fromCharCode(...px.subarray(k, k + 32768)); return { width: c.width, height: c.height, data: btoa(s) }; }, shot.toString("base64"));
  return { width: r.width, height: r.height, data: Buffer.from(r.data, "base64") };
}
/** Mean RGB of the patch around a world point on the plane z = 0 seen from the front. */
function patch(px: Px, x: number, y: number, half = 5, viewH = VIEW_H): V3 {
  const scale = px.height / viewH, cx = px.width / 2 + x * scale, cy = px.height / 2 - y * scale; const sum = [0, 0, 0]; let n = 0;
  for (let j = Math.round(cy - half); j <= cy + half; j++) for (let i = Math.round(cx - half); i <= cx + half; i++) { const k = (j * px.width + i) * 4; for (let c = 0; c < 3; c++) sum[c]! += px.data[k + c]!; n++; }
  return sum.map((v) => Math.round((v / n) * 10) / 10) as V3;
}
const grey = (rgb: V3) => Math.round(((rgb[0] + rgb[1] + rgb[2]) / 3) * 10) / 10;
const shoot = async (canvas: Locator, file: string) => { const shot = await canvas.screenshot(); writeFileSync(`${OUT}/${file}.png`, shot); return shot; };

test("constants", async ({ page }) => {
  test.setTimeout(900_000);
  const files = await minimalProjectFiles();
  for (const [name, { guid }] of Object.entries(MATS)) files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({ guid, type: "Material", name, version: versions.currentVersion("Material"), payload: material(name) }, { dependencies: [] }));
  await answerIdentity(page);
  await openMinimalTestProject(page, files); await openContentBrowser(page);
  const names: string[] = [];
  for (const kind of ["tangents", "none", "mirrored", "turned"] as const) for (const row of ["T", "B"] as const) {
    names.push(`${kind}${row}`); await page.getByTestId("content-browser-import-input").setInputFiles({ name: `${kind}${row}.glb`, mimeType: "model/gltf-binary", buffer: Buffer.from(quad(kind, TILT[row])) });
    await expect(page.locator(`[data-asset-path="assets/${kind}${row}.hasset"]`)).toBeVisible({ timeout: 60_000 }); await expect(page.getByTestId("importing-overlay")).toHaveCount(0); }
  const models: Record<string, string> = {}; for (const name of names) models[name] = await guidForPath(page, `assets/${name}.hasset`);
  await openMainScene(page);
  const all = items(models), sphere = createMeshComponent("ref-mesh", "sphere"); sphere.properties.materialGuid = MATS.flat!.guid;
  const reference = createActor("ref", "ref", { transform: { position: [0, -320, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }, components: [sphere] });
  const canvas = page.getByTestId("viewport-canvas"); const result: Record<string, unknown> = {};
  const settle = async () => { await waitForSceneViewportReady(page); await view(page); await page.waitForTimeout(2500); };
  // Where U and V run on screen.
  await setPreviewScene(page, sceneOf([reference, ...all.flatMap((item) => item.build("uv"))], [0, 0, -1])); await settle(); await page.waitForTimeout(2000);
  const uvPx = await decode(page, await shoot(canvas, "viewport-uv")); const axes: Record<string, unknown> = {};
  for (const item of all) { const at = (dx: number, dy: number) => patch(uvPx, item.x + dx, item.y + dy, 3); const r = at(22, 0), l = at(-22, 0), u = at(0, 22), d = at(0, -22);
    axes[`${item.key} ${item.row}`] = { U: Math.abs(r[0] - l[0]) > Math.abs(u[0] - d[0]) ? (r[0] > l[0] ? "right" : "left") : u[0] > d[0] ? "up" : "down", V: Math.abs(r[1] - l[1]) > Math.abs(u[1] - d[1]) ? (r[1] > l[1] ? "right" : "left") : u[1] > d[1] ? "up" : "down", raw: { r, l, u, d } }; }
  result.axes = axes;
  const readings: Record<string, Record<string, Record<string, number>>> = {}; const lights: Record<string, V3> = { right: [1, 0, -1], left: [-1, 0, -1], up: [0, 1, -1], down: [0, -1, -1] };
  const read = (px: Px, where: string, from: string) => { const s = (dx: number, dy: number) => grey(patch(px, dx, -320 + dy, 3)); (result[`reference ${where}`] ??= {} as Record<string, unknown>); (result[`reference ${where}`] as Record<string, unknown>)[from] = { right: s(70, 0), left: s(-70, 0), up: s(0, 70), down: s(0, -70) };
    for (const item of all) ((readings[where] ??= {})[`${item.key} ${item.row}`] ??= {})[from] = grey(patch(px, item.x, item.y)); };
  for (const [name, from] of Object.entries(lights)) {
    await setPreviewScene(page, sceneOf([reference, ...all.flatMap((item) => item.build("lit"))], from)); await settle(); if (name === "right") await page.waitForTimeout(3000);
    read(await decode(page, await shoot(canvas, `viewport-light-${name}`)), "viewport", name);
    await clickPlayAndWaitForOverlay(page); await waitForPlayLoaded(page); await page.waitForTimeout(2500);
    read(await decode(page, await shoot(page.getByTestId("play-canvas"), `play-light-${name}`)), "play", name);
    await page.getByRole("button", { name: /^Stop/ }).first().click(); await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
  }
  result.readings = readings; writeFileSync(`${OUT}/constants.json`, JSON.stringify(result, null, 1));
  for (const [where, rows] of Object.entries(readings)) for (const [name, by] of Object.entries(rows)) console.log(where.padEnd(9), name.padEnd(24), JSON.stringify(by));
});
