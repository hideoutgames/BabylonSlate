import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, MAIN_SCENE_FILE,
  type SerializedActor, type SerializedGraph, type SerializedScene,
} from "../packages/core/src/index.ts";
import { collectAssetDependencyMetadata } from "../packages/assets/src/asset-dependencies";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { encodeHasset } from "../packages/assets/src/hasset";
import { importByExtension } from "../packages/assets/src/importers";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { colourAt, layerPoint } from "./canvas-pixels";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const id = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;
const START_GUID = id("01");
const HALL_GUID = id("d1");
const YARD_GUID = id("d2");
const OVERLAY_GUID = id("d3");
const KEEPER_GUID = id("d4");
const PLAIN_MATERIAL_GUID = id("d5");
const BANNER_TEXTURE_GUID = id("d6");
const BANNER_MATERIAL_GUID = id("d7");
/** Textures only the Hall uses, each in a Material of its own. */
const HALL_ONLY = ["Wall", "Floor", "Roof", "Door"].map((name, index) => ({ name, texture: id(`e${index}`), material: id(`f${index}`) }));

type Rgb = [number, number, number];
const YELLOW: Rgb = [255, 255, 0];
const GREEN: Rgb = [0, 255, 0];
const RED: Rgb = [255, 0, 0];
const BLUE: Rgb = [0, 0, 255];
/** Each channel is on or off in every colour here, so half way tells them apart whatever the output transform does. */
const shows = (seen: readonly number[], colour: Rgb) => seen.slice(0, 3).every((value, channel) => (value > 128) === (colour[channel]! > 128));

const node = (nodeId: string, type: string, data: Record<string, unknown> = {}, x = 0, y = 0) => ({ id: nodeId, type, data, position: { x, y } });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });

/** Any key changes to another Scene, which loads only then: preloaded, it would belong to the Scene before it too. */
const onKeyGoTo = {
  nodes: (sceneGuid: string) => [node("key", "input.onAnyKeyPressed", {}, 0, 500), node("go", "scene.change", { "default:scene": sceneGuid, preloadScene: false }, 300, 500)],
  edges: [edge("key", "execOut", "go", "execIn")],
};

const meshProperty = (variableName: string, propertyKey: string, extra: Record<string, unknown>) => ({
  variableName, variableId: `engine:MeshComponent:var:${propertyKey}`, propertyKey, scope: "member", classId: "MeshComponent", ...extra,
});
/**
 * The Keeper switches its box's Cast Shadows each tick, which has the renderer build the box anew and look its Material
 * up again among the sources the game holds. A mesh left alone keeps the Material it once got, and with it the Texture,
 * and so would hide that its sources had gone.
 */
const KEEPER_GRAPH = {
  nodes: [
    node("tick", "flow.event.tick"),
    node("own-mesh", "component.get", { "default:classId": "MeshComponent" }, 0, 200),
    node("casts", "variables.get", meshProperty("Cast Shadows", "castShadows", { typeId: "bool" }), 250, 200),
    node("not", "boolean.not", {}, 500, 200),
    node("switch", "variables.set", meshProperty("Cast Shadows", "castShadows", { typeId: "bool" }), 750),
  ],
  edges: [
    edge("tick", "execOut", "switch", "execIn"), edge("own-mesh", "out", "casts", "target"), edge("casts", "value", "not", "in"),
    edge("own-mesh", "out", "switch", "target"), edge("not", "out", "switch", "value"),
  ],
};

/** A PNG of one solid colour, drawn by the page. */
async function solidPng(page: Page, size: number, colour: Rgb): Promise<Uint8Array> {
  return new Uint8Array(await page.evaluate(async ({ size, colour }) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d")!;
    context.fillStyle = `rgb(${colour.join(",")})`;
    context.fillRect(0, 0, size, size);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!)));
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, { size, colour }));
}

/**
 * Three Scenes, each over a background of one colour. A key takes the game from Start to the Hall and on to the Yard:
 * - Start (black), whose script creates the Overlay, a Scene Layer of no Scene, which stays through every Change Scene.
 *   Its one actor, a Keeper, shows a box with a plain yellow Material;
 * - the Hall (red), whose script gives the Keeper's box the Banner Material with its green Texture. The Hall alone
 *   requires both; it also has a Model and four Textures that nothing else uses;
 * - the Yard (blue), which requires no asset.
 */
async function keeperProject(page: Page): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const document = (type: string, guid: string, name: string, payload: unknown) =>
    ({ guid, type, name, version: versions.currentVersion(type), payload: payload as Record<string, unknown> });

  const texture = async (guid: string, name: string, size: number, colour: Rgb) => {
    const payload = { width: size, height: size, usage: "albedo", downsample: 1 };
    files.set(`assets/${name}.hasset`, await encodeAssetDocument({ guid, type: "Texture", name, version: 1, payload },
      { headerPayload: payload, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: await solidPng(page, size, colour) }] }));
  };
  const material = async (guid: string, name: string, source: Rgb | string) => {
    const doc = createDefaultMaterialDocument(name);
    doc.shadingModel = "unlit";
    if (typeof source === "string") {
      doc.nodes = [doc.nodes.find((entry) => entry.type === "output.surface")!,
        { id: "texture", type: "param.texture", position: { x: -700, y: 0 }, properties: { textureGuid: source, name: "Texture" } },
        { id: "sample", type: "texture.sample", position: { x: -350, y: 0 }, properties: {} }];
      doc.edges = [
        { id: "texture-sample", sourceNodeId: "texture", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
        { id: "sample-output", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
      ];
    } else doc.nodes[0]!.properties.value = source.map((channel) => channel / 255);
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument(document("Material", guid, name, doc),
      { dependencies: typeof source === "string" ? [source] : [] }));
  };
  await material(PLAIN_MATERIAL_GUID, "Plain", YELLOW);
  await texture(BANNER_TEXTURE_GUID, "BannerTexture", 256, GREEN);
  await material(BANNER_MATERIAL_GUID, "Banner", BANNER_TEXTURE_GUID);
  for (const only of HALL_ONLY) {
    await texture(only.texture, `${only.name}Texture`, 512, [255, 255, 255]);
    await material(only.material, only.name, only.texture);
  }
  // One of the engine's own Models, with whatever its import makes for it.
  const imported = await importByExtension("Rocks.glb", new Uint8Array(readFileSync("engine-content/kenney-assets/Holiday Pack/rocks-medium.glb")),
    { fileName: "Rocks.glb", existingGuids: new Set() });
  const model = imported.find((asset) => asset.type === "Model")!;
  for (const [index, asset] of imported.entries()) {
    files.set(`assets/Rocks${asset === model ? "" : index}.hasset`, await encodeHasset({
      header: { ...asset, ...collectAssetDependencyMetadata(asset.type, asset.payload), engineVersion: "0.0.0", mode: "thin" }, chunks: asset.chunks,
    }));
  }

  const keeperMesh = createMeshComponent("keeper-mesh", "box");
  keeperMesh.properties = { ...keeperMesh.properties, materialGuid: PLAIN_MATERIAL_GUID };
  files.set("assets/Keeper.class.hasset", await encodeAssetDocument(
    document("Class", KEEPER_GUID, "Keeper", { ...KEEPER_GRAPH, members: [], components: [keeperMesh] }),
    { parentClass: "SceneLayerActor", dependencies: [PLAIN_MATERIAL_GUID] }));
  const overlay = createDefaultSceneLayer();
  overlay.name = "Overlay";
  overlay.settings.canvas = { ...overlay.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  overlay.actors = [createActor("keeper", "Keeper", {
    classId: "Keeper", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 4, 4] },
    components: [{ ...keeperMesh, id: "placed-mesh", sourceId: "keeper-mesh" }],
  })];
  files.set("assets/Overlay.scenelayer.hasset", await encodeAssetDocument(document("SceneLayer", OVERLAY_GUID, "Overlay", overlay),
    { dependencies: [KEEPER_GUID, PLAIN_MATERIAL_GUID] }));

  const scene = async (path: string, guid: string, name: string, background: Rgb, content: { actors?: SerializedActor[]; script?: SerializedGraph; dependencies?: string[] } = {}) => {
    const authored: SerializedScene = createDefaultScene();
    authored.settings.environmentSource = "none";
    authored.settings.environmentColor = background.map((channel) => channel / 255) as Rgb;
    authored.settings.grid.showGrid = false;
    authored.settings.shadowOverrides = { enabled: false };
    authored.actors = [...authored.actors.filter((actor) => actor.id === authored.settings.defaultCameraActorId), ...content.actors ?? []];
    files.set(path, await encodeAssetDocument(document("Scene", guid, name, { ...authored, ...(content.script ? { script: content.script } : {}) }),
      { dependencies: content.dependencies ?? [] }));
  };
  await scene(MAIN_SCENE_FILE, START_GUID, "Main", [0, 0, 0], {
    script: {
      nodes: [node("begin", "flow.event.beginPlay"), node("create", "scene-layer.create", { "default:asset": OVERLAY_GUID, "default:zOrder": 5 }, 300),
        ...onKeyGoTo.nodes(HALL_GUID)],
      edges: [edge("begin", "execOut", "create", "execIn"), ...onKeyGoTo.edges],
    },
    dependencies: [OVERLAY_GUID, HALL_GUID],
  });
  const placed = (name: string, x: number, properties: Record<string, unknown>) => {
    const mesh = createMeshComponent(`${name}-mesh`, "box");
    mesh.properties = { ...mesh.properties, ...properties };
    return createActor(name, name, { transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [0.2, 0.2, 0.2] }, components: [mesh] });
  };
  await scene("assets/Hall.scene.hasset", HALL_GUID, "Hall", RED, {
    actors: [
      placed("banner", -150, { materialGuid: BANNER_MATERIAL_GUID }),
      ...HALL_ONLY.map((only, index) => placed(only.name, index * 60 - 90, { materialGuid: only.material })),
      placed("rocks", 150, { meshKind: "model", assetGuid: model.guid }),
    ],
    // Sets the property alone, which loads nothing ahead: only the command to the renderer holds the Material's assets.
    script: {
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("keeper", "actor.getOfClass", { "default:classId": "Keeper" }, 0, 200),
        node("mesh", "component.get", { "default:classId": "MeshComponent" }, 250, 200),
        node("give", "variables.set", meshProperty("Material", "materialGuid", { typeId: "asset", typeClassId: "Material", "default:value": BANNER_MATERIAL_GUID }), 500),
        ...onKeyGoTo.nodes(YARD_GUID),
      ],
      edges: [...onKeyGoTo.edges, edge("begin", "execOut", "give", "execIn"), edge("keeper", "out", "mesh", "actor"), edge("mesh", "out", "give", "target")],
    },
    dependencies: [KEEPER_GUID, BANNER_MATERIAL_GUID, ...HALL_ONLY.map((only) => only.material), model.guid, YARD_GUID],
  });
  await scene("assets/Yard.scene.hasset", YARD_GUID, "Yard", BLUE);
  return files;
}

/** The middle of the Keeper's box, and a corner of the screen that shows the Scene's background alone. */
const KEEPER_AT = layerPoint(0, 0);
const BACKGROUND_AT = layerPoint(-1400, 700);
/** Points over the Keeper's box, 600 layer pixels wide. */
const KEEPER_POINTS = [-200, 0, 200].flatMap((x) => [-200, 0, 200].map((y) => layerPoint(x, y)));

/** Consecutive frames that showed the same: each of the Keeper's points, the and the background. */
interface Shown { keeper: number[][]; background: number[]; frames: number }
type SamplingWindow = typeof globalThis & { __keeperSampling?: { runs: Shown[]; stop: boolean } };

/** Reads the game's picture after every animation frame from here on. */
async function startSampling(canvas: Locator): Promise<void> {
  await canvas.evaluate((element: HTMLCanvasElement, { points, background }) => {
    const sampling: { runs: Shown[]; stop: boolean } = { runs: [], stop: false };
    (globalThis as SamplingWindow).__keeperSampling = sampling;
    const copy = document.createElement("canvas");
    const context = copy.getContext("2d", { willReadFrequently: true })!;
    const frame = () => {
      if (sampling.stop) return;
      requestAnimationFrame(frame);
      if (copy.width !== element.width || copy.height !== element.height) { copy.width = element.width; copy.height = element.height; }
      context.clearRect(0, 0, copy.width, copy.height);
      context.drawImage(element, 0, 0);
      const read = ({ x, y }: { x: number; y: number }) => [...context.getImageData(Math.floor(x * copy.width), Math.floor(y * copy.height), 1, 1).data];
      const seen = { keeper: points.map(read), background: read(background) };
      const last = sampling.runs.at(-1);
      if (last && JSON.stringify([last.keeper, last.background]) === JSON.stringify([seen.keeper, seen.background])) last.frames += 1;
      else sampling.runs.push({ ...seen, frames: 1 });
    };
    requestAnimationFrame(frame);
  }, { points: KEEPER_POINTS, background: BACKGROUND_AT });
}

/** What the game's renderer holds for the game, by the hook each host's test build has. */
interface Held { textures: number; models: number; materials: number }
const held = (canvas: Locator, host: "Play" | "a Preview Build") => canvas.evaluate((_canvas, name) =>
  (globalThis as unknown as Record<string, { rendering(): { sources: Held } | null }>)[name]!.rendering()!.sources, host === "Play" ? "__hapticPlayTest" : "__hapticPlayerTest");
const frameCount = (runs: readonly Shown[]) => runs.reduce((sum, run) => sum + run.frames, 0);

const sampled = (canvas: Locator) => canvas.evaluate(() => (globalThis as SamplingWindow).__keeperSampling!.runs);

for (const host of ["Play", "a Preview Build"] as const) {
  // Each Scene's background says which one is on screen; the Keeper's colour says what its Material samples.
  test(`${host} keeps showing the Texture an actor took from a Scene while and after the game leaves that Scene`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error" && /\[player\]|Scene loading failed|Unable to compile|CONTEXT_LOST/i.test(message.text())) errors.push(message.text()); });
    await openMinimalTestProject(page, await keeperProject(page));
    await openMainScene(page);
    let canvas: Locator;
    if (host === "Play") {
      await clickPlayAndWaitForOverlay(page);
      await waitForPlayLoaded(page);
      canvas = page.getByTestId("play-canvas");
    } else {
      await page.getByTestId("debug-menu").click();
      await page.getByTestId("preview-build-toggle").click();
      await page.getByTestId("play-preview").click();
      await waitForPreviewBuildBoot(page);
      canvas = page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-canvas");
    }
    const showing = async () => {
      const [keeper, background] = [await colourAt(canvas, KEEPER_AT), await colourAt(canvas, BACKGROUND_AT)];
      return { keeper: ([["yellow", YELLOW], ["green", GREEN]] as const).find(([, colour]) => shows(keeper, colour))?.[0] ?? String(keeper),
        background: ([["black", [0, 0, 0]], ["red", RED], ["blue", BLUE]] as const).find(([, colour]) => shows(background, colour as Rgb))?.[0] ?? String(background) };
    };
    const frames = { timeout: 60_000 };
    await expect.poll(showing, frames).toEqual({ keeper: "yellow", background: "black" });

    await canvas.press("Enter");
    await expect.poll(showing, frames).toEqual({ keeper: "green", background: "red" });
    // The Hall's own beside the Keeper's plain Material: the Banner, four Textures with their Materials, and the Model.
    const inHall = await held(canvas, host);
    expect(inHall.textures).toBeGreaterThanOrEqual(5);
    expect(inHall.models).toBe(1);
    expect(inHall.materials).toBeGreaterThanOrEqual(6);

    await startSampling(canvas);
    await expect.poll(async () => frameCount(await sampled(canvas)), frames).toBeGreaterThan(10);
    await canvas.press("Enter");
    // The renderer lets go of what the Hall alone used, all but the Banner the actor still shows and its own plain
    // Material, and goes on drawing without it.
    await expect.poll(() => held(canvas, host), { timeout: 30_000 }).toEqual({ textures: 1, models: 0, materials: 2 });
    const before = frameCount(await sampled(canvas));
    await expect.poll(async () => frameCount(await sampled(canvas)), frames).toBeGreaterThan(before + 20);

    const runs = await sampled(canvas);
    expect(runs.filter((run) => !run.keeper.every((seen) => shows(seen, GREEN))), "frames in which the actor did not show its Texture").toEqual([]);
    // The samples cover the change: the Hall's frames, then the Yard's, and nothing else.
    expect(runs.map((run) => shows(run.background, RED) ? "Hall" : shows(run.background, BLUE) ? "Yard" : String(run.background))
      .filter((name, index, all) => name !== all[index - 1])).toEqual(["Hall", "Yard"]);
    expect(errors).toEqual([]);
  });
}
