import { readFile } from "node:fs/promises";
import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { decodeProjectZip } from "../packages/assets/src/hproject";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultScene, defaultExportPreset, MAIN_SCENE_FILE, PROJECT_FILE, type ProjectDocument, type ProjectSettings, type SerializedActor, type SerializedGraph, type SerializedScene } from "../packages/core/src/index";
import { serveExportFiles } from "./export-static-server";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";
import { saveAllIfEnabled } from "./save-all";

/** One game as the editor plays it, as its Preview Build, and as the two packages its Packaging dialog makes. */
export const HOSTS = ["Play", "Preview Build", "package with the debugger", "package"] as const;
export type HostName = (typeof HOSTS)[number];

export interface GameHost {
  name: HostName;
  page: Page;
  /** The page or frame the game is in. */
  root: Page | FrameLocator;
  canvas: Locator;
  /** A package's files by path; null in the editor's own hosts. */
  files: ReadonlyMap<string, Uint8Array> | null;
  /** What the game printed under `key` last; each print is a line of its own. */
  said(key: string): Locator;
  /** Starts the game again, as a player who closed it and comes back. */
  restart(): Promise<void>;
  /** Runs `read` in the game's own page. */
  evaluate<T, A>(read: (argument: A) => T, argument: A): Promise<T>;
}

export const LEVEL = "00000000-0000-4000-8000-000000000001";

export interface TestGame {
  /** Each Class by name: its graph, usually `onEvent`. */
  classes: Record<string, { guid: string; graph: SerializedGraph; parentClass?: string; dependencies?: string[] }>;
  /** The Classes of the startup Scene, where others are in a Scene that loads later. */
  trusts?: string[];
  /** The startup Scene's actors beside its camera. */
  actors: SerializedActor[];
  settings?: (settings: ProjectSettings) => void;
  scene?: (scene: SerializedScene) => void;
  /** What a person does in the editor before the game starts or is packaged, each time the project is opened; it is saved after. */
  author?: (page: Page) => Promise<void>;
  /** More files of the project, by path. */
  files?: (versions: ReturnType<typeof createDefaultMigrationRegistry>) => Promise<Record<string, Uint8Array>>;
}

/** Runs `body` on `event`; `say(key, value)` prints a line that the test reads. */
export function onEvent(event: string, body: string): SerializedGraph {
  return {
    nodes: [
      { id: "event", type: event, position: { x: 0, y: 0 }, data: {} },
      { id: "run", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: true, body: `
const say = (key, value) => ctx.print(key + ": " + (typeof value === "string" ? value : JSON.stringify(value)), key, 600, { x: 1, y: 1, z: 1, w: 1 });
${body}` } },
    ],
    edges: [{ id: "edge", source: "event", sourceHandle: "execOut", target: "run", targetHandle: "execIn" }],
  };
}

/** The project of `game`, as the editor stores it. */
export async function projectFiles(game: TestGame, bundleDebugger: boolean): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as ProjectDocument;
  game.settings?.(project.settings);
  project.settings.exportPresets = [{ ...defaultExportPreset(), ...project.settings.exportPresets[0], bundleDebugger }];
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  for (const [name, { guid, graph, parentClass = "Actor", dependencies = [] }] of Object.entries(game.classes)) files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({
    guid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
  }, { parentClass, dependencies }));
  const scene = createDefaultScene();
  scene.settings.environmentSource = "none";
  scene.settings.shadowOverrides = { enabled: false };
  scene.actors = [...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId), ...game.actors];
  game.scene?.(scene);
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: LEVEL, type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  for (const [path, bytes] of Object.entries(await game.files?.(versions) ?? {})) files.set(path, bytes);
  return files;
}

/** The Classes that the editor names as it asks for trust: those of the startup Scene. */
const asked = (game: TestGame) => game.trusts ?? Object.keys(game.classes).sort();

async function openProject(page: Page, game: TestGame, bundleDebugger: boolean): Promise<void> {
  await openMinimalTestProject(page, await projectFiles(game, bundleDebugger));
  await openMainScene(page);
  if (!game.author) return;
  await game.author(page);
  await saveAllIfEnabled(page);
}

/** What the Packaging dialog downloads, as a server would serve it. */
async function packageGame(page: Page): Promise<Map<string, Uint8Array>> {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("packaging").click();
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByTestId("packaging-package").click();
  await expect(page.getByTestId("packaging-dialog").getByRole("status")).toHaveText("Game package downloaded. Check your downloads.", { timeout: 60_000 });
  return new Map(decodeProjectZip(new Uint8Array(await readFile((await (await download).path())!))).map(({ path, data }) => [path, data]));
}

function gameHost(page: Page, name: HostName, root: Page | FrameLocator, canvas: string, restart: () => Promise<void>, files: GameHost["files"] = null): GameHost {
  return {
    name, page, root, canvas: root.getByTestId(canvas), restart, files,
    said: (key) => root.getByTestId("print-overlay").getByText(new RegExp(`^${key}: `)),
    evaluate: (read, argument) => root.locator("body").evaluate((_body, [source, value]) => (new Function(`return (${source})`)() as (argument: unknown) => never)(value), [read.toString(), argument] as const) as never,
  };
}

/** Plays `game` in every host, one after the other, and returns what `drive` found in each. */
export async function inEveryHost<T>(page: Page, game: TestGame, drive: (host: GameHost) => Promise<T>): Promise<Record<HostName, T>> {
  const found = {} as Record<HostName, T>;
  const host = (name: HostName, root: Page | FrameLocator, canvas: string, restart: () => Promise<void>, files: GameHost["files"] = null) => gameHost(page, name, root, canvas, restart, files);

  await openProject(page, game, false);
  await expectPlayRefusedUntilTrusted(page, asked(game));
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  found.Play = await drive(host("Play", page, "play-canvas", async () => {
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
    await clickPlayAndWaitForOverlay(page);
  }));
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0);

  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  const preview = async () => {
    await page.getByTestId("play-preview").click();
    await waitForPreviewBuildBoot(page);
  };
  const closePreview = async () => {
    await page.getByTestId("preview-build-close").click();
    await expect(page.getByTestId("preview-build-overlay")).toHaveCount(0);
  };
  await preview();
  found["Preview Build"] = await drive(host("Preview Build", page.frameLocator('[data-testid="preview-build-iframe"]'), "player-canvas", async () => {
    await closePreview();
    await preview();
  }));
  await closePreview();

  const packages: [HostName, Map<string, Uint8Array>][] = [["package", await packageGame(page)]];
  await openProject(page, game, true);
  await expectPlayRefusedUntilTrusted(page, asked(game));
  await trustProject(page);
  packages.unshift(["package with the debugger", await packageGame(page)]);
  for (const [name, files] of packages) {
    const server = await serveExportFiles(files, { honorRange: true });
    try {
      await page.goto(server.url);
      found[name] = await drive(host(name, page, "player-canvas", async () => { await page.reload(); }, files));
    } finally { await server.close(); }
  }
  return found;
}

/** Plays `game` in the editor alone and returns what `drive` found there. */
export async function inPlay<T>(page: Page, game: TestGame, drive: (host: GameHost) => Promise<T>): Promise<T> {
  await openProject(page, game, false);
  await expectPlayRefusedUntilTrusted(page, asked(game));
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  return drive(gameHost(page, "Play", page, "play-canvas", async () => {
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
    await clickPlayAndWaitForOverlay(page);
  }));
}

/** A Preview Build and both packages answer as Play does. */
export function expectAlike<T>(found: Record<HostName, T>): void {
  for (const name of HOSTS) expect<unknown>(found[name], name).toEqual(found.Play);
}
