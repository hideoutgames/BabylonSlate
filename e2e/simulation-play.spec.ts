import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { GameSessionState } from "../apps/editor/src/services/game-session-owner";
import type { EngineSceneDiagnostics } from "../apps/editor/src/testing/viewport-proof";
import { MAIN_SCENE_FILE, type SerializedScene } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, openTestProject } from "./open-test-project";
import { dropEditorWorldDuringPlay, openPlayTool, waitForPlayLoaded } from "./play";
import { setPreviewScene } from "./preview-parity";
import { previewPhysicsScene, previewPlacementScene } from "./preview-scene-fixture";
import { readSaveAllDiagnostics } from "./save-all";
import { simulationParticleProject } from "./simulation-particle-fixture";
import { simulationPickProject } from "./simulation-pick-fixture";

type RuntimeVisual = { slotId: number; name: string; visible: boolean; position: number[] };
type TestHost = typeof globalThis & {
  __hapticSimulationTest: { start(): Promise<void>; state(): GameSessionState };
  __hapticPlayTest: {
    tickIndex(): number;
    runtimeMode(): string | null;
    actorPositions(): { slotId: number; x: number; y: number; z: number }[];
    visuals(): RuntimeVisual[];
  };
  __hapticTest: {
    activeSceneContent(): SerializedScene | null;
    readAssetChunk(path: string, chunkId: string): Promise<Uint8Array | null>;
    injectTestGamepad(pad: { index: number; axes: number[]; buttons: number[] } | null): void;
    editorQuiet(): boolean;
  };
  __hapticViewportTest: { engineSceneDiagnostics(): Promise<EngineSceneDiagnostics | null> };
  __hapticParticleStats?: { systems: number; playing: number; gpuSystems: number };
};

async function state(page: Page) {
  return page.evaluate(() => (globalThis as TestHost).__hapticSimulationTest.state());
}
async function content(page: Page) {
  return page.evaluate(() => (globalThis as TestHost).__hapticTest.activeSceneContent());
}
async function tick(page: Page) {
  return page.evaluate(() => (globalThis as TestHost).__hapticPlayTest.tickIndex());
}
async function visuals(page: Page) {
  return page.evaluate(() => (globalThis as TestHost).__hapticPlayTest.visuals());
}
async function savedSceneBytes(page: Page) {
  return page.evaluate(async path => {
    const bytes = await (globalThis as TestHost).__hapticTest.readAssetChunk(path, "document");
    return bytes ? Array.from(bytes) : null;
  }, MAIN_SCENE_FILE);
}

/** Only launch uses the temporary test entry. Every subsequent action uses editor chrome. */
async function startSimulation(page: Page, { keeps = false } = {}) {
  const previous = await state(page);
  await page.evaluate(() => (globalThis as TestHost).__hapticSimulationTest.start());
  await expect(page.getByTestId("play-overlay")).toHaveAttribute("data-mode", "simulate", { timeout: 60_000 });
  await expect(page.getByTestId("play-overlay")).toHaveCount(1);
  await expect(page.getByTestId("play-canvas")).toBeVisible();
  // Game input goes to the canvas as the session starts; the Scene presents once its load finishes.
  await waitForPlayLoaded(page, 60_000);
  const viewport = await page.getByTestId("viewport-panel").boundingBox();
  const gameCanvas = await page.getByTestId("play-canvas").boundingBox();
  expect(viewport).not.toBeNull();
  expect(gameCanvas).not.toBeNull();
  expect(gameCanvas!.x).toBeGreaterThanOrEqual(viewport!.x - 1);
  expect(gameCanvas!.y).toBeGreaterThanOrEqual(viewport!.y - 1);
  expect(gameCanvas!.x + gameCanvas!.width).toBeLessThanOrEqual(viewport!.x + viewport!.width + 1);
  expect(gameCanvas!.y + gameCanvas!.height).toBeLessThanOrEqual(viewport!.y + viewport!.height + 1);
  await expect(page.getByTestId("simulation-session-stop")).toHaveAccessibleName(`Stop Simulation and ${keeps ? "Keep" : "Discard"} Changes`);
  await expect.poll(() => state(page)).toMatchObject({ generation: previous.generation + 1, mode: "simulate", lifecycle: "running", quarantined: false });
  await expect.poll(() => tick(page), { timeout: 30_000 }).toBeGreaterThan(2);
  // A Simulation runs inside the editor, which keeps working.
  expect(await page.evaluate(() => (globalThis as TestHost).__hapticTest.editorQuiet())).toBe(false);
}
async function enterEdit(page: Page) {
  const input = page.getByTestId("simulation-input-mode");
  await expect(input).toHaveAttribute("data-input-mode", "game");
  await input.click();
  await expect(input).toHaveAttribute("data-input-mode", "edit");
  await expect(page.getByTestId("simulation-outliner")).toBeVisible();
  await expect(page.getByTestId("simulation-inspector")).toBeVisible();
}
async function pause(page: Page) {
  await page.getByTestId("simulation-pause").click();
  await expect(page.getByTestId("simulation-pause")).toHaveAccessibleName("Resume");
  await expect.poll(async () => (await state(page)).lifecycle).toBe("paused");
}
/** `viewportReloaded: false` leaves Stop's restored authoring viewport still loading. */
async function stopSimulation(page: Page, { viewportReloaded = true } = {}) {
  await page.getByTestId("simulation-session-stop").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
  // UI closure is insufficient: idle is admitted only after the native release promise.
  await expect.poll(() => state(page), { timeout: 30_000 }).toMatchObject({ mode: null, lifecycle: "idle", quarantined: false, error: null });
  if (viewportReloaded) await expect(page.getByTestId("viewport-panel")).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
}
async function selectRuntimeActor(page: Page, name: string) {
  await page.getByTestId("simulation-outliner").getByText(name, { exact: true }).click();
  await expect(page.getByTestId("simulation-inspector").getByRole("textbox", { name: "Position X", exact: true })).toBeEnabled();
}
async function editRuntimePosition(page: Page, axis: "X" | "Y" | "Z", value: number) {
  const inspector = page.getByTestId("simulation-inspector");
  const field = inspector.getByRole("textbox", { name: `Position ${axis}`, exact: true });
  await field.fill(String(value));
  await field.press("Tab");
  await expect(field).toHaveValue(String(value));
  await expect(inspector.getByRole("status").filter({ hasText: /^Applied$/ }).first()).toBeVisible();
}
async function pauseSamples(page: Page, frames = 30) {
  return page.evaluate(async count => {
    const api = (globalThis as TestHost).__hapticPlayTest;
    const samples = [];
    for (let frame = 0; frame < count; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      samples.push({ tick: api.tickIndex(), positions: api.actorPositions(), at: performance.now() });
    }
    return samples;
  }, frames);
}
async function evidence(page: Page, testInfo: TestInfo, additional: unknown) {
  const owner = await state(page);
  const engine = await page.evaluate(() => (globalThis as TestHost).__hapticViewportTest.engineSceneDiagnostics());
  await testInfo.attach("simulation-evidence", {
    body: JSON.stringify({ url: page.url(), browser: testInfo.project.name,
      buildKey: process.env.HAPTIC_TEST_BUILD_KEY, owner, engine, additional }),
    contentType: "application/json",
  });
}

test("Simulation hosts real gameplay, edits parent-local transforms while paused, and discards cleanly", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await openMinimalTestProject(page);
  await openMainScene(page);
  await setPreviewScene(page, previewPlacementScene());
  const baseline = await content(page);
  const saved = await savedSceneBytes(page);
  expect(saved).not.toBeNull();
  await startSimulation(page);
  const initialTick = await tick(page);
  await expect.poll(() => tick(page)).toBeGreaterThan(initialTick);
  await expect.poll(async () => (await visuals(page)).filter(visual => visual.visible).length).toBeGreaterThanOrEqual(3);
  await enterEdit(page);
  await pause(page);
  const pausedTick = await tick(page);
  await selectRuntimeActor(page, "Child Actor");
  await editRuntimePosition(page, "X", 900);
  // Parent x=-300 and edited local x=900 must produce world x=600, not x=900.
  await expect.poll(async () => (await visuals(page)).some(visual => visual.visible && Math.abs(visual.position[0]! - 600) < 0.001 && Math.abs(visual.position[1]! - 100) < 0.001)).toBe(true);
  expect((await visuals(page)).some(visual => Math.abs(visual.position[0]! + 300) < 0.001)).toBe(true);
  expect(await tick(page)).toBe(pausedTick);
  expect(await content(page)).toEqual(baseline);
  await expect(page.getByTestId("undo-document")).toBeDisabled();
  await testInfo.attach("paused-runtime-edit", { body: await page.screenshot(), contentType: "image/png" });
  await stopSimulation(page);
  expect(await content(page)).toEqual(baseline);
  expect((await readSaveAllDiagnostics(page)).dirty).toEqual([]);
  expect(await savedSceneBytes(page)).toEqual(saved);
  await evidence(page, testInfo, { initialTick, pausedTick, errors, persistedSceneUnchanged: true });
  expect(errors).toEqual([]);
});

test("Simulation discard preserves unsaved authoring content and the existing Undo/Redo step", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  await setPreviewScene(page, previewPlacementScene());
  const clean = await content(page);
  const saved = await savedSceneBytes(page);
  await page.getByTestId("tree-row-actor:material-actor").click();
  const authoredX = page.getByTestId("scene-details-panel").getByRole("textbox", { name: "Position X", exact: true });
  await authoredX.fill("-700");
  await authoredX.press("Tab");
  await expect.poll(async () => (await content(page))?.actors.find(actor => actor.id === "material-actor")?.transform.position[0]).toBe(-700);
  const before = await content(page);
  const dirtyBefore = (await readSaveAllDiagnostics(page)).dirty;
  expect(dirtyBefore.length).toBeGreaterThan(0);
  await startSimulation(page);
  await enterEdit(page);
  await pause(page);
  await selectRuntimeActor(page, "Material Actor");
  await editRuntimePosition(page, "X", 1200);
  await stopSimulation(page);
  expect(await content(page)).toEqual(before);
  expect((await readSaveAllDiagnostics(page)).dirty).toEqual(dirtyBefore);
  expect(await savedSceneBytes(page)).toEqual(saved);
  await page.getByTestId("undo-document").click();
  await expect.poll(() => content(page)).toEqual(clean);
  expect((await readSaveAllDiagnostics(page)).dirty).toEqual([]);
  await page.getByTestId("redo-document").click();
  await expect.poll(() => content(page)).toEqual(before);
  expect((await readSaveAllDiagnostics(page)).dirty).toEqual(dirtyBefore);
  await evidence(page, testInfo, { dirtyBefore, savedSceneUnchanged: true, priorUndoRedoPreserved: true });
});

test("Keep Simulation Changes brings what the game did back into the Scene as one Undo step", async ({ page }) => {
  test.setTimeout(150_000);
  await openTestProject(page);
  await openMainScene(page);
  await setPreviewScene(page, previewPhysicsScene());
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("engine-settings").click();
  await page.getByTestId("engine-settings-modal-category-debugger").click();
  await page.getByRole("switch", { name: "Keep Simulation Changes" }).click();
  await page.keyboard.press("Escape");
  const before = await content(page);
  await startSimulation(page, { keeps: true });
  await expect.poll(() => tick(page), { timeout: 30_000 }).toBeGreaterThan(30);
  // The capture comes from the editor's own game worker, which a game does not have.
  expect(await page.evaluate(() => (globalThis as TestHost).__hapticPlayTest.runtimeMode())).toBe("worker");
  await stopSimulation(page);
  const kept = await content(page);
  const moved = kept!.actors.filter((actor) => {
    const authored = before!.actors.find((entry) => entry.id === actor.id)!;
    return Math.abs(actor.transform.position[1] - authored.transform.position[1]) > 1;
  });
  expect(moved.length).toBeGreaterThan(0);
  await page.getByTestId("undo-document").click();
  await expect.poll(() => content(page)).toEqual(before);
});

test("Simulation keeps the editor's viewport, paused, and Stop shows it again without reloading it", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  await page.evaluate(() => {
    const host = globalThis as unknown as { __hapticEditorLoadTimings?: object; __markedEditorLoad?: object };
    host.__markedEditorLoad = host.__hapticEditorLoadTimings;
  });
  await startSimulation(page);
  await stopSimulation(page);
  await expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true");
  expect(await page.evaluate(() => {
    const host = globalThis as unknown as { __hapticEditorLoadTimings?: object; __markedEditorLoad?: object };
    return host.__hapticEditorLoadTimings !== host.__markedEditorLoad;
  }), "Stop reloaded the kept viewport").toBe(false);
});

test("A second Simulation reaches running while the viewport Stop restored is still loading", async ({ page }) => {
  test.setTimeout(180_000);
  // Only a dropped editor world is rebuilt after Stop.
  await dropEditorWorldDuringPlay(page);
  await openMinimalTestProject(page);
  await openMainScene(page);
  await startSimulation(page);
  await stopSimulation(page, { viewportReloaded: false });
  // Stop reloads the authoring Scene behind its own Scene Loading dialog; the next Simulation takes the viewport mid-load.
  await expect(page.getByTestId("viewport-panel")).toHaveAttribute("aria-busy", "true");
  await startSimulation(page);
  await stopSimulation(page);
});

test("Simulation Edit and Pause neutralize held gamepad input until a fresh transition", async ({ page }) => {
  test.setTimeout(180_000);
  // The normal Empty template supplies the established Move action and actor script.
  await openTestProject(page);
  await openMainScene(page);
  const inject = (axis: number | null) => page.evaluate(value => {
    (globalThis as TestHost).__hapticTest.injectTestGamepad(value === null ? null : { index: 0, axes: [value, 0, 0, 0], buttons: [0, 0, 0, 0] });
  }, axis);
  const moveX = async () => Number(await page.getByTestId("play-move-x").getAttribute("data-move-x"));
  await inject(0);
  await startSimulation(page);
  try {
    await inject(0.85);
    await expect.poll(moveX).toBeGreaterThan(0.5);
    await enterEdit(page);
    await expect.poll(moveX).toBe(0);
    await page.getByTestId("simulation-input-mode").click();
    await expect(page.getByTestId("simulation-input-mode")).toHaveAttribute("data-input-mode", "game");
    await expect.poll(moveX).toBe(0);
    // Returning does not reinterpret the original still-held gesture.
    const returnTick = await tick(page);
    await expect.poll(() => tick(page)).toBeGreaterThan(returnTick + 5);
    expect(await moveX()).toBe(0);
    await inject(0);
    const neutralTick = await tick(page);
    await expect.poll(() => tick(page)).toBeGreaterThan(neutralTick + 2);
    await inject(0.85);
    await expect.poll(moveX).toBeGreaterThan(0.5);
    await pause(page);
    await expect.poll(moveX).toBe(0);
    await page.getByTestId("simulation-pause").click();
    await expect.poll(async () => (await state(page)).lifecycle).toBe("running");
    await expect.poll(moveX).toBe(0);
    await inject(0);
    const resumedTick = await tick(page);
    await expect.poll(() => tick(page)).toBeGreaterThan(resumedTick + 2);
    await inject(0.85);
    await expect.poll(moveX).toBeGreaterThan(0.5);
    await stopSimulation(page);
  } finally { await inject(null); }
});

test("Only the Game / Edit toggle switches Simulation input; viewport clicks and the debug toolbar keep it", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  await startSimulation(page);
  const input = page.getByTestId("simulation-input-mode");
  const canvas = page.getByTestId("play-canvas");
  // A switch is asynchronous: let the session tick on, then read a settled toggle.
  const expectMode = async (mode: "game" | "edit") => {
    const from = await tick(page);
    await expect.poll(() => tick(page)).toBeGreaterThan(from + 5);
    await expect(input).toBeEnabled();
    await expect(input).toHaveAttribute("data-input-mode", mode);
    // Edit shows the transform tools in the viewport; Game does not.
    await expect(page.getByTestId("simulation-transform-translate")).toHaveCount(mode === "edit" ? 1 : 0);
  };
  const statsToggle = page.getByTestId("play-stats-toggle");
  const toggleStats = async (shown: boolean) => {
    await statsToggle.click();
    await expect(statsToggle).toHaveAttribute("aria-pressed", String(shown));
    if (shown) await expect.poll(async () => Number(await page.getByTestId("play-fps").getAttribute("data-fps") ?? "0")).toBeGreaterThan(0);
    else await expect(page.getByTestId("play-fps")).toBeHidden();
  };
  const runInConsole = async (line: string) => {
    await openPlayTool(page, "console");
    const consoleInput = page.getByTestId("debug-console-input");
    await expect(consoleInput).toBeFocused();
    await consoleInput.pressSequentially("wiref");
    // Tab completes in the console, and Escape closes it, rather than switching input or stopping.
    await consoleInput.press("Tab");
    await expect(consoleInput).toHaveValue(/^wireframe/);
    await consoleInput.fill(line);
    await consoleInput.press("Enter");
    await expect(page.getByTestId("debug-console-transcript").getByText(line, { exact: true }).last()).toBeVisible();
    await consoleInput.press("Escape");
    await expect(page.getByTestId("debug-console")).toHaveCount(0);
  };

  await expectMode("game");
  // Viewport clicks are game input: on the game view, and on the overlay strip above it.
  await canvas.click();
  await expect(canvas).toBeFocused();
  await expectMode("game");
  await page.getByTestId("play-overlay").click({ position: { x: 40, y: 6 } });
  await expectMode("game");
  await toggleStats(true);
  await expectMode("game");
  await toggleStats(false);
  await expectMode("game");
  await runInConsole("wireframe on");
  await expectMode("game");
  await canvas.click();
  await expect(canvas).toBeFocused();
  await expectMode("game");

  // The toggle switches both ways, and Edit survives the same clicks.
  await input.click();
  await expectMode("edit");
  await toggleStats(true);
  await expectMode("edit");
  await runInConsole("wireframe off");
  await expectMode("edit");
  await input.click();
  await expectMode("game");
  await expect(canvas).toBeFocused();
  await stopSimulation(page);
});

test("Tab from the game switches a Simulation to Edit; Escape stops it, after closing the console", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  const authored = await content(page);
  const input = page.getByTestId("simulation-input-mode");
  const canvas = page.getByTestId("play-canvas");
  const expectStopped = async () => {
    await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(() => state(page), { timeout: 30_000 }).toMatchObject({ mode: null, lifecycle: "idle", quarantined: false, error: null });
    await expect(page.getByTestId("viewport-panel")).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
    // The toolbar offers Play again and the authored Scene is back.
    await expect(page.getByTestId("simulation-session-stop")).toHaveCount(0);
    expect(await content(page)).toEqual(authored);
  };

  // Tab releases the game's keyboard to Edit and the Simulation keeps running.
  await startSimulation(page);
  await canvas.click();
  await expect(canvas).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(input).toHaveAttribute("data-input-mode", "edit");
  const editTick = await tick(page);
  await expect.poll(() => tick(page)).toBeGreaterThan(editTick + 2);
  expect((await state(page)).lifecycle).toBe("running");

  // Escape in the console closes it and the Simulation goes on; the next Escape stops it.
  await openPlayTool(page, "console");
  await expect(page.getByTestId("debug-console-input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("debug-console")).toHaveCount(0);
  const consoleTick = await tick(page);
  await expect.poll(() => tick(page)).toBeGreaterThan(consoleTick + 2);
  expect((await state(page)).lifecycle).toBe("running");
  await page.keyboard.press("Escape");
  await expectStopped();

  // In Game input, Escape from the game stops rather than switching to Edit.
  await startSimulation(page);
  await canvas.click();
  await expect(canvas).toBeFocused();
  await expect(input).toHaveAttribute("data-input-mode", "game");
  await page.keyboard.press("Escape");
  await expectStopped();
});

test("Simulation freezes real physics while Edit camera redraws and resumes without pause catch-up", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  await setPreviewScene(page, previewPhysicsScene());
  await startSimulation(page);
  await expect.poll(async () => (await visuals(page)).some(visual => Math.abs(visual.position[2]! + 1050) < 10 && visual.position[1]! < 780)).toBe(true);
  await enterEdit(page);
  await pause(page);
  const before = await pauseSamples(page, 2);
  const canvas = page.getByTestId("play-canvas");
  const imageBefore = await canvas.screenshot();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + bounds!.width * 0.55, bounds!.y + bounds!.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + bounds!.width * 0.7, bounds!.y + bounds!.height * 0.55, { steps: 8 });
  await page.mouse.up();
  const frozen = await pauseSamples(page);
  expect(frozen.every(sample => sample.tick === before.at(-1)!.tick)).toBe(true);
  expect(frozen.every(sample => JSON.stringify(sample.positions) === JSON.stringify(before.at(-1)!.positions))).toBe(true);
  const imageAfter = await canvas.screenshot();
  expect(imageAfter.equals(imageBefore), "The paused camera must produce a new visible frame").toBe(false);
  await testInfo.attach("paused-edit-camera", { body: imageAfter, contentType: "image/png" });
  // Step runs exactly one tick from the pause and leaves the Simulation paused.
  await page.getByTestId("simulation-step").click();
  await expect.poll(() => tick(page)).toBe(before.at(-1)!.tick + 1);
  const stepped = await pauseSamples(page, 10);
  expect(stepped.every(sample => sample.tick === before.at(-1)!.tick + 1)).toBe(true);
  const resumedAt = await page.evaluate(() => performance.now());
  await page.getByTestId("simulation-pause").click();
  await expect.poll(() => tick(page)).toBeGreaterThan(before.at(-1)!.tick);
  // Sample the first following browser frames: a pause interval must not become
  // hundreds of accumulated fixed steps in one resumed boundary. The game runs in
  // real time once resumed (60 Hz fixed steps), so slow software-GL frames add
  // the steps of the time since the resume, never the paused interval's.
  const resumed = await pauseSamples(page, 2);
  const runningSteps = Math.ceil((resumed[0]!.at - resumedAt) / (1000 / 60));
  expect(resumed[0]!.tick - before.at(-1)!.tick).toBeLessThan(30 + runningSteps);
  await stopSimulation(page);
  await evidence(page, testInfo, { pausedTick: before.at(-1)!.tick, resumedTick: resumed[0]!.tick, frozenSamples: frozen.length });
});

test("Simulation releases native scene owners across 20 sequential pause/edit/stop cycles", async ({ page }, testInfo) => {
  test.skip(process.env.HAPTIC_SIMULATION_LIFETIME !== "1", "Explicit lifetime qualification; not a routine browser correctness workload.");
  test.setTimeout(15 * 60_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  await setPreviewScene(page, previewPlacementScene());
  const nativeCounts = () => page.evaluate(async () => {
    const diagnostics = await (globalThis as TestHost).__hapticViewportTest.engineSceneDiagnostics();
    if (!diagnostics) return null;
    return { scenes: diagnostics.scenes.length,
      meshes: diagnostics.scenes.reduce((sum, scene) => sum + scene.meshCount, 0),
      cameras: diagnostics.scenes.reduce((sum, scene) => sum + scene.cameras.length, 0),
      shadows: diagnostics.scenes.reduce((sum, scene) => sum + scene.shadowGeneratorCount, 0) };
  });
  // Warm module code and bounded shared caches before choosing a stable baseline.
  await startSimulation(page);
  await enterEdit(page);
  await pause(page);
  await stopSimulation(page);
  const baseline = await nativeCounts();
  expect(baseline).not.toBeNull();
  const cycles = [];
  for (let cycle = 0; cycle < 20; cycle++) {
    await startSimulation(page);
    await enterEdit(page);
    await pause(page);
    await selectRuntimeActor(page, "Child Actor");
    await editRuntimePosition(page, "X", (cycle + 3) * 100);
    await stopSimulation(page);
    await expect.poll(nativeCounts, { timeout: 30_000 }).toEqual(baseline);
    cycles.push({ cycle: cycle + 1, owner: await state(page), native: await nativeCounts() });
  }
  await evidence(page, testInfo, { baseline, cycles,
    limitation: "Scene/camera/mesh/shadow counts and confirmed release only; this is not a heap, Worker-listener, GPU-byte, or device-performance qualification." });
});

test("Simulation redraws initialized GPU particles without advancing their visible state", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await openMinimalTestProject(page, await simulationParticleProject());
  await openMainScene(page);
  await startSimulation(page);
  const stats = () => page.evaluate(() => (globalThis as TestHost).__hapticParticleStats ?? null);
  await expect.poll(stats, { timeout: 30_000 }).toMatchObject({ systems: 1, playing: 1 });
  const native = await stats();
  if (native?.gpuSystems !== 1) {
    await evidence(page, testInfo, { native, unqualified: "This browser did not create the GPU particle owner." });
    await stopSimulation(page);
    test.skip(true, "Actual GPU particle support is required; CPU fallback cannot qualify the patched GPU render-only path.");
  }
  const pixels = () => page.getByTestId("play-canvas").evaluate(node => {
    const canvas = node as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = 256; copy.height = 144;
    const context = copy.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(canvas, 0, 0, 256, 144);
    const rgba = context.getImageData(0, 0, 256, 144).data;
    let redHash = 2166136261;
    let blueHash = 2166136261;
    let red = 0; let blue = 0;
    for (let y = 0; y < 144; y++) for (let x = 0; x < 256; x++) {
      const index = (y * 256 + x) * 4;
      const r = rgba[index]!; const g = rgba[index + 1]!; const b = rgba[index + 2]!;
      // Center strip contains the emitter, never the selected cube's gizmo; the
      // ratio excludes the orange selection outline (#ff8000) from the red particles.
      const isRed = y > 50 && y < 94 && r > 40 && r > g * 6 && r > b * 6;
      const isBlue = b > 40 && b > g * 2 && b > r * 2;
      red += Number(isRed); blue += Number(isBlue);
      redHash = Math.imul(redHash ^ Number(isRed), 16777619);
      blueHash = Math.imul(blueHash ^ Number(isBlue), 16777619);
    }
    return { red, blue, redHash: redHash >>> 0, blueHash: blueHash >>> 0 };
  });
  await expect.poll(async () => (await pixels()).red).toBeGreaterThan(10);
  const moving = await pixels();
  await expect.poll(async () => (await pixels()).redHash).not.toBe(moving.redHash);
  await enterEdit(page);
  await pause(page);
  await selectRuntimeActor(page, "Redraw Control");
  await editRuntimePosition(page, "X", -250);
  await pauseSamples(page, 2);
  const frozen = await pixels();
  expect(frozen.red).toBeGreaterThan(10);
  expect(frozen.blue).toBeGreaterThan(10);
  const pausedTick = await tick(page);
  const samples = [];
  for (const x of [-3, -2.5, -3, -2.5, -3, -2.5]) {
    await editRuntimePosition(page, "X", x);
    const previous = samples.at(-1) ?? frozen;
    await expect.poll(async () => (await pixels()).blueHash).not.toBe(previous.blueHash);
    const sample = await pixels();
    expect(sample.redHash, "Completed redraw must preserve visible GPU particle positions").toBe(frozen.redHash);
    expect(await tick(page)).toBe(pausedTick);
    samples.push(sample);
  }
  await testInfo.attach("gpu-particles-paused", { body: await page.screenshot(), contentType: "image/png" });
  await page.getByTestId("simulation-pause").click();
  await expect.poll(async () => (await pixels()).redHash).not.toBe(frozen.redHash);
  await stopSimulation(page);
  await expect.poll(stats).toMatchObject({ systems: 0, playing: 0, gpuSystems: 0 });
  await evidence(page, testInfo, { native, pausedTick, frozen, samples, errors,
    limitation: "Pixel reads are explicit correctness evidence, excluded from timing/performance qualification." });
  expect(errors).toEqual([]);
});

test("a tap in Simulation Edit selects the actor drawn under it, not the one whose rest shape is there", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page, await simulationPickProject());
  await openMainScene(page);
  await startSimulation(page);
  const canvas = page.getByTestId("play-canvas");
  /** The middle of what is drawn in pure blue or green, in the canvas's CSS pixels, or null when nothing is. */
  const drawnAt = (channel: "blue" | "green") => canvas.evaluate((node, channel) => {
    const source = node as HTMLCanvasElement, width = 320, height = 180;
    const copy = document.createElement("canvas");
    copy.width = width; copy.height = height;
    const context = copy.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(source, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    let x = 0, y = 0, count = 0;
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
      const index = (row * width + column) * 4, green = rgba[index + 1]!, blue = rgba[index + 2]!;
      if (channel === "blue" ? !(blue > 150 && green < 60) : !(green > 150 && blue < 60)) continue;
      x += column + 0.5; y += row + 0.5; count++;
    }
    const box = source.getBoundingClientRect();
    return count > 20 ? { x: x / count / width * box.width, y: y / count / height * box.height } : null;
  }, channel);
  await expect.poll(() => drawnAt("blue"), { timeout: 30_000 }).not.toBeNull();
  await enterEdit(page);
  const [blue, green] = [(await drawnAt("blue"))!, (await drawnAt("green"))!];
  // The blue box is drawn beside its rest shape, where the green one shows.
  expect(blue.x - green.x).toBeGreaterThan(50);
  const row = (name: string) => page.getByTestId("simulation-outliner").getByRole("treeitem", { name, exact: true });
  // The green one first: selected, the blue one has its transform tools at its rest place, over the green one.
  await canvas.click({ position: green });
  await expect(row("Box Behind")).toHaveAttribute("aria-selected", "true");
  await canvas.click({ position: blue });
  await expect(row("Shifted Box")).toHaveAttribute("aria-selected", "true");
  await stopSimulation(page);
});
