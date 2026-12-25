import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  identitySerializedTransform,
  MAIN_CLASS_FILE,
  type SerializedGraph,
  type SerializedScene,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultTilemapPayload } from "../packages/assets/src/tilemap-payload";
import {
  createDefaultTilesetPayload,
  ensureTilesetTiles,
} from "../packages/assets/src/tileset-payload";
import { literalNodes } from "../packages/scripting-nodes/src/literal.ts";
import type { RenderProfile } from "../apps/editor/src/lib/render-profile";
import { openMinimalTestProject } from "./minimal-project";
import {
  openAssetFromBrowser,
  openContentBrowser,
  openMainScene,
  selectContentBrowserAssetsFolder,
} from "./open-test-project";
import { playPerformanceRoom } from "./play-performance-fixture";
import { setPreviewScene } from "./preview-parity";

/**
 * Local editor-edit profiling route. Opt-in: the test artifact must be built
 * with VITE_REACT_PROFILING=true, which selects React's profiling renderer and
 * mounts the test-mode Profiler regions (`editor-route`, `editor-layout`,
 * `editor-chrome-bar`, `document-workspace`, `editor-status-bar`,
 * `document:<id>`, `panel:<component>`). Each scenario resets
 * `__hapticTest.renderProfile()`, performs a burst of real edits, waits
 * for commits to settle, and attaches per-region commit counts and Profiler
 * durations. It asserts only that the edits applied; it never asserts timing.
 *
 * Env: HAPTIC_PERF_SCENARIOS (comma-separated subset of idle, scene, graph,
 *      content-browser, tilemap; default all, always run in that order),
 *      HAPTIC_PERF_EDITS (edits per burst, default 12), HAPTIC_PERF_SEARCH (Content
 *      Browser query, default PerfClass1), HAPTIC_PERF_QUIET_MS (commit-free time
 *      that ends a measurement, default 750), HAPTIC_PERF_LABEL (recorded label).
 *      Unset, non-numeric or out-of-range numeric values use the default; an
 *      unknown scenario name fails the run before the project opens.
 *
 * Scale scenarios run only when named: scene-scale (one Scene of
 * HAPTIC_PERF_ACTORS actors, editing one and HAPTIC_PERF_SELECTION of them),
 * scene-delete-scale (the same Scene: only the delete of HAPTIC_PERF_SELECTION
 * actors near its front, then three rounds of its Undo and Redo),
 * graph-scale (a Class graph of HAPTIC_PERF_GRAPH_NODES nodes) and
 * content-browser-scale (a folder of HAPTIC_PERF_ASSETS assets). Each window
 * also reports input latency, long tasks and main-thread time.
 * HAPTIC_PERF_PROFILE_DIR (absolute) receives one .cpuprofile per window.
 */
function envInteger(name: string, fallback: number, min: number): number {
  const raw = process.env[name]?.trim();
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= min ? Math.floor(parsed) : fallback;
}

/** Scenario ids accepted by HAPTIC_PERF_SCENARIOS, in run order. */
const SCENARIO_IDS = ["idle", "scene", "graph", "content-browser", "tilemap"] as const;
/** Scenarios on their own large fixtures, run after the others and only when named. */
const SCALE_SCENARIO_IDS = ["scene-scale", "scene-delete-scale", "graph-scale", "content-browser-scale"] as const;
const ALL_SCENARIO_IDS = [...SCENARIO_IDS, ...SCALE_SCENARIO_IDS] as const;
type ScenarioId = (typeof ALL_SCENARIO_IDS)[number];
type ScaleScenarioId = (typeof SCALE_SCENARIO_IDS)[number];

function scenarioSelection(raw: string | undefined) {
  const requested = (raw ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const known = new Set<string>(ALL_SCENARIO_IDS);
  return {
    selected:
      requested.length === 0
        ? [...SCENARIO_IDS]
        : ALL_SCENARIO_IDS.filter((id) => requested.includes(id)),
    unknown: requested.filter((name) => !known.has(name)),
  };
}

const PROFILING_BUILD = process.env.VITE_REACT_PROFILING === "true";
const SCENARIOS = scenarioSelection(process.env.HAPTIC_PERF_SCENARIOS);
const EDITS = envInteger("HAPTIC_PERF_EDITS", 12, 1);
const SEARCH = process.env.HAPTIC_PERF_SEARCH ?? "PerfClass1";
const QUIET_MS = envInteger("HAPTIC_PERF_QUIET_MS", 750, 0);
const SETTLE_TIMEOUT_MS = 20_000;
// Opening the project and loading the Play performance room (two 120 s waits).
const SETUP_TIMEOUT_MS = 300_000;
// Preparation plus one measured window: two settles of at most 20 s each and a burst.
const SCENARIO_TIMEOUT_MS = 120_000;
// A blocked click or fill reports its cause well inside the scenario budget.
const ACTION_TIMEOUT_MS = 15_000;
// Opening a document lazily mounts its editor, which a loaded machine can stretch.
const DOCUMENT_OPEN_TIMEOUT_MS = 30_000;
const IDLE_MS = 3_000;
const EXTRA_CLASSES = 64;
const GRAPH_VALUES = 30;
const GRAPH_PRINTS = 6;
const GRAPH_NODES = 1 + GRAPH_VALUES + GRAPH_PRINTS;
// Node cards are at least 320 px wide; a Print card (five pin rows) is about
// 300 px tall and a Make Float card about 100 px. These pitches keep every card
// clear of its neighbours, so no node covers another node's click target.
const GRAPH_COLUMN_PITCH = 420;
const GRAPH_VALUES_TOP = 420;
const GRAPH_VALUE_ROW_PITCH = 160;
const STROKE_CELLS = 8;

const SCALE = SCENARIOS.selected.filter((id): id is ScaleScenarioId =>
  (SCALE_SCENARIO_IDS as readonly string[]).includes(id));
/** Only scale scenarios: the Play performance room is not installed. */
const SCALE_ONLY = SCALE.length === SCENARIOS.selected.length;
const SCALE_ACTORS = envInteger("HAPTIC_PERF_ACTORS", 5_000, 100);
const SCALE_SELECTION = Math.min(envInteger("HAPTIC_PERF_SELECTION", 500, 2), SCALE_ACTORS);
const SCALE_GRAPH_NODES = envInteger("HAPTIC_PERF_GRAPH_NODES", 1_000, 20);
const SCALE_ASSETS = envInteger("HAPTIC_PERF_ASSETS", 2_000, 10);
const PROFILE_DIR = process.env.HAPTIC_PERF_PROFILE_DIR?.trim() || null;
// Every window of a scale scenario, on a fixture that is slow until it is fixed.
const SCALE_SCENARIO_TIMEOUT_MS = 900_000;
const SCALE_ACTION_TIMEOUT_MS = 120_000;
const SCALE_SCENE_FILE = "assets/ScaleScene.scene.hasset";
const SCALE_GRAPH_FILE = "assets/ScaleGraph.class.hasset";
const SCALE_FOLDER = "assets/Scale";

const guid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// The minimal project's Main class identity.
const MAIN_CLASS_GUID = guid(2);
const TILESET_GUID = guid(900);
const TILEMAP_GUID = guid(901);
const TILEMAP_FILE = "assets/PerfMap.tilemap.hasset";
const classFile = (index: number) =>
  `assets/PerfClass${String(index).padStart(2, "0")}.class.hasset`;

/**
 * Main Class event graph: Begin Play and a row of Print nodes above a 6 x 5
 * grid of Make Float literals. No two node cards overlap.
 */
function classGraph(): SerializedGraph {
  const literal = literalNodes.find((entry) => entry.id === "literal.makeFloat")!;
  const nodes: SerializedGraph["nodes"] = [
    {
      id: "begin",
      type: "flow.event.beginPlay",
      position: { x: -GRAPH_COLUMN_PITCH, y: 0 },
      data: {},
    },
  ];
  const edges: SerializedGraph["edges"] = [];
  for (let index = 0; index < GRAPH_VALUES; index += 1) {
    nodes.push({
      id: `value-${index}`,
      type: literal.id,
      position: {
        x: (index % 6) * GRAPH_COLUMN_PITCH,
        y: GRAPH_VALUES_TOP + Math.floor(index / 6) * GRAPH_VALUE_ROW_PITCH,
      },
      data: {
        title: literal.title,
        __nodeType: literal.id,
        __pins: literal.pins({}),
        "default:in": index,
      },
    });
  }
  for (let index = 0; index < GRAPH_PRINTS; index += 1) {
    nodes.push({
      id: `print-${index}`,
      type: "debug.print",
      position: { x: index * GRAPH_COLUMN_PITCH, y: 0 },
      data: { "default:key": `value-${index}`, "default:duration": 30 },
    });
    edges.push(
      {
        id: `exec-${index}`,
        source: index === 0 ? "begin" : `print-${index - 1}`,
        sourceHandle: "execOut",
        target: `print-${index}`,
        targetHandle: "execIn",
      },
      {
        id: `value-edge-${index}`,
        source: `value-${index}`,
        sourceHandle: "out",
        target: `print-${index}`,
        targetHandle: "value",
      },
    );
  }
  return {
    nodes,
    edges,
    members: [],
    components: [createMeshComponent("prefab-mesh", "box")],
  };
}

/**
 * The minimal project with a populated Main Class graph, 64 extra Classes for
 * the Content Browser, and a texture-free Tileset plus Tilemap for one paint
 * stroke. All authored JSON; the Main scene becomes the Play performance room
 * after the editor opens.
 */
async function profileProjectFiles() {
  const migrations = createDefaultMigrationRegistry();
  const files = new Map(await minimalProjectFiles());
  files.set(
    MAIN_CLASS_FILE,
    await encodeAssetDocument(
      {
        guid: MAIN_CLASS_GUID,
        type: "Class",
        name: "Main",
        version: migrations.currentVersion("Class"),
        payload: classGraph() as unknown as Record<string, unknown>,
      },
      { parentClass: "Actor" },
    ),
  );
  for (let index = 1; index <= EXTRA_CLASSES; index += 1) {
    const path = classFile(index);
    files.set(
      path,
      await encodeAssetDocument(
        {
          guid: guid(1000 + index),
          type: "Class",
          name: path.slice("assets/".length, -".class.hasset".length),
          version: migrations.currentVersion("Class"),
          payload: { nodes: [], edges: [], members: [], components: [] },
        },
        { parentClass: "Actor" },
      ),
    );
  }
  const tileset = ensureTilesetTiles({ ...createDefaultTilesetPayload(), atlasWidth: 64 });
  files.set(
    "assets/PerfTiles.tileset.hasset",
    await encodeAssetDocument({
      guid: TILESET_GUID,
      type: "Tileset",
      name: "PerfTiles",
      version: migrations.currentVersion("Tileset"),
      payload: tileset as unknown as Record<string, unknown>,
    }),
  );
  const tilemap = {
    ...createDefaultTilemapPayload(),
    tilesets: [{ guid: TILESET_GUID, firstGid: 1, tileCount: tileset.tiles.length }],
  };
  files.set(
    TILEMAP_FILE,
    await encodeAssetDocument(
      {
        guid: TILEMAP_GUID,
        type: "Tilemap",
        name: "PerfMap",
        version: migrations.currentVersion("Tilemap"),
        payload: tilemap as unknown as Record<string, unknown>,
      },
      { dependencies: [TILESET_GUID] },
    ),
  );
  await addScaleFiles(files);
  return files;
}

/** Mesh actors on a square grid, 50 to an Outliner folder, every tenth holding the next as a child. */
function scaleScene(): SerializedScene {
  const scene = createDefaultScene();
  const side = Math.ceil(Math.sqrt(SCALE_ACTORS));
  for (let folder = 0; folder * 50 < SCALE_ACTORS; folder += 1) {
    scene.folders.push({ id: `group-${folder}`, name: `Group ${folder}`, parentFolderId: null });
  }
  for (let index = 0; index < SCALE_ACTORS; index += 1) {
    const child = index % 10 === 1;
    scene.actors.push(
      createActor(`scale-${index}`, `Prop ${index}`, {
        parentId: child ? `scale-${index - 1}` : null,
        folderId: child ? null : `group-${Math.floor(index / 50)}`,
        transform: {
          ...identitySerializedTransform(),
          position: child ? [0, 100, 0] : [((index % side) - side / 2) * 150, 0, (Math.floor(index / side) - side / 2) * 150],
        },
        components: [createMeshComponent(`scale-${index}-mesh`, index % 3 === 0 ? "sphere" : "box", "simple")],
      }),
    );
  }
  return scene;
}

/** Begin Play and a chain of Print nodes, each fed by its own Make Float, 20 pairs to a row. */
function scaleGraph(): SerializedGraph {
  const literal = literalNodes.find((entry) => entry.id === "literal.makeFloat")!;
  const nodes: SerializedGraph["nodes"] = [
    { id: "begin", type: "flow.event.beginPlay", position: { x: -GRAPH_COLUMN_PITCH, y: 0 }, data: {} },
  ];
  const edges: SerializedGraph["edges"] = [];
  for (let index = 0; index * 2 + 1 < SCALE_GRAPH_NODES; index += 1) {
    const x = (index % 20) * GRAPH_COLUMN_PITCH;
    const y = Math.floor(index / 20) * 560;
    nodes.push(
      { id: `print-${index}`, type: "debug.print", position: { x, y }, data: { "default:key": `value-${index}` } },
      {
        id: `value-${index}`,
        type: literal.id,
        position: { x, y: y + GRAPH_VALUES_TOP },
        data: { title: literal.title, __nodeType: literal.id, __pins: literal.pins({}), "default:in": index },
      },
    );
    edges.push(
      {
        id: `exec-${index}`,
        source: index === 0 ? "begin" : `print-${index - 1}`,
        sourceHandle: "execOut",
        target: `print-${index}`,
        targetHandle: "execIn",
      },
      { id: `value-edge-${index}`, source: `value-${index}`, sourceHandle: "out", target: `print-${index}`, targetHandle: "value" },
    );
  }
  return { nodes, edges, members: [], components: [] };
}

/** The documents the selected scale scenarios open. */
async function addScaleFiles(files: Map<string, Uint8Array>) {
  const migrations = createDefaultMigrationRegistry();
  const add = async (path: string, id: number, type: "Scene" | "Class", payload: unknown) => {
    files.set(
      path,
      await encodeAssetDocument(
        {
          guid: guid(id),
          type,
          name: path.split("/").pop()!.split(".")[0]!,
          version: migrations.currentVersion(type),
          payload: payload as Record<string, unknown>,
        },
        type === "Class" ? { parentClass: "Actor" } : {},
      ),
    );
  };
  if (SCALE.includes("scene-scale") || SCALE.includes("scene-delete-scale")) await add(SCALE_SCENE_FILE, 910, "Scene", scaleScene());
  if (SCALE.includes("graph-scale")) await add(SCALE_GRAPH_FILE, 911, "Class", scaleGraph());
  if (SCALE.includes("content-browser-scale")) {
    for (let index = 0; index < SCALE_ASSETS; index += 1) {
      const name = `ScaleClass${String(index).padStart(5, "0")}`;
      await add(`${SCALE_FOLDER}/${name}.class.hasset`, 100_000 + index, "Class", {
        nodes: [], edges: [], members: [], components: [],
      });
    }
  }
}

type ProfileHost = {
  __hapticTest: {
    renderProfile: () => RenderProfile;
    resetRenderProfile: () => void;
    activeSceneContent: () => SerializedScene | null;
    activeTilemapTile: (gx: number, gy: number) => number | null;
  };
};

/** Wait until no profiled React commit lands for `quietMs`, so trailing work is counted. */
async function settle(page: Page) {
  return page.evaluate(
    async ({ quietMs, timeoutMs }) => {
      const host = (globalThis as unknown as ProfileHost).__hapticTest;
      const started = performance.now();
      let last = host.renderProfile().commits;
      let quietSince = started;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const now = performance.now();
        const commits = host.renderProfile().commits;
        if (commits !== last) {
          last = commits;
          quietSince = now;
        } else if (now - quietSince >= quietMs) {
          return { settled: true, waitedMs: now - started };
        }
        if (now - started >= timeoutMs) return { settled: false, waitedMs: now - started };
      }
    },
    { quietMs: QUIET_MS, timeoutMs: SETTLE_TIMEOUT_MS },
  );
}

const round = (value: number) => Math.round(value * 1000) / 1000;

function summarize(profile: RenderProfile, edits: number) {
  return {
    commits: profile.commits,
    commitsPerEdit: round(profile.commits / edits),
    regions: Object.entries(profile.regions)
      .map(([region, totals]) => ({
        region,
        commits: totals.commits,
        commitsPerEdit: round(totals.commits / edits),
        mounts: totals.mounts,
        updates: totals.updates,
        nestedUpdates: totals.nestedUpdates,
        actualMs: round(totals.actualMs),
        actualMsPerEdit: round(totals.actualMs / edits),
        baseMs: round(totals.baseMs),
        maxActualMs: round(totals.maxActualMs),
      }))
      .sort((a, b) => b.actualMs - a.actualMs || a.region.localeCompare(b.region)),
  };
}

type Measurement = Awaited<ReturnType<typeof measure>>;

/** Reset the profile, run `action`, let commits settle, and return the window's totals. */
async function measure(
  page: Page,
  scenario: string,
  unit: string,
  edits: number,
  action: () => Promise<void>,
) {
  const before = await settle(page);
  const startedAt = await page.evaluate(() => {
    (globalThis as unknown as ProfileHost).__hapticTest.resetRenderProfile();
    return performance.now();
  });
  const actionStarted = Date.now();
  await action();
  const actionMs = Date.now() - actionStarted;
  const after = await settle(page);
  const { profile, endedAt } = await page.evaluate(() => ({
    profile: (globalThis as unknown as ProfileHost).__hapticTest.renderProfile(),
    endedAt: performance.now(),
  }));
  return {
    scenario,
    unit,
    edits,
    actionMs,
    windowMs: round(endedAt - startedAt),
    settledBefore: before.settled,
    settle: { settled: after.settled, waitedMs: round(after.waitedMs) },
    profile,
  };
}

type InputSample = { start: number; duration: number };
type ScaleProbe = { __editorScaleProbe?: { longTasks: InputSample[]; inputs: InputSample[] } };

/** Long tasks and input-to-paint latency of every interaction, observed from before the editor boots. */
async function observeResponsiveness(page: Page) {
  await page.addInitScript(() => {
    const probe = { longTasks: [] as InputSample[], inputs: [] as InputSample[] };
    (globalThis as ScaleProbe).__editorScaleProbe = probe;
    const watch = (options: PerformanceObserverInit, into: InputSample[]) =>
      new PerformanceObserver((list) => {
        for (const { startTime, duration } of list.getEntries()) into.push({ start: startTime, duration });
      }).observe(options);
    watch({ type: "longtask", buffered: true }, probe.longTasks);
    watch({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit, probe.inputs);
  });
}

/** `measure`, plus what the window cost the main thread and how long its inputs waited for a paint. */
async function measureScale(
  page: Page,
  cdp: CDPSession,
  scenario: string,
  unit: string,
  edits: number,
  action: () => Promise<void>,
) {
  await settle(page);
  const mainThread = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const seconds = (name: string) => (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1_000;
    return { task: seconds("TaskDuration"), script: seconds("ScriptDuration"), layout: seconds("LayoutDuration") + seconds("RecalcStyleDuration") };
  };
  if (PROFILE_DIR) await cdp.send("Profiler.start");
  const since = await page.evaluate(() => performance.now());
  const before = await mainThread();
  const measurement = await measure(page, scenario, unit, edits, action);
  const after = await mainThread();
  if (PROFILE_DIR) {
    const { profile } = await cdp.send("Profiler.stop");
    mkdirSync(PROFILE_DIR, { recursive: true });
    writeFileSync(join(PROFILE_DIR, `${scenario}.cpuprofile`), JSON.stringify(profile));
  }
  const { longTasks, inputs } = await page.evaluate((from) => {
    const probe = (globalThis as ScaleProbe).__editorScaleProbe!;
    const durations = (samples: InputSample[]) => samples.filter(({ start }) => start >= from).map(({ duration }) => duration);
    return { longTasks: durations(probe.longTasks), inputs: durations(probe.inputs) };
  }, since);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return {
    ...measurement,
    /** From the first input until the last React commit. */
    responseMs: round(Math.max(0, measurement.windowMs - QUIET_MS)),
    inputs: { count: inputs.length, maxMs: round(Math.max(0, ...inputs)) },
    longTasks: { count: longTasks.length, totalMs: round(sum(longTasks)), maxMs: round(Math.max(0, ...longTasks)) },
    mainThreadMs: {
      task: round(after.task - before.task),
      script: round(after.script - before.script),
      layout: round(after.layout - before.layout),
    },
  };
}

/** One scenario's report entry: the window's metadata plus its per-region summary. */
function scenarioSummary({ profile, ...measurement }: Measurement) {
  return { ...measurement, ...summarize(profile, measurement.edits) };
}

async function tileAt(page: Page, gx: number, gy: number) {
  return page.evaluate(
    ([x, y]) => (globalThis as unknown as ProfileHost).__hapticTest.activeTilemapTile(x, y),
    [gx, gy] as const,
  );
}

/** Mounted node cards in the graph that contains `node`, and every overlapping pair. */
async function graphLayout(node: Locator) {
  return node.evaluate((element) => {
    const flow: ParentNode = element.closest(".react-flow") ?? document;
    const cards = [...flow.querySelectorAll<HTMLElement>(".react-flow__node")].map((card) => ({
      id: card.dataset.id ?? "",
      rect: card.getBoundingClientRect(),
    }));
    const overlaps: string[] = [];
    cards.forEach((a, index) => {
      for (const b of cards.slice(index + 1)) {
        if (
          a.rect.left < b.rect.right &&
          b.rect.left < a.rect.right &&
          a.rect.top < b.rect.bottom &&
          b.rect.top < a.rect.bottom
        ) {
          overlaps.push(`${a.id} / ${b.id}`);
        }
      }
    });
    return { nodes: cards.length, overlaps };
  });
}

type ScaleWindow = (name: string, unit: string, edits: number, action: () => Promise<void>) => Promise<void>;

const documentScene = (page: Page) =>
  page.evaluate(() => {
    const scene = (globalThis as unknown as ProfileHost).__hapticTest.activeSceneContent();
    return { actors: scene?.actors.length ?? 0, x: scene?.actors.find((actor) => actor.id === "scale-2")?.transform.position[0] ?? null };
  });

/** A solid pixel of the Move gizmo's X arrow, as fractions of the canvas; red with near-equal green and blue. */
async function redHandle(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const { data } = context.getImageData(0, 0, copy.width, copy.height);
    const red: { x: number; y: number }[] = [];
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r > 80 && r > g * 1.2 && r > b * 1.2 && Math.abs(g - b) < r * 0.18) red.push({ x: (i / 4) % copy.width, y: Math.floor(i / 4 / copy.width) });
    }
    red.sort((a, b) => a.x - b.x);
    const point = red[Math.floor(red.length * 0.8)];
    return point ? { x: point.x / copy.width, y: point.y / copy.height } : null;
  });
}

/** Opening, browsing, selecting and editing a Scene of SCALE_ACTORS actors. */
async function sceneScale(page: Page, window: ScaleWindow) {
  const timeout = SCALE_ACTION_TIMEOUT_MS;
  const row = (index: number) => page.getByTestId(`tree-row-actor:scale-${index}`);
  const tree = page.getByTestId("outliner-tree");
  const undo = page.getByTestId("undo-document");
  const redo = page.getByTestId("redo-document");
  // The Outliner mounts only the rows in view: scroll until `index` is one.
  const reveal = async (index: number) => {
    await expect(async () => {
      if ((await row(index).count()) === 0) {
        await tree.evaluate((element, fraction) => { element.scrollTop = fraction * element.scrollHeight; }, index / SCALE_ACTORS);
      }
      await expect(row(index)).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout });
  };
  await window("scene-open", "open", 1, async () => {
    await openAssetFromBrowser(page, SCALE_SCENE_FILE);
    await expect(page.getByTestId("tree-row-folder:group-0")).toBeVisible({ timeout });
    await expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout });
    await expect(page.getByTestId("scene-loading-dialog")).toHaveCount(0, { timeout });
  });
  const total = (await documentScene(page)).actors;
  expect(total).toBeGreaterThanOrEqual(SCALE_ACTORS);
  await window("scene-idle", "window", 1, () => page.waitForTimeout(IDLE_MS));
  await window("scene-outliner-scroll", "wheel", 30, async () => {
    await tree.hover({ timeout });
    for (let step = 0; step < 30; step += 1) await page.mouse.wheel(0, 600);
  });
  const search = page.getByTestId("outliner-search");
  await window("scene-outliner-filter", "keystroke", 7, async () => {
    await search.pressSequentially("Prop 12", { delay: 60, timeout });
    await expect(row(12)).toBeVisible({ timeout });
  });
  await window("scene-outliner-filter-clear", "edit", 1, () => search.fill("", { timeout }));
  await tree.evaluate((element) => { element.scrollTop = 0; });
  await window("scene-select-one", "click", 4, async () => {
    for (const index of [2, 3, 4, 2]) {
      await row(index).click({ timeout });
      await expect(row(index)).toHaveAttribute("aria-selected", "true", { timeout });
    }
  });

  // One actor, then SCALE_SELECTION of them: the same edits.
  const positionX = page.getByTestId("property-actor-position-x");
  const edit = async (name: string, values: string[]) => {
    await window(`${name}-numeric`, "edit", values.length, async () => {
      for (const value of values) {
        await positionX.fill(value, { timeout });
        await positionX.press("Tab", { timeout });
        await expect(positionX).toHaveValue(value, { timeout });
      }
    });
    expect((await documentScene(page)).x).toBe(Number(values.at(-1)));
    await window(`${name}-numeric-undo`, "step", 1, async () => {
      await undo.click({ timeout });
      await expect(positionX).not.toHaveValue(values.at(-1)!, { timeout });
    });
    await window(`${name}-numeric-redo`, "step", 1, async () => {
      await redo.click({ timeout });
      await expect(positionX).toHaveValue(values.at(-1)!, { timeout });
    });
  };
  // The document is read outside the windows: the test hook copies the whole Scene.
  const expectActors = (expected: number) =>
    expect.poll(async () => (await documentScene(page)).actors, { timeout }).toBe(expected);
  // One property of the Mesh the selected actors share: a command per actor, unlike their transforms.
  const editComponents = async (name: string) => {
    const shadows = page.getByTestId("scene-details-panel").getByRole("checkbox")
      .and(page.getByTestId(/^property-.*-castShadows$/));
    const before = await shadows.getAttribute("aria-checked", { timeout });
    await window(`${name}-component`, "edit", 1, async () => {
      await shadows.click({ timeout });
      await expect(shadows).not.toHaveAttribute("aria-checked", before ?? "", { timeout });
    });
    await window(`${name}-component-undo`, "step", 1, async () => {
      await undo.click({ timeout });
      await expect(shadows).toHaveAttribute("aria-checked", before ?? "", { timeout });
    });
  };
  const duplicateAndDelete = async (name: string, count: number) => {
    await window(`${name}-duplicate`, "edit", 1, () => page.keyboard.press("Control+D"));
    const copies = (await documentScene(page)).actors - total;
    expect(copies).toBeGreaterThanOrEqual(count);
    await window(`${name}-duplicate-undo`, "step", 1, () => undo.click({ timeout }));
    await expectActors(total);
    await window(`${name}-duplicate-redo`, "step", 1, () => redo.click({ timeout }));
    await expectActors(total + copies);
    await undo.click({ timeout });
    await expectActors(total);
    await select(count);
    await window(`${name}-delete`, "edit", 1, async () => {
      await page.keyboard.press("Delete");
      if (count > 1) await page.getByRole("button", { name: /^Delete Selected/ }).click({ timeout });
    });
    expect((await documentScene(page)).actors).toBeLessThanOrEqual(total - count);
    await window(`${name}-delete-undo`, "step", 1, () => undo.click({ timeout }));
    await expectActors(total);
  };
  const select = async (count: number, name?: string) => {
    await reveal(2);
    await row(2).click({ timeout });
    if (count === 1) return;
    await reveal(count + 1);
    const act = async () => {
      await row(count + 1).click({ modifiers: ["Shift"], timeout });
      // The Outliner may scroll to the range's first row, so the Inspector tells the selection.
      await expect(page.getByTestId("scene-details-panel").getByText(`${count} Actors`, { exact: true })).toBeVisible({ timeout });
    };
    if (name) await window(name, "click", 1, act);
    else await act();
  };
  await edit("scene-one", Array.from({ length: Math.min(EDITS, 6) }, (_, index) => String(index + 11)));
  await select(1);
  await editComponents("scene-one");
  await select(1);
  await duplicateAndDelete("scene-one", 1);
  await select(SCALE_SELECTION, "scene-select-many");
  await edit("scene-many", ["21", "22", "23"]);
  await editComponents("scene-many");
  await reveal(SCALE_SELECTION + 2);
  await window("scene-many-add", "click", 2, async () => {
    // One more actor joins and leaves the selection.
    for (const count of [SCALE_SELECTION + 1, SCALE_SELECTION]) {
      await row(SCALE_SELECTION + 2).click({ modifiers: ["ControlOrMeta"], timeout });
      await expect(page.getByTestId("scene-details-panel").getByText(`${count} Actors`, { exact: true })).toBeVisible({ timeout });
    }
  });
  await select(SCALE_SELECTION);
  await duplicateAndDelete("scene-many", SCALE_SELECTION);

  // The viewport's own selection and drag.
  const canvas = page.getByTestId("viewport-canvas");
  const box = (await canvas.boundingBox())!;
  await page.getByTestId("viewport-drag-select").click({ timeout });
  await window("scene-box-select", "drag", 1, async () => {
    await page.mouse.move(box.x + 60, box.y + 150);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 12, box.y + box.height - 20, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByTestId("viewport-drag-select")).toHaveAttribute("aria-pressed", "false", { timeout });
  });
  for (const [name, count] of [["scene-one", 1], ["scene-many", SCALE_SELECTION]] as const) {
    await select(count);
    // Frame the first selected actor, so its Move handles stand clear in the middle of the view.
    await canvas.hover({ timeout });
    await canvas.focus({ timeout });
    await page.keyboard.press("f");
    await settle(page);
    const handle = await redHandle(canvas);
    expect(handle, "the Move gizmo's X handle").toBeTruthy();
    const at = { x: box.x + box.width * handle!.x, y: box.y + box.height * handle!.y };
    const before = (await documentScene(page)).x;
    await window(`${name}-gizmo-drag`, "move", 30, async () => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 60, at.y, { steps: 30 });
      await page.mouse.up();
    });
    expect((await documentScene(page)).x).not.toBe(before);
    await window(`${name}-gizmo-undo`, "step", 1, () => undo.click({ timeout }));
    expect((await documentScene(page)).x).toBe(before);
  }
  await select(1);
  await edit("scene-last", ["31"]);
  await window("scene-save", "save", 1, async () => {
    const save = page.getByTestId("save-all-project");
    await save.click({ timeout });
    await expect(save).toHaveAttribute("aria-busy", "false", { timeout });
    await expect(save).toBeDisabled({ timeout });
  });
}

/**
 * Deleting SCALE_SELECTION actors from the front of a Scene of SCALE_ACTORS (the rest follow them in the document),
 * then undoing and redoing that delete. Reports timing only, but fails when a round loses the document order.
 */
async function sceneDeleteScale(page: Page, window: ScaleWindow) {
  const timeout = SCALE_ACTION_TIMEOUT_MS;
  const tree = page.getByTestId("outliner-tree");
  const row = (index: number) => page.getByTestId(`tree-row-actor:scale-${index}`);
  const order = () => page.evaluate(() =>
    ((globalThis as unknown as ProfileHost).__hapticTest.activeSceneContent()?.actors ?? []).map(({ id }) => id).join());
  await openAssetFromBrowser(page, SCALE_SCENE_FILE);
  await expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout });
  await expect(page.getByTestId("scene-loading-dialog")).toHaveCount(0, { timeout });
  const reveal = (index: number) => expect(async () => {
    if ((await row(index).count()) === 0) {
      await tree.evaluate((element, fraction) => { element.scrollTop = fraction * element.scrollHeight; }, index / SCALE_ACTORS);
    }
    await expect(row(index)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout });
  await reveal(2);
  await row(2).click({ timeout });
  await reveal(SCALE_SELECTION + 1);
  await row(SCALE_SELECTION + 1).click({ modifiers: ["Shift"], timeout });
  await expect(page.getByTestId("scene-details-panel").getByText(`${SCALE_SELECTION} Actors`, { exact: true })).toBeVisible({ timeout });

  const before = await order();
  await window("delete", "edit", 1, async () => {
    await page.keyboard.press("Delete");
    await page.getByRole("button", { name: /^Delete Selected/ }).click({ timeout });
  });
  const deleted = await order();
  expect(deleted).not.toBe(before);
  for (let round = 1; round <= 3; round += 1) {
    await window(`delete-undo-${round}`, "step", 1, () => page.getByTestId("undo-document").click({ timeout }));
    await expect.poll(order, { timeout }).toBe(before);
    await window(`delete-redo-${round}`, "step", 1, () => page.getByTestId("redo-document").click({ timeout }));
    await expect.poll(order, { timeout }).toBe(deleted);
  }
}

/** Opening, moving around and editing a Class graph of SCALE_GRAPH_NODES nodes. */
async function graphScale(page: Page, window: ScaleWindow) {
  const timeout = SCALE_ACTION_TIMEOUT_MS;
  const editor = page.getByTestId("graph-editor");
  const node = (id: string) => editor.locator(`.react-flow__node[data-id="${id}"]`);
  const undo = page.getByTestId("undo-document");
  await window("graph-open", "open", 1, async () => {
    await openAssetFromBrowser(page, SCALE_GRAPH_FILE);
    await expect(editor.locator(".react-flow__node").first()).toBeVisible({ timeout });
  });
  await window("graph-idle", "window", 1, () => page.waitForTimeout(IDLE_MS));
  const box = (await editor.boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await window("graph-zoom", "wheel", 20, async () => {
    for (let step = 0; step < 10; step += 1) await page.mouse.wheel(0, 120);
    for (let step = 0; step < 10; step += 1) await page.mouse.wheel(0, -120);
  });
  await window("graph-pan", "move", 40, async () => {
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(middle.x - 300, middle.y - 200, { steps: 20 });
    await page.mouse.move(middle.x - 100, middle.y - 50, { steps: 20 });
    await page.mouse.up({ button: "middle" });
  });
  // The visible value node nearest the middle, by its title bar.
  const nearest = () => editor.evaluate((element, at) => {
    const cards = [...element.querySelectorAll<HTMLElement>('.react-flow__node[data-id^="value-"]')].map((card) => {
      const rect = card.getBoundingClientRect();
      return { id: card.dataset.id!, x: rect.left + rect.width / 2, y: rect.top + 8, distance: Math.hypot(rect.left + rect.width / 2 - at.x, rect.top - at.y) };
    });
    return cards.sort((a, b) => a.distance - b.distance)[0]!;
  }, middle);
  const target = await nearest();
  const drag = async (name: string, id: string) => {
    const at = (await node(id).boundingBox())!;
    const from = { x: at.x + at.width / 2, y: at.y + Math.min(8, at.height * 0.15) };
    await window(name, "move", 30, async () => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 40, { steps: 30 });
      await page.mouse.up();
    });
    const moved = (await node(id).boundingBox())!;
    expect(Math.hypot(moved.x - at.x, moved.y - at.y), name).toBeGreaterThan(5);
    await window(`${name}-undo`, "step", 1, () => undo.click({ timeout }));
  };
  await drag("graph-drag-one", target.id);
  await node(target.id).click({ position: { x: 20, y: 8 }, timeout });
  const literal = page.getByTestId("inspector-pin-defaults").getByTestId("property-in");
  await expect(literal).toBeVisible({ timeout });
  await window("graph-node-data", "edit", 4, async () => {
    for (const value of ["901", "902", "903", "904"]) {
      await literal.fill(value, { timeout });
      await literal.press("Tab", { timeout });
      await expect(literal).toHaveValue(value, { timeout });
    }
  });
  const index = target.id.slice("value-".length);
  const edges = () => page.evaluate((path) => (globalThis as unknown as {
    __hapticTest: { openDocumentContent(path: string): SerializedGraph };
  }).__hapticTest.openDocumentContent(path).edges.length, SCALE_GRAPH_FILE);
  const wired = await edges();
  const from = (await node(target.id).locator('[data-handleid="out"]').boundingBox())!;
  // The Print node's Key input: a second wire from the same value.
  const pins = await node(`print-${index}`).locator("[data-handleid]").evaluateAll((handles) =>
    handles.map((handle) => ({ id: (handle as HTMLElement).dataset.handleid, rect: handle.getBoundingClientRect().toJSON() as DOMRect })));
  const to = pins.find(({ id }) => id === "duration")?.rect;
  expect(to, `Print pins: ${pins.map(({ id }) => id).join(", ")}`).toBeTruthy();
  await window("graph-connect", "move", 20, async () => {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 20 });
    if (PROFILE_DIR) await page.screenshot({ path: join(PROFILE_DIR, "graph.png") });
    await page.mouse.up();
  });
  await expect.poll(edges, { timeout: 5_000 }).toBe(wired + 1);
  await window("graph-connect-undo", "step", 1, () => undo.click({ timeout }));
  await expect.poll(edges, { timeout }).toBe(wired);
  // Zoomed out over as much of the graph as the canvas allows, everything in view selected and dragged.
  await page.mouse.move(middle.x, middle.y);
  await window("graph-zoom-out", "wheel", 20, async () => {
    for (let step = 0; step < 20; step += 1) await page.mouse.wheel(0, 240);
  });
  await editor.getByTestId("graph-tool-drag-select").click({ timeout });
  await window("graph-box-select", "drag", 1, async () => {
    await page.mouse.move(box.x + 60, box.y + 60);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 8, box.y + box.height - 8, { steps: 20 });
    await page.mouse.up();
  });
  await editor.getByTestId("graph-tool-pointer").click({ timeout });
  const selected = await editor.locator(".react-flow__node.selected").count();
  console.log(`[editor-edit-profile] ${selected} of ${await editor.locator(".react-flow__node").count()} mounted nodes selected`);
  expect(selected).toBeGreaterThan(1);
  await drag("graph-drag-many", (await nearest()).id);
}

/** Opening, scrolling and searching a folder of SCALE_ASSETS assets. */
async function contentBrowserScale(page: Page, window: ScaleWindow) {
  const timeout = SCALE_ACTION_TIMEOUT_MS;
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  // An asset opened by an earlier scenario leaves its search behind.
  await page.getByTestId("content-browser-search").fill("", { timeout });
  const tile = page.locator('[data-asset-path*="ScaleClass"]');
  await window("content-browser-open-folder", "open", 1, async () => {
    await page.getByTestId(`content-folder-${SCALE_FOLDER}`).dblclick({ timeout });
    await expect(tile.first()).toBeVisible({ timeout });
  });
  await window("content-browser-idle", "window", 1, () => page.waitForTimeout(IDLE_MS));
  await window("content-browser-scroll", "wheel", 30, async () => {
    await tile.first().hover({ timeout });
    for (let step = 0; step < 30; step += 1) await page.mouse.wheel(0, 600);
  });
  const search = page.getByTestId("content-browser-search");
  await window("content-browser-scale-search", "keystroke", 12, async () => {
    await search.pressSequentially("ScaleClass00", { delay: 60, timeout });
    await expect(search).toHaveValue("ScaleClass00", { timeout });
  });
  await window("content-browser-search-clear", "edit", 1, () => search.fill("", { timeout }));
  await window("content-browser-select-one", "click", 3, async () => {
    for (const index of [0, 1, 2]) await tile.nth(index).click({ timeout });
  });
  await window("content-browser-select-all", "key", 1, () => page.keyboard.press("Control+A"));
  await window("content-browser-back", "open", 2, async () => {
    await openMainScene(page);
    await openContentBrowser(page);
  });
}

test.skip(
  !PROFILING_BUILD,
  "Editor-edit profiling route; build and run with VITE_REACT_PROFILING=true.",
);

test("editor-edit profiling route", async ({ page }, testInfo) => {
  expect(
    SCENARIOS.unknown,
    `HAPTIC_PERF_SCENARIOS accepts a comma-separated subset of ${ALL_SCENARIO_IDS.join(", ")}`,
  ).toEqual([]);
  test.setTimeout(
    SETUP_TIMEOUT_MS + SCENARIOS.selected.length * SCENARIO_TIMEOUT_MS + SCALE.length * SCALE_SCENARIO_TIMEOUT_MS + 60_000,
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // The Play performance route's room, installed the same way that route does:
  // its first viewport load needs more than the default scene-ready budget.
  // Every selection opens the same project and room, so a scenario's window is
  // comparable whether it ran alone or with the others.
  // Scale scenarios bring their own documents, so on their own they skip it.
  const room = playPerformanceRoom();
  const cdp = await page.context().newCDPSession(page);
  if (SCALE.length > 0) {
    await observeResponsiveness(page);
    await cdp.send("Performance.enable");
    if (PROFILE_DIR) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
    }
  }
  await test.step(
    "open the profiling project",
    async () => {
      await openMinimalTestProject(page, await profileProjectFiles());
      await openMainScene(page);
      if (!SCALE_ONLY) await setPreviewScene(page, room, 120_000);
      await expect(page.getByTestId("viewport-panel")).toHaveAttribute(
        "data-scene-ready",
        "true",
        { timeout: 120_000 },
      );
      expect(
        await page.evaluate(
          () => (globalThis as unknown as ProfileHost).__hapticTest.renderProfile().enabled,
        ),
        "The artifact must be built with VITE_REACT_PROFILING=true so test-mode Profilers mount",
      ).toBe(true);
      // Dock panels render through Dockview portals; their regions must report
      // like the document regions do, or per-panel attribution is silently lost.
      expect(
        await page.evaluate(
          () =>
            (globalThis as unknown as ProfileHost).__hapticTest.renderProfile()
              .regions["panel:viewport"]?.commits ?? 0,
        ),
        "Dock panels must report panel:<component> Profiler regions",
      ).toBeGreaterThan(0);
    },
    { timeout: SETUP_TIMEOUT_MS },
  );

  const measurements: Measurement[] = [];
  const record = async (measurement: Measurement) => {
    measurements.push(measurement);
    await testInfo.attach(`editor-edit-profile-${measurement.scenario}`, {
      body: JSON.stringify(
        { ...measurement, summary: summarize(measurement.profile, measurement.edits) },
        null,
        2,
      ),
      contentType: "application/json",
    });
    // The next invocation replaces Playwright's report; the log line keeps this window.
    console.log(
      `[editor-edit-profile:${measurement.scenario}] ${JSON.stringify(scenarioSummary(measurement))}`,
    );
  };

  const scaleWindow: ScaleWindow = async (name, unit, edits, action) =>
    record(await measureScale(page, cdp, name, unit, edits, action));
  const scenarios: Record<ScenarioId, () => Promise<void>> = {
    // Background commits with no input, for scaling the edit windows.
    idle: async () => {
      await record(
        await measure(page, "idle", "window", 1, () => page.waitForTimeout(IDLE_MS)),
      );
    },

    // Scene Details numeric edits on the active scene.
    scene: async () => {
      await page.getByTestId("tree-row-actor:Floor").click({ timeout: ACTION_TIMEOUT_MS });
      const positionX = page.getByTestId("property-actor-position-x");
      await expect(positionX).toBeVisible();
      const sceneValues = Array.from({ length: EDITS }, (_, index) => String((index + 1) * 0.5));
      await record(
        await measure(page, "scene-details-numeric", "edit", EDITS, async () => {
          for (const value of sceneValues) {
            await positionX.fill(value);
            await positionX.press("Tab");
            await expect(positionX).toHaveValue(value);
          }
        }),
      );
      const floorX = await page.evaluate(
        () =>
          (globalThis as unknown as ProfileHost).__hapticTest
            .activeSceneContent()
            ?.actors.find((actor) => actor.id === "Floor")?.transform.position[0] ?? null,
      );
      expect(floorX).toBe(Number(sceneValues.at(-1)));
    },

    // Class graph node data edits (Make Float default in the Details panel).
    graph: async () => {
      await openAssetFromBrowser(page, MAIN_CLASS_FILE);
      const valueNode = page.locator('.react-flow__node[data-id="value-0"]');
      await expect(valueNode).toBeVisible({ timeout: DOCUMENT_OPEN_TIMEOUT_MS });
      // The measured graph is every card mounted with none covering another;
      // a card over value-0 would intercept the selection click.
      await expect
        .poll(() => graphLayout(valueNode), {
          message: "Main Class fixture graph: every node mounted and no cards overlapping",
          timeout: ACTION_TIMEOUT_MS,
        })
        .toEqual({ nodes: GRAPH_NODES, overlaps: [] });
      await valueNode.click({ timeout: ACTION_TIMEOUT_MS });
      const literalInput = page.getByTestId("inspector-pin-defaults").getByTestId("property-in");
      await expect(literalInput).toBeVisible();
      const graphValues = Array.from({ length: EDITS }, (_, index) => String(100 + index));
      await record(
        await measure(page, "class-graph-node-data", "edit", EDITS, async () => {
          for (const value of graphValues) {
            await literalInput.fill(value);
            await literalInput.press("Tab");
            await expect(literalInput).toHaveValue(value);
          }
        }),
      );
    },

    // Typing a search into the Content Browser grid.
    "content-browser": async () => {
      await openContentBrowser(page);
      await selectContentBrowserAssetsFolder(page);
      const search = page.getByTestId("content-browser-search");
      await search.fill("", { timeout: ACTION_TIMEOUT_MS });
      await record(
        await measure(page, "content-browser-search", "keystroke", SEARCH.length, async () => {
          await search.pressSequentially(SEARCH, { delay: 60 });
          await expect(search).toHaveValue(SEARCH);
        }),
      );
      if (SEARCH === "PerfClass1") {
        await expect(page.locator(`[data-asset-path="${classFile(15)}"]`)).toBeVisible();
        await expect(page.locator(`[data-asset-path="${classFile(25)}"]`)).toHaveCount(0);
      }
    },

    // One Tilemap brush stroke across a row of cells.
    tilemap: async () => {
      await openAssetFromBrowser(page, TILEMAP_FILE);
      await expect(page.getByTestId("document-workspace-tilemap")).toBeVisible({
        timeout: DOCUMENT_OPEN_TIMEOUT_MS,
      });
      await page.getByTestId("tilemap-palette-tile-1").click({ timeout: ACTION_TIMEOUT_MS });
      await page.getByTestId("tilemap-tool-brush").click({ timeout: ACTION_TIMEOUT_MS });
      const canvas = page.getByTestId("tilemap-paint-canvas");
      await expect(canvas).toHaveAttribute("data-tool", "brush");
      await expect(canvas).toHaveAttribute("data-gid", "1");
      const cellSize = Number(await canvas.getAttribute("data-cell-size"));
      const box = await canvas.boundingBox();
      expect(cellSize).toBeGreaterThan(0);
      expect(box).toBeTruthy();
      // Bottom-row cell centres, relative to the canvas.
      const cell = (index: number) => ({
        x: index * cellSize + cellSize / 2,
        y: box!.height - cellSize / 2,
      });
      // page.mouse skips hit testing: first check that both ends of the stroke
      // reach the canvas rather than an element over it.
      for (const index of [0, STROKE_CELLS - 1]) {
        await canvas.click({ position: cell(index), trial: true, timeout: ACTION_TIMEOUT_MS });
      }
      const at = (index: number) => ({ x: box!.x + cell(index).x, y: box!.y + cell(index).y });
      await record(
        await measure(page, "tilemap-paint-stroke", "stroke", 1, async () => {
          await page.mouse.move(at(0).x, at(0).y);
          await page.mouse.down();
          for (let index = 1; index < STROKE_CELLS; index += 1) {
            await page.mouse.move(at(index).x, at(index).y, { steps: 2 });
          }
          await page.mouse.up();
          await expect.poll(() => tileAt(page, STROKE_CELLS - 1, 0)).toBe(1);
        }),
      );
      expect(await tileAt(page, 0, 0)).toBe(1);
    },

    "scene-scale": () => sceneScale(page, scaleWindow),
    "scene-delete-scale": () => sceneDeleteScale(page, scaleWindow),
    "graph-scale": () => graphScale(page, scaleWindow),
    "content-browser-scale": () => contentBrowserScale(page, scaleWindow),
  };

  for (const id of SCENARIOS.selected) {
    await test.step(`scenario: ${id}`, scenarios[id], {
      timeout: SCALE.some((scale) => scale === id) ? SCALE_SCENARIO_TIMEOUT_MS : SCENARIO_TIMEOUT_MS,
    });
  }

  const report = {
    qualification:
      "React commit counts and Profiler durations per editor edit in a React profiling build on this machine. A comparison aid between revisions, not a device measurement; no thresholds.",
    label: process.env.HAPTIC_PERF_LABEL ?? null,
    browserProject: testInfo.project.name,
    browserVersion: page.context().browser()?.version() ?? null,
    viewportCss: page.viewportSize(),
    selectedScenarios: SCENARIOS.selected,
    fixture: {
      ...(SCALE.length > 0
        ? { scale: { actors: SCALE_ACTORS, selection: SCALE_SELECTION, graphNodes: SCALE_GRAPH_NODES, assets: SCALE_ASSETS } }
        : {}),
      sceneActors: room.actors.length,
      graphNodes: GRAPH_NODES,
      extraClasses: EXTRA_CLASSES,
      search: SEARCH,
      strokeCells: STROKE_CELLS,
    },
    quietMs: QUIET_MS,
    pageErrors: errors,
    scenarios: measurements.map(scenarioSummary),
  };
  await testInfo.attach("editor-edit-profile", {
    body: JSON.stringify(report, null, 2),
    contentType: "application/json",
  });
  console.log(`[editor-edit-profile] ${JSON.stringify(report)}`);
  for (const measurement of measurements.filter(({ scenario }) => !scenario.endsWith("idle") && !scenario.endsWith("-pan") && !scenario.endsWith("-zoom"))) {
    expect(measurement.profile.commits, measurement.scenario).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});
