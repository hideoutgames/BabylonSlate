import { expect, type ConsoleMessage, type Page } from "@playwright/test";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

/**
 * Dirty Play shows the Preparing Play dialog before `play-overlay`
 * mounts. Default Playwright visibility (5s) is too tight once save, compile,
 * and Play asset collection (including materials) finish. iPad landscape under
 * a full suite can stay on Compiling for tens of seconds.
 */
const PLAY_OVERLAY_TIMEOUT_MS = 60_000;
const PREVIEW_BUILD_TIMEOUT_MS = 60_000;

export async function waitForPlayOverlay(page: Page): Promise<void> {
  await expect(page.getByTestId("play-overlay")).toBeVisible({
    timeout: PLAY_OVERLAY_TIMEOUT_MS,
  });
}

/**
 * Open a debug tool over the running game, or switch the open panel to it. It opens over the lower half, so the game and
 * its toolbar stay in reach; `fullScreen` leaves it as the editor opens it. The toolbar's button says whether the panel
 * is open: a panel that is closing stays visible until a later frame, which a slow GPU can hold back for long.
 */
export async function openPlayTool(page: Page, tool: "console" | "inspector" | "profiler", { fullScreen = false } = {}): Promise<void> {
  const panel = page.locator("[data-tool]");
  const toggle = page.getByTestId(/^(?:play|preview-build)-tools-open$/);
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  await expect(panel).toBeVisible();
  if ((await panel.getAttribute("data-tool")) !== tool) await page.getByTestId(`play-panel-tab-${tool}`).click();
  const opened = page.locator(`[data-tool="${tool}"]`);
  await expect(opened).toBeVisible();
  // In this panel only: the one its tab took the place of has the same button until it is gone.
  const half = opened.getByRole("button", { name: "Half Height" });
  if (!fullScreen && (await half.isVisible())) await half.click();
}

/** Show Stats over the running game, opened from the plain frame rate to its timings. */
export async function openStatsTimings(page: Page): Promise<void> {
  await page.getByTestId("play-stats-toggle").click();
  await page.getByRole("button", { name: "Show Timings" }).click();
  await expect(page.getByTestId("stats-hud-numbers")).toBeVisible();
}

/**
 * Wait until Play or Simulate has no Scene or Scene Layer load in progress. Play shows no loading dialog: the overlay
 * root publishes the load (`data-scene-loading`, `data-scene-load-phase`, `data-scene-load-progress`) as the packaged
 * player's root does. A failed load ends Play, so the wait then fails on the missing overlay.
 */
export async function waitForPlayLoaded(page: Page, timeout = 60_000): Promise<void> {
  await expect(page.getByTestId("play-overlay")).toHaveAttribute("data-scene-loading", "false", { timeout });
}

/** Click Play and wait until the overlay is up, including a prepare dialog. */
export async function clickPlayAndWaitForOverlay(page: Page): Promise<void> {
  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("play-preview").click();
  await waitForPlayOverlay(page);
}

type SimulationTestHost = typeof globalThis & {
  __hapticSimulationTest: { start(): Promise<void> };
  __hapticPlayTest: { tickIndex(): number };
};

/** Start a Simulation and wait until its Scene has loaded and the session has ticked. */
export async function startSimulation(page: Page): Promise<void> {
  await page.evaluate(() => (globalThis as SimulationTestHost).__hapticSimulationTest.start());
  await expect(page.getByTestId("play-overlay")).toHaveAttribute("data-mode", "simulate", { timeout: 60_000 });
  await waitForPlayLoaded(page);
  await expect
    .poll(() => page.evaluate(() => (globalThis as SimulationTestHost).__hapticPlayTest.tickIndex()), { timeout: 30_000 })
    .toBeGreaterThan(2);
}

/** Run a command in the Play overlay's console and close the console. */
export async function runConsoleCommand(page: Page, command: string): Promise<void> {
  await openPlayTool(page, "console");
  await page.getByTestId("debug-console-input").fill(command);
  await page.getByTestId("debug-console-submit").click();
  await page.keyboard.press("Escape");
}

type PreviewPlayerState = {
  booted: string | null;
  ticks: number;
  sceneLoading: string | null;
  error: string | null;
  hostError: string | null;
};

const previewPlayerRoot = (page: Page) =>
  page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-root");

/** The player root's boot attributes and the host's error banner; null while the page cannot answer. */
async function previewPlayerState(page: Page): Promise<PreviewPlayerState | null> {
  try {
    const state = await previewPlayerRoot(page).evaluate(
      (root) => ({
        booted: root.dataset.booted ?? null,
        ticks: Number(root.dataset.ticks ?? 0),
        sceneLoading: root.dataset.sceneLoading ?? null,
        error: root.dataset.error ?? null,
      }),
      undefined,
      { timeout: 5_000 },
    );
    const banner = page.getByTestId("preview-build-error");
    const hostError = (await banner.count()) > 0 ? await banner.first().innerText({ timeout: 5_000 }) : null;
    return { ...state, hostError };
  } catch {
    // A page whose thread is held cannot answer; the next poll asks again.
    return null;
  }
}

/**
 * Preview Build packs on the main thread (software GL may transcode PNG).
 * Wait for the overlay, then for the iframe player to be booted with its Scene
 * loaded — not for both inside one 30s `data-booted` assertion from the Preview
 * click.
 *
 * The player reports `data-booted` from its first tick, while its Scene is still
 * loading, and software GL links the Scene's effects on the page's only thread
 * for many seconds, so an assertion made in that window cannot be answered
 * within the 5 s default. The wait polls one snapshot instead, and fails at once
 * with it when the host shows an error, the player records a launch error, or
 * the player stops after ticking (a failed Scene load stops the player and
 * resets `data-booted`, without `data-error`).
 */
export async function waitForPreviewBuildBoot(page: Page) {
  await expect(page.getByTestId("preview-build-overlay")).toBeVisible({
    timeout: PREVIEW_BUILD_TIMEOUT_MS,
  });
  const seen: { state: PreviewPlayerState | null } = { state: null };
  // The player logs why a Scene load failed before it stops.
  const playerErrors: string[] = [];
  const collect = (message: ConsoleMessage) => {
    const text = message.text();
    if (message.type() === "error" && text.startsWith("[player]")) playerErrors.push(text.split("\n")[0]!);
  };
  page.on("console", collect);
  try {
    await expect
      .poll(
        async () => {
          const state = await previewPlayerState(page);
          if (!state) return false;
          seen.state = state;
          if (state.hostError !== null) throw new Error(`Preview Build reported an error: ${state.hostError}`);
          if (state.error) throw new Error(`The Preview Build player failed to start: ${state.error}`);
          if (state.ticks > 0 && state.booted === "false")
            throw new Error("The Preview Build player stopped after it ticked, as a failed Scene load leaves it");
          return state.booted === "true" && state.sceneLoading === "false";
        },
        { timeout: PREVIEW_BUILD_TIMEOUT_MS },
      )
      .toBe(true);
  } catch (error) {
    throw new Error(
      `Preview Build player did not boot and finish loading its Scene: ${error instanceof Error ? error.message : String(error)}; last state ${JSON.stringify(seen.state)}; player errors ${JSON.stringify(playerErrors)}`,
      { cause: error },
    );
  } finally {
    page.off("console", collect);
  }
  return previewPlayerRoot(page);
}

/**
 * Turn on Engine Settings' Drop Editor World During Simulation and Play for every load: Play and Simulation release the
 * editor's Scene viewports and rebuild them after Stop instead of keeping them paused.
 */
export async function dropEditorWorldDuringPlay(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, dropEditorWorldDuringPlay: true }));
    } catch {
      // Frames without storage (about:blank) keep their defaults.
    }
  }, "haptic:engine-settings");
}
