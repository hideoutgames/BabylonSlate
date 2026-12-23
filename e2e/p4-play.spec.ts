import { WEBKIT_SMOKE_TAG } from "./ipad-tag";
import { createContentBrowserAsset, openMainScene, openTestProject, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay, dropEditorWorldDuringPlay, openPlayTool, openStatsTimings, waitForPlayLoaded, waitForPlayOverlay } from "./play";
import { previewPhysicsScene } from "./preview-scene-fixture";
import { expectSpheresRollDownhill, setPreviewScene } from "./preview-parity";
import { expect, test } from "./profile-context";
import { unsavedPlayDialog } from "./unsaved-play";

const editorQuiet = (page: import("@playwright/test").Page) =>
  page.evaluate(() => (globalThis as { __hapticTest?: { editorQuiet(): boolean } }).__hapticTest?.editorQuiet() ?? null);

test.describe("P4 Play overlay and session report", () => {

  test("Play rolls all eight legacy duplicated spheres down an angled cube", async ({ page }) => {
    test.setTimeout(120_000);
    await openTestProject(page);
    await openMainScene(page);
    await setPreviewScene(page, previewPhysicsScene());
    await clickPlayAndWaitForOverlay(page);
    await expectSpheresRollDownhill(page.getByTestId("play-overlay"));
    await page.getByTestId("play-overlay-close").click();
  });

  test("Play opens overlay; fixture throw shows report and focuses node", { tag: WEBKIT_SMOKE_TAG }, async ({
    page,
  }) => {
    await openTestProject(page, "/?test=1&previewThrow=1");

    await openMainScene(page);

    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("play-canvas")).toBeVisible();
    // The game covers the editor, which stays loaded but quiet until Play stops.
    expect(await editorQuiet(page)).toBe(true);
    await expect(page.getByTestId("play-frame-cap")).toHaveCount(0);
    // Play tools are icon buttons named by their aria-label.
    await expect(page.getByTestId("play-overlay-pause")).toHaveAttribute("aria-label", "Pause");
    await expect(page.getByTestId("play-overlay-close")).toHaveAttribute("aria-label", "Stop");
    // Stats and one button for the debug tools stand between Pause and Stop.
    await expect(page.getByTestId("play-stats-toggle")).toHaveAttribute("aria-label", "Stats");
    await expect(page.getByTestId("play-tools-open")).toHaveAttribute("aria-label", "Debug Tools");
    await expect(page.getByRole("toolbar", { name: "Play Controls" }).getByRole("button")).toHaveCount(4);
    await expect(page.getByTestId("stats-hud")).toBeHidden();
    // Stats is the plain frame rate until its arrow opens the timings; the game keeps the keyboard.
    await page.getByTestId("play-stats-toggle").click();
    await expect(page.getByTestId("play-fps")).toBeVisible();
    await expect(page.getByTestId("stats-hud-numbers")).toHaveCount(0);
    await page.getByRole("button", { name: "Show Timings" }).click();
    await expect(page.getByTestId("stats-hud-numbers")).toBeVisible();
    await expect(page.getByTestId("play-canvas")).toBeFocused();

    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("preview-session-report")).toBeVisible();
    expect(await editorQuiet(page)).toBe(false);
    await expect(page.getByTestId("play-last-runtime")).toHaveAttribute(
      "data-mode",
      /^(worker|in-process)$/,
    );
    // Groups start collapsed; the fixture names no project asset.
    await expect(page.getByTestId("session-report-row")).toHaveCount(0);
    await page.getByTestId("session-report-group-toggle").click();
    await page.getByTestId("session-report-row").click();
    await expect(page.getByTestId("focused-graph-node")).toHaveAttribute(
      "data-node-id",
      "throw-node",
    );
  });

  test("Stats fills whole columns beside the toolbar, its numbers on one edge, on a desktop and on a phone held either way", async ({ page }) => {
    test.setTimeout(120_000);
    await openTestProject(page);
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    await waitForPlayLoaded(page);
    await openStatsTimings(page);
    // Every section: more than one column holds on a phone.
    await page.getByTestId("stats-hud-details").click();
    await expect(page.getByTestId("stats-hud-group-threads")).toBeAttached();
    const layout = () => page.evaluate(() => {
      const rect = (element: Element) => element.getBoundingClientRect();
      const hud = document.querySelector('[data-testid="stats-hud"]')!;
      const toolbar = rect(document.querySelector('[role="toolbar"][aria-label="Play Controls"]')!);
      const area = rect(hud);
      const blocks = [...hud.querySelectorAll(".stats-hud-block")].map((block) => ({ box: rect(block), numbers: [...block.querySelectorAll(".stats-hud-value")] }));
      // A column past the last whole one is not shown.
      const shown = blocks.filter(({ box }) => box.left < area.right - 1);
      const column = shown[0]!.box.width;
      return {
        columns: Math.round((area.width + 1) / (column + 1)),
        wholeColumns: Math.abs(((area.width + 1) / (column + 1)) % 1 - 0.5) > 0.49,
        cut: shown.filter(({ box }) => box.right > area.right + 0.5 || box.bottom > innerHeight || box.right > innerWidth).length,
        underToolbar: shown.filter(({ box }) => box.right > toolbar.left && box.left < toolbar.right && box.bottom > toolbar.top && box.top < toolbar.bottom).length,
        offEdge: shown.flatMap(({ box, numbers }) => numbers.filter((number) => Math.abs(box.right - 6 - rect(number).right) > 0.5)).length,
        // Either is composed again for every frame of the game behind it.
        composed: [hud, ...hud.querySelectorAll("*")].filter((element) => getComputedStyle(element).backdropFilter !== "none").length,
      };
    });
    const fits = { wholeColumns: true, cut: 0, underToolbar: 0, offEdge: 0, composed: 0 };
    for (const [size, columns] of [[{ width: 1280, height: 720 }, 5], [{ width: 844, height: 390 }, 3], [{ width: 390, height: 844 }, 2]] as const) {
      await page.setViewportSize(size);
      await expect.poll(layout, { message: `${size.width} x ${size.height}` }).toEqual({ ...fits, columns });
    }
    await page.getByTestId("play-overlay-close").click();
  });

  test("Escape stops Play like Stop; with the console open it closes the console first", async ({ page }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await openMainScene(page);
    const tick = () => page.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { tickIndex(): number } }).__hapticPlayTest.tickIndex());
    const startPlay = async () => {
      await clickPlayAndWaitForOverlay(page);
      await waitForPlayLoaded(page, 60_000);
      await expect.poll(tick, { timeout: 30_000 }).toBeGreaterThan(2);
    };

    // From the game: the overlay closes and the editor wakes, as after Stop.
    await startPlay();
    await expect(page.getByTestId("play-canvas")).toBeFocused();
    expect(await editorQuiet(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(() => editorQuiet(page)).toBe(false);

    // In the console, Escape closes it and Play continues; the next Escape stops.
    await startPlay();
    await openPlayTool(page, "console");
    await expect(page.getByTestId("debug-console-input")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("debug-console")).toHaveCount(0);
    const afterConsole = await tick();
    await expect.poll(tick).toBeGreaterThan(afterConsole + 2);
    await expect(page.getByTestId("play-overlay")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
  });

  for (const path of ["kept", "released"] as const) test(`repeated Play cycles keep live mesh and texture counts stable, the editor's view ${path}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    // The editor keeps its Scene view under Play unless Drop Editor World During Simulation and Play is on.
    if (path === "released") await dropEditorWorldDuringPlay(page);
    await openTestProject(page);
    await openMainScene(page);
    const editorLoad = () => page.evaluate(() => {
      const host = globalThis as unknown as { __hapticEditorLoadTimings?: object; __editorLoads?: WeakSet<object>; __editorLoadCount?: number };
      const load = host.__hapticEditorLoadTimings;
      host.__editorLoads ??= new WeakSet();
      if (load && !host.__editorLoads.has(load)) {
        host.__editorLoads.add(load);
        host.__editorLoadCount = (host.__editorLoadCount ?? 0) + 1;
      }
      return host.__editorLoadCount ?? 0;
    });
    const loadsBefore = await editorLoad();
    const samples: Array<{ meshes: number; textures: number }> = [];
    for (let cycle = 0; cycle < 3; cycle += 1) {
      await clickPlayAndWaitForOverlay(page);
      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const host = globalThis as unknown as {
                __hapticPlayTest?: {
                  visuals: () => { slotId: number }[];
                  whenModelsReady: () => Promise<void>;
                  modelLoadCount: () => number;
                  rendering: () => { frameAdmission?: { worldLoading: boolean } } | null;
                  liveObjectCounts: () => {
                    meshes: number;
                    textures: number;
                  } | null;
                };
              };
              const api = host.__hapticPlayTest;
              // Counted once the world load has presented its first frame.
              if (!api || api.modelLoadCount() === 0 || api.rendering()?.frameAdmission?.worldLoading !== false) return false;
              await api.whenModelsReady();
              const visuals = api.visuals().length;
              const counts = api.liveObjectCounts();
              return (
                visuals >= 4 &&
                counts != null &&
                counts.meshes > 0 &&
                counts.textures > 0
              );
            }),
          { timeout: 15_000, intervals: [200, 200, 250] },
        )
        .toBe(true);
      const sample = await page.evaluate(async () => {
        const host = globalThis as unknown as {
          __hapticPlayTest?: {
            whenModelsReady: () => Promise<void>;
            liveObjectCounts: () => {
              meshes: number;
              textures: number;
            } | null;
          };
        };
        await host.__hapticPlayTest?.whenModelsReady();
        return host.__hapticPlayTest?.liveObjectCounts() ?? null;
      });
      expect(sample, `cycle ${cycle} live object counts`).not.toBeNull();
      expect(sample!.meshes).toBeGreaterThan(0);
      expect(sample!.textures).toBeGreaterThan(0);
      samples.push(sample!);
      // Every Play start publishes its phases, in order, so a slower phase shows in the report where it happened.
      const boot = await page.evaluate(() => (globalThis as unknown as {
        __hapticPlayTest: { bootTimings(): Record<string, number | null> | null };
      }).__hapticPlayTest.bootTimings());
      await testInfo.attach(`play-boot-${path}-${cycle}.json`, { body: JSON.stringify(boot, null, 1), contentType: "application/json" });
      const ordered = ["workerReadyMs", "sourcesAcquiredMs", "contentPreparedMs", "viewportsReleasedMs", "overlayMountedMs",
        "sessionStartMs", "workerPostedMs", "engineCreatedMs", "firstCommandMs", "sceneLoadingEndMs", "worldReadyMs"];
      const marks = ordered.map((phase) => boot?.[phase] ?? null);
      expect(marks, `cycle ${cycle} boot phases ${JSON.stringify(boot)}`).not.toContain(null);
      for (let index = 1; index < marks.length; index++) {
        expect(marks[index]!, `${ordered[index]} after ${ordered[index - 1]}`).toBeGreaterThanOrEqual(marks[index - 1]!);
      }
      await page.getByTestId("play-overlay-close").click();
      await expect(page.getByTestId("play-overlay")).toHaveCount(0);
      // Kept, the editor's view shows again as it was; released, Stop rebuilds it with one load.
      await waitForSceneViewportReady(page);
      await expect.poll(editorLoad).toBe(loadsBefore + (path === "released" ? cycle + 1 : 0));
    }
    expect(
      new Set(samples.map((sample) => sample.textures)).size,
      `texture samples ${JSON.stringify(samples)}`,
    ).toBe(1);
    const meshCounts = samples.map((sample) => sample.meshes);
    expect(Math.max(...meshCounts) - Math.min(...meshCounts)).toBeLessThanOrEqual(
      1,
    );
  });

  test("dirty graph Play shows the prepare dialog, then saves", async ({
    page,
  }) => {
    await openTestProject(page);
    await openMainScene(page);

    const nudged = await page.evaluate(async () => {
      const host = globalThis as unknown as {
        __hapticTest?: {
          ensureMainGraphOpen: () => Promise<boolean>;
          nudgeActiveGraphNode: () => Promise<boolean>;
          cancelDebouncedSave: () => void;
        };
      };
      if (!host.__hapticTest) return false;
      await host.__hapticTest.ensureMainGraphOpen();
      const ok = await host.__hapticTest.nudgeActiveGraphNode();
      host.__hapticTest.cancelDebouncedSave();
      return ok;
    });
    expect(nudged).toBe(true);

    await expect(page.getByTestId("save-all-project")).toBeEnabled();
    // Answer the prompt here: the shared handler waits for the prompt's exit
    // animation, and a fast save and compile can close the prepare dialog
    // before a poll sees it, so record its phases as they render instead.
    await page.removeLocatorHandler(unsavedPlayDialog(page));
    await page.getByTestId("play-preview").click();
    await expect(unsavedPlayDialog(page)).toBeVisible();
    await page.evaluate(() => {
      const phases: string[] = [];
      (globalThis as unknown as { preparePhases: string[] }).preparePhases = phases;
      new MutationObserver(() => {
        const dialog = document.querySelector('[data-testid="play-prepare-dialog"]');
        const phase = dialog && !dialog.closest("[data-closed]")
          ? dialog.querySelector('[data-testid="play-prepare-phase"]')?.textContent ?? ""
          : "";
        if (phase && phases.at(-1) !== phase) phases.push(phase);
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await page.getByTestId("play-unsaved-save").click();
    await waitForPlayOverlay(page);
    await expect(page.getByTestId("play-prepare-dialog")).toHaveCount(0);
    expect(
      await page.evaluate(() => (globalThis as unknown as { preparePhases: string[] }).preparePhases),
    ).toEqual([expect.stringMatching(/^Saving \d+ Documents?$/), "Compiling Graphs"]);

    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("save-all-project")).toBeDisabled();
  });

  test("Play from Scene boots the open tab; off uses project startup", async ({
    page,
  }) => {
    await openTestProject(page);
    await createContentBrowserAsset(page, "Scene", "LevelTwo");
    const guids = await page.evaluate(() => {
      const host = globalThis as unknown as {
        __hapticTest?: {
          guidForPath: (path: string) => string | null;
          projectStartupSceneGuid: () => string;
        };
      };
      return {
        open:
          host.__hapticTest?.guidForPath(
            "assets/LevelTwo.scene.hasset",
          ) ?? "",
        startup: host.__hapticTest?.projectStartupSceneGuid() ?? "",
      };
    });
    expect(guids.open.length).toBeGreaterThan(0);
    expect(guids.startup.length).toBeGreaterThan(0);
    expect(guids.open).not.toBe(guids.startup);

    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("play-overlay")).toHaveAttribute(
      "data-scene-guid",
      guids.open,
    );
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);

    await page.getByTestId("debug-menu").click();
    await page.getByTestId("play-from-scene-toggle").click();
    await page.keyboard.press("Escape");
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("play-overlay")).toHaveAttribute(
      "data-scene-guid",
      guids.startup,
    );
    await page.getByTestId("play-overlay-close").click();
  });
});
