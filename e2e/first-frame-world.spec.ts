import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, createSceneStreamingActor, MAIN_SCENE_FILE, normalizeRenderSettings, PROJECT_FILE,
  type SerializedGraph,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { exportGame } from "../packages/exporter/src/index";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { compileGraph } from "../packages/scripting/src/compile";
import { createDefaultNodeRegistry } from "../packages/scripting-nodes/src/index";
import { layerPoint } from "./canvas-pixels";
import { serveExportFiles } from "./export-static-server";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";

/**
 * What a player sees as a Scene's load ends, read from the game's canvas after every animation frame. The world's box
 * fills the middle of the picture; the Scene's HUD and the loading screen show a box of their own in its upper corners.
 */
const guid = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;
/** The minimal project's own Scene, which the game starts with. */
const FIRST = guid("01");
const [LEVEL, GAME, HUD, COVER, ROOM, LOADER] = [guid("c0"), guid("c1"), guid("c2"), guid("c3"), guid("c4"), guid("c5")];
/** Materials of the room a blocking load streams in, each with a program of its own. */
const ROOM_MATERIALS = Array.from({ length: 8 }, (_, index) => guid(`e${index}`));
const MATERIALS = {
  world: { guid: guid("d1"), colour: [0, 1, 0] },
  hud: { guid: guid("d2"), colour: [1, 0, 0] },
  cover: { guid: guid("d3"), colour: [1, 1, 0] },
};
const AT = { world: layerPoint(0, 0), hud: layerPoint(-1200, 600), cover: layerPoint(1200, 600) };

interface GameAsset { path: string; type: string; guid: string; name: string; payload: object; dependencies?: string[]; parentClass?: string }

/**
 * The loading screen a game shows: none, its Game Instance's while it changes to the level, or that one while an actor of
 * the level also streams a room in with a blocking load in Begin Play, or while Auto Load brings the room that holds the
 * level's whole world before the level begins.
 */
type LoadingScreen = "none" | "change" | "blockingLoad" | "autoLoad";

const box = (name: string, materialGuid: string) => {
  const mesh = createMeshComponent(`${name}-mesh`, "box");
  mesh.properties = { ...mesh.properties, materialGuid };
  return mesh;
};

function material(name: keyof typeof MATERIALS): GameAsset {
  const payload = createDefaultMaterialDocument(name);
  payload.shadingModel = "unlit";
  payload.nodes[0]!.properties.value = MATERIALS[name].colour;
  return { path: `assets/${name}.material.hasset`, type: "Material", guid: MATERIALS[name].guid, name, payload };
}

function layer(name: "hud" | "cover", layerGuid: string, x: number): GameAsset {
  const payload = createDefaultSceneLayer();
  payload.name = name;
  payload.settings.canvas = { ...payload.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  payload.actors = [createActor(name, name, {
    classId: "SceneLayerActor", transform: { position: [x, 600, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }, components: [box(name, MATERIALS[name].guid)],
  })];
  return { path: `assets/${name}.scenelayer.hasset`, type: "SceneLayer", guid: layerGuid, name, payload, dependencies: [MATERIALS[name].guid] };
}

/** A Scene that is blue but for its world's green box and its HUD, or, `empty`, blue alone. */
function scene(path: string, sceneGuid: string, name: string, empty: boolean): GameAsset {
  const payload = createDefaultScene();
  Object.assign(payload.settings, { environmentSource: "none", environmentColor: [0, 0, 1], shadowOverrides: { enabled: false } });
  payload.settings.grid.showGrid = false;
  payload.actors = payload.actors.filter((actor) => actor.id === payload.settings.defaultCameraActorId);
  payload.actors[0]!.transform.position = [0, 0, -1000];
  payload.actors[0]!.transform.rotation = [0, 0, 0, 1];
  if (!empty) {
    payload.actors.push(createActor("box", "Box", { transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }, components: [box("world", MATERIALS.world.guid)] }));
    payload.settings.sceneLayers = [{ assetGuid: HUD, zOrder: 1, enabled: true }];
  }
  return { path, type: "Scene", guid: sceneGuid, name, payload, dependencies: empty ? [] : [HUD, MATERIALS.world.guid] };
}

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, data, position: { x: 0, y: 0 } });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
const layerVariable = { variableName: "Cover", variableId: "cover", scope: "member", implicitSelf: true, typeId: "object", typeClassId: "SceneLayer" };
const layerMember = { id: "cover", kind: "variable", name: "Cover", typeId: "object", typeClassId: "SceneLayer" } as const;

/**
 * A Game Instance that shows a loading screen while the level loads: once the empty first Scene has loaded it creates the
 * loading screen, which the node waits for, and changes to the level; once that has loaded it removes the loading screen.
 */
function loadingScreenGraph(): SerializedGraph {
  return {
    nodes: [
      node("finish", "flow.event.sceneFinishLoading"), node("shown", "flow.branch"), node("valid", "actor.isValid"), node("cover", "variables.get", layerVariable),
      node("hide", "scene-layer.remove"),
      node("show", "scene-layer.create", { "default:asset": COVER, "default:zOrder": 9 }), node("keep", "variables.set", layerVariable),
      node("change", "scene.change", { "default:scene": LEVEL }),
    ],
    edges: [
      edge("finish", "execOut", "shown", "execIn"), edge("cover", "value", "valid", "target"), edge("valid", "out", "shown", "condition"),
      edge("shown", "true", "hide", "execIn"), edge("cover", "value", "hide", "layer"),
      edge("shown", "false", "show", "execIn"), edge("show", "execOut", "keep", "execIn"), edge("show", "out", "keep", "value"),
      edge("keep", "execOut", "change", "execIn"),
    ],
    members: [layerMember],
  };
}

/** Streams the actor's own Scene in with Load Scene (Blocking) in Begin Play. */
const blockingLoadGraph = (): SerializedGraph => ({
  nodes: [node("begin", "flow.event.beginPlay"), node("load", "sceneStreaming.loadSceneBlocking"), node("self", "actor.getSelf")],
  edges: [edge("begin", "execOut", "load", "execIn"), edge("self", "out", "load", "target")],
});

/** Gives the level an actor that streams a room in, which stands behind the camera. */
function withBlockingLoad(level: GameAsset): GameAsset[] {
  const room = scene("assets/Room.scene.hasset", ROOM, "Room", true);
  const loader = createSceneStreamingActor("loader", ROOM, "Room");
  loader.classId = "Loader";
  (level.payload as ReturnType<typeof createDefaultScene>).actors.push(loader);
  (room.payload as ReturnType<typeof createDefaultScene>).actors = ROOM_MATERIALS.map((materialGuid, index) => createActor(`room-${index}`, `Room ${index}`, {
    transform: { position: [index * 200, 0, -4000], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [box(`room-${index}`, materialGuid)],
  }));
  return [
    { ...level, dependencies: [...level.dependencies!, ROOM, LOADER] }, { ...room, dependencies: ROOM_MATERIALS },
    { path: "assets/Loader.class.hasset", type: "Class", guid: LOADER, name: "Loader", payload: blockingLoadGraph(), parentClass: "SceneStreamingActor" },
    ...ROOM_MATERIALS.map((materialGuid, index) => {
      const payload = createDefaultMaterialDocument(`Room ${index}`);
      // A longer chain of Multiply for each: no two share a program.
      const color = payload.edges.find((wire) => wire.targetPinId === "baseColor")!;
      for (let step = 0; step <= index; step++) {
        const id = `step-${step}`;
        payload.nodes.push({ id, type: "math.multiply", position: { x: 0, y: 0 }, properties: {} });
        const from = step ? { sourceNodeId: `step-${step - 1}`, sourcePinId: "out" } : { sourceNodeId: color.sourceNodeId, sourcePinId: color.sourcePinId };
        for (const pin of ["a", "b"]) payload.edges.push({ id: `${id}-${pin}`, ...from, targetNodeId: id, targetPinId: pin });
      }
      Object.assign(color, { sourceNodeId: `step-${index}`, sourcePinId: "out" });
      return { path: `assets/room${index}.material.hasset`, type: "Material", guid: materialGuid, name: `Room ${index}`, payload };
    }),
  ];
}

/** Takes the level's box into a room of its own, which a Scene Streaming actor with Auto Load brings. */
function withAutoLoad(level: GameAsset): GameAsset[] {
  const payload = level.payload as ReturnType<typeof createDefaultScene>, room = scene("assets/Room.scene.hasset", ROOM, "Room", true);
  const box = payload.actors.pop()!, streaming = createSceneStreamingActor("room", ROOM, "Room");
  Object.assign(streaming.components[0]!.properties, { autoLoad: true });
  (room.payload as typeof payload).actors = [box];
  payload.actors.push(streaming);
  return [{ ...level, dependencies: [...level.dependencies!, ROOM] }, { ...room, dependencies: [MATERIALS.world.guid] }];
}

function gameAssets(loadingScreen: LoadingScreen): GameAsset[] {
  const shared = [material("world"), material("hud"), layer("hud", HUD, -1200)];
  if (loadingScreen === "none") return [...shared, scene(MAIN_SCENE_FILE, FIRST, "Main", false)];
  const level = scene("assets/Level.scene.hasset", LEVEL, "Level", false);
  return [...shared, material("cover"), layer("cover", COVER, 1200), scene(MAIN_SCENE_FILE, FIRST, "Main", true),
    ...(loadingScreen === "blockingLoad" ? withBlockingLoad(level) : loadingScreen === "autoLoad" ? withAutoLoad(level) : [level]),
    { path: "assets/Game.class.hasset", type: "Class", guid: GAME, name: "Game", payload: loadingScreenGraph(), dependencies: [COVER, LEVEL], parentClass: "GameInstance" }];
}

async function projectFiles(loadingScreen: LoadingScreen): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  for (const { path, payload, dependencies, parentClass, ...asset } of gameAssets(loadingScreen))
    files.set(path, await encodeAssetDocument({ ...asset, version: versions.currentVersion(asset.type), payload: { ...payload } }, { dependencies, parentClass }));
  if (loadingScreen !== "none") {
    const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
    project.settings.gameInstanceClass = "Game";
    files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  }
  return files;
}

async function exportedFiles(loadingScreen: LoadingScreen, baseURL: string | undefined): Promise<Map<string, Uint8Array>> {
  const registry = createDefaultNodeRegistry(), assets = gameAssets(loadingScreen);
  const scripts = assets.filter(({ type }) => type === "Class").map(({ guid: assetGuid, name, payload, parentClass }) => {
    const graph = payload as SerializedGraph;
    return { ...compileGraph({
      id: "event-graph", kind: "event",
      nodes: graph.nodes.map(({ id, type, position, data = {} }) => ({ id, typeId: type, position, properties: data, pins: registry.get(type)!.pins(data) })),
      edges: graph.edges.map((edge) => ({ id: edge.id, sourceNodeId: edge.source, sourcePinId: edge.sourceHandle!, targetNodeId: edge.target, targetPinId: edge.targetHandle! })),
    }, { registry, assetGuid }), assetGuid, classId: name, parentClassId: parentClass };
  });
  const artifact = await exportGame({
    platform: "web", bundleDebugger: false, startupSceneGuid: FIRST, physicsWorld: "3d", renderSettings: normalizeRenderSettings({}),
    ...(loadingScreen !== "none" ? { gameInstanceClass: "Game" } : {}),
    scripts,
    assets: assets.map(({ type, guid: assetGuid, name, payload, dependencies }) =>
      ({ guid: assetGuid, type, name, sceneGuid: FIRST, encoding: "json" as const, bytes: new TextEncoder().encode(JSON.stringify(payload)), dependencies })),
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!artifact.ok) throw new Error(artifact.error);
  return artifact.value.files;
}

/** Frames in a row that look the same: the pixels at `AT`, and what the host says of the load. */
interface Shown { world: number[]; hud: number[]; cover: number[]; loading: string; phase: string; frames: number; from: number; to: number }
type Sampled = typeof globalThis & { __shown?: Shown[] };

/** From each page's start, reads the game's canvas after every animation frame callback, in a Preview Build's frame too. */
const sampleFrames = (page: Page) => page.addInitScript((points) => {
  const shown: Shown[] = [];
  (globalThis as Sampled).__shown = shown;
  const copy = document.createElement("canvas"), context = copy.getContext("2d", { willReadFrequently: true })!;
  const read = () => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="play-canvas"], [data-testid="player-canvas"]');
    if (!canvas?.width || !canvas.height) return;
    if (copy.width !== canvas.width || copy.height !== canvas.height) { copy.width = canvas.width; copy.height = canvas.height; }
    context.clearRect(0, 0, copy.width, copy.height);
    context.drawImage(canvas, 0, 0);
    const pixel = ({ x, y }: { x: number; y: number }) => [...context.getImageData(Math.floor(x * copy.width), Math.floor(y * copy.height), 1, 1).data];
    const look = { world: pixel(points.world), hud: pixel(points.hud), cover: pixel(points.cover),
      loading: document.querySelector<HTMLElement>("[data-scene-loading]")?.dataset.sceneLoading ?? "none",
      phase: document.querySelector<HTMLElement>("[data-scene-load-phase]")?.dataset.sceneLoadPhase ?? "" };
    const last = shown.at(-1), now = Math.round(performance.now());
    if (last && JSON.stringify([last.world, last.hud, last.cover, last.loading, last.phase]) === JSON.stringify([look.world, look.hud, look.cover, look.loading, look.phase])) {
      last.frames++;
      last.to = now;
    } else shown.push({ ...look, frames: 1, from: now, to: now });
  };
  const request = globalThis.requestAnimationFrame.bind(globalThis);
  let due = false;
  globalThis.requestAnimationFrame = (callback) => request((time) => {
    try { callback(time); } finally {
      if (!due) { due = true; queueMicrotask(() => { due = false; read(); }); }
    }
  });
}, AT);

/**
 * Workers hear the page late, as on a machine with too much to do, and their messages `apartMs` apart while a load presents
 * its first frame: the game's first tick then comes frames after its Event On Scene Finish Loading, where a view that does not
 * keep its picture shows neither the loading screen nor the world.
 */
const slowWorkers = (page: Page, apartMs: number) => page.addInitScript((apartMs) => {
  const post = Worker.prototype.postMessage as (this: Worker, message: unknown, transfer?: unknown) => void;
  const free = new WeakMap<Worker, number>();
  Worker.prototype.postMessage = function (this: Worker, message: unknown, transfer?: unknown) {
    // A transferred buffer is the message's alone; anything else may change before it leaves.
    const sent = transfer === undefined ? structuredClone(message) : message;
    const now = performance.now(), due = Math.max(now + 100, free.get(this) ?? 0);
    const presents = document.querySelector('[data-scene-load-phase="Presenting First Frame"]') !== null;
    free.set(this, due + (presents ? apartMs : 0));
    setTimeout(() => post.call(this, sent, transfer), due - now);
  };
}, apartMs);

const showsWorld = ({ world: [red, green, blue] }: Shown) => green! > 200 && red! < 80 && blue! < 80;
const showsCover = ({ cover: [red, green, blue] }: Shown) => red! > 200 && green! > 200 && blue! < 80;
const showsHud = ({ hud: [red, green, blue] }: Shown) => red! > 200 && green! < 80 && blue! < 80;
/**
 * How long a view keeps its picture for a world that does not come, whatever its game does, before it draws without one. A
 * machine that stalls for as long between the loading screen's end and the game's first tick shows that, rightly.
 */
const PICTURE_GUARD_MS = 3000;
const describe = (shown: Shown[]) => shown.map(({ world, hud, cover, loading, phase, frames, from, to }) =>
  `${from} to ${to} ms, ${frames} frames, loading ${loading}${phase && ` (${phase})`}: world ${world.slice(0, 3)}, HUD ${hud.slice(0, 3)}, loading screen ${cover.slice(0, 3)}`).join("\n");

/** Plays the game in `host` until its world is in the picture, with no loading screen and the load reported as over. */
async function playedFrames(page: Page, host: typeof HOSTS[number], loadingScreen: LoadingScreen, baseURL: string | undefined): Promise<Shown[]> {
  await sampleFrames(page);
  if (loadingScreen !== "none") await slowWorkers(page, loadingScreen === "change" ? 120 : 0); // A blocking load takes many messages.
  let canvas = page.getByTestId("player-canvas");
  let close = async () => {};
  if (host === "an exported game") {
    const server = await serveExportFiles(await exportedFiles(loadingScreen, baseURL), { honorRange: true });
    close = server.close;
    await page.goto(server.url);
  } else {
    await openMinimalTestProject(page, await projectFiles(loadingScreen));
    await openMainScene(page);
    if (host === "Play") {
      await clickPlayAndWaitForOverlay(page);
      canvas = page.getByTestId("play-canvas");
    } else {
      await page.getByTestId("debug-menu").click();
      await page.getByTestId("preview-build-toggle").click();
      await page.getByTestId("play-preview").click();
      await waitForPreviewBuildBoot(page);
      canvas = page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-canvas");
    }
  }
  let shown: Shown[] = [];
  try {
    await expect.poll(async () => {
      shown = await canvas.evaluate(() => (globalThis as Sampled).__shown!);
      const last = shown.at(-1);
      return last !== undefined && last.loading === "false" && showsWorld(last) && !showsCover(last);
    }, { timeout: 90_000 }).toBe(true);
  } catch (error) {
    throw new Error(`The world did not come into the picture without the loading screen:\n${describe(shown)}`, { cause: error });
  } finally { await close(); }
  return shown;
}

const HOSTS = ["Play", "a Preview Build", "an exported game"] as const;
for (const host of HOSTS) {
  test(`${host} reports a Scene as loaded from the first frame that shows its world`, async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    const shown = await playedFrames(page, host, "none", baseURL);
    expect(showsWorld(shown.find(({ loading }) => loading === "false")!), describe(shown)).toBe(true);
    expect(shown.filter((run) => showsHud(run) && !showsWorld(run)), describe(shown)).toEqual([]);
    expect(showsHud(shown.at(-1)!), describe(shown)).toBe(true);
  });

  for (const [name, loadingScreen] of [["the loading screen", "change"], ["the loading screen, also through a blocking load in Begin Play,", "blockingLoad"],
    ["the loading screen, also while Auto Load brings what the level shows,", "autoLoad"]] as const) {
    // A Preview Build runs the exported game's player.
    if (loadingScreen === "blockingLoad" && host === "a Preview Build") continue;
    test(`${host} shows ${name} until the world takes its place`, async ({ page, baseURL }) => {
      test.setTimeout(180_000);
      const shown = await playedFrames(page, host, loadingScreen, baseURL);
      const first = shown.findIndex((run) => showsCover(run) || showsWorld(run)), covered = shown.slice(first);
      expect(showsCover(shown[first]!), `the loading screen in the picture before the world\n${describe(shown)}`).toBe(true);
      // The view keeps its picture once the level's first frame is presented: only an empty one that comes later than the
      // guard after that is the machine's fault, however long the level loaded before.
      const stalled = (before: Shown, run: Shown) => before.phase === "Presenting First Frame" && run.from - before.from >= PICTURE_GUARD_MS;
      const empty = covered.filter((run, index) => !showsCover(run) && !showsWorld(run) && !stalled(covered[index - 1]!, run));
      // The HUD is the level's: neither under the loading screen nor beside it, but with the level's world.
      const early = shown.filter((run) => showsHud(run) && !showsWorld(run));
      expect({ empty, early }, describe(shown)).toEqual({ empty: [], early: [] });
      expect(showsHud(shown.at(-1)!), describe(shown)).toBe(true);
    });
  }
}
