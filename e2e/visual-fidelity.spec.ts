import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { UNITS_PER_METRE, type QualityLevel, type SerializedScene } from "../packages/core/src/index";
import { openFeatureTestScene, seedEngineSettings, waitForTextureEncodes, waitForThumbnails, type FeatureTestSceneName } from "./feature-test-project";
import { replayFrames } from "./gl-frame-replay";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { setPreviewScene } from "./preview-parity";
import { installShaderTrial, tryShaders, type ShaderEdit } from "./shader-trial";
import { waitForIsolation } from "./snapshot-transport";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

/**
 * Pictures of what the starters look like, for judging a rendering change by eye. Opt-in: HAPTIC_VISUALS_PLAN (absolute
 * path of a JSON `Plan`) and HAPTIC_VISUALS_OUT (absolute folder). For each project of the plan it creates the starter
 * through the Create dialog, pictures the editor as it first opens, then opens and plays each scene, pauses it once its
 * `ticks` have run and pictures every view at every quality level, the baseline and each variant from that one moment.
 * Beside the pictures it writes `numbers.json`: each picture's luminance spread and clipped share, and with `cost` the
 * GPU time of each view's frames (`gl-frame-replay.ts`), the baseline between variants. `fixtures/visual-fidelity-plan.json`
 * is a small plan to start from. Run it on the machine's GPU:
 *   HAPTIC_VISUALS_PLAN=<plan> HAPTIC_VISUALS_OUT=<folder> HAPTIC_RENDER_NATIVE_GPU=1 pnpm run test:e2e \
 *     e2e/visual-fidelity.spec.ts --config playwright.perf.config.ts --project perf-gpu
 */
interface View {
  name: string;
  /** Metres. Without a position the game's own camera draws. */
  position?: [number, number, number];
  target?: [number, number, number];
  /** The body of a page function (as a variant's `page`) that returns `{ position, target }` in metres, for a view of something it finds. */
  place?: string;
  /** Vertical field of view in degrees; the game camera's when missing. */
  fieldOfView?: number;
  /** Variant labels this view leaves out. */
  skip?: string[];
}
interface Variant {
  label: string;
  commands?: string[];
  restore?: string[];
  /** Waits before the picture, for what follows a change over several frames (the light an Atmosphere gives). */
  settleMs?: number;
  /** The body of a page function given `scene`, `hooks`, `effects` (a patch over the effects in use) and `render` (one over the render block). */
  page?: string;
  restorePage?: string;
  /** Changes to the text of the shaders drawn with, undone after the picture (`shader-trial.ts`). */
  shaders?: ShaderEdit[];
}
interface ScenePlan {
  /** The body of a page function (as a variant's `page`) run once before the pictures; what it returns goes in `numbers.json`. */
  probe?: string;
  /** A Feature Test scene, or the starter's own scene when missing. */
  scene?: FeatureTestSceneName;
  /** The body of a function of `scene` (the saved Scene document) that edits it in place before it plays. */
  edit?: string;
  /** Distinguishes two entries of one scene in the picture names. */
  label?: string;
  views: View[];
  qualities: QualityLevel[];
  ticks?: number;
  /**
   * Runs the game on for this long after each quality change, so tiers show later moments. Give water a few seconds
   * (2500): its waves start again with a new level, and in a paused game they never do.
   */
  runMs?: number;
  commands?: string[];
  variants?: Variant[];
  /** Also time each view and variant: quality levels to time at. */
  cost?: QualityLevel[];
  /** Leave the pictures out (a cost run). */
  pictures?: boolean;
  /** Pictures the editor's own viewport of the scene. */
  editor?: boolean;
  /** Pictures the editor's own viewport from each view too, once Play stops. */
  editorViews?: boolean;
}
interface ProjectPlan {
  starter: "blank" | "empty" | "2d" | "feature-test";
  label?: string;
  viewport?: { width: number; height: number; scale: number };
  /** An iPad's view size, pixel ratio, touch points and user agent, so the engine takes its limits and resolution. */
  ipad?: boolean;
  scenes: ScenePlan[];
}
interface Plan { projects: ProjectPlan[] }

const IPAD_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const PLAN = process.env.HAPTIC_VISUALS_PLAN;
const OUT = process.env.HAPTIC_VISUALS_OUT;
const plan: Plan = PLAN && OUT ? JSON.parse(readFileSync(PLAN, "utf8")) as Plan : { projects: [] };

type Render = { effects: Record<string, unknown> } & Record<string, unknown>;
type Hooks = {
  tickIndex(): number;
  executeConsoleCommand(line: string): Promise<{ success: boolean; output?: string }>;
  rendering(): { presentation?: { drawn: number }; drawCalls?: number; settings?: unknown; gpuMs?: number | null; cpuMs?: number } | null;
  scalability(): { revision: number; status: string; message?: string; effective: { render: Render } } | undefined;
  setRenderSettings(settings: Render): void;
  requestPausedRedraw(): { accepted: boolean; reason?: string } | null;
  measuredScene(): unknown;
};
type Host = { __hapticPlayTest: Hooks };

async function command(page: Page, line: string): Promise<void> {
  const result = await page.evaluate((text) => (globalThis as unknown as Host).__hapticPlayTest.executeConsoleCommand(text), line);
  expect(result, line).toMatchObject({ success: true });
}

const drawn = (page: Page) => page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.rendering()?.presentation?.drawn ?? 0);

/** Draws a few frames of the paused view: a changed plan first prepares, and refuses or drops requests meanwhile. */
async function redraw(page: Page, frames = 4): Promise<void> {
  const before = await drawn(page);
  await expect.poll(async () => {
    await page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.requestPausedRedraw());
    return drawn(page);
  }, { timeout: 240_000, intervals: [100] }).toBeGreaterThan(before + frames);
}

async function setQuality(page: Page, level: QualityLevel): Promise<void> {
  const before = await page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.scalability()?.revision ?? -1);
  await command(page, `quality ${level}`);
  await expect.poll(async () => {
    await page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.requestPausedRedraw());
    const now = await page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.scalability());
    if (now?.status === "failed") throw new Error(`quality ${level}: ${now.message}`);
    return !!now && now.revision > before && now.status !== "rebuildPending";
  }, { timeout: 300_000, intervals: [200] }).toBe(true);
}

async function setView(page: Page, from: View): Promise<View> {
  const view: View = from.place ? { ...from, ...await runPageCode(page, from.place) as Pick<View, "position" | "target"> } : from;
  await command(page, `freecam ${view.position ? "on" : "off"}`);
  if (!view.position) return view;
  await page.evaluate(({ position, target, fieldOfView, units }) => {
    type Tuple = { set(...values: number[]): void };
    const scene = (globalThis as unknown as Host).__hapticPlayTest.measuredScene() as { activeCamera: { position: Tuple; rotationQuaternion: Tuple; fov: number } };
    const camera = scene.activeCamera;
    const [x, y, z] = position.map((value) => value * units) as [number, number, number];
    const [dx, dy, dz] = target.map((value, axis) => value * units - [x, y, z][axis]!) as [number, number, number];
    const yaw = Math.atan2(dx, dz) / 2, pitch = Math.atan2(-dy, Math.hypot(dx, dz)) / 2;
    camera.position.set(x, y, z);
    camera.rotationQuaternion.set(Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    if (fieldOfView) camera.fov = (fieldOfView * Math.PI) / 180;
  }, { position: view.position, target: view.target ?? [0, 0, 0], fieldOfView: view.fieldOfView, units: UNITS_PER_METRE });
  return view;
}

async function runPageCode(page: Page, body: string | undefined): Promise<unknown> {
  if (!body) return undefined;
  return page.evaluate(async (source) => {
    const hooks = (globalThis as unknown as Host).__hapticPlayTest;
    const current = () => {
      const render = hooks.scalability()?.effective.render;
      if (!render) throw new Error("No render settings yet: run a quality command first.");
      return render;
    };
    const merge = (base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(
      [...new Set([...Object.keys(base), ...Object.keys(patch)])].map((key) => {
        const next = patch[key];
        if (next === undefined) return [key, base[key]];
        return [key, next && typeof next === "object" && !Array.isArray(next) ? merge((base[key] ?? {}) as Record<string, unknown>, next as Record<string, unknown>) : next];
      }));
    const render = (patch: Record<string, unknown>) => hooks.setRenderSettings(merge(current(), patch) as Render);
    const effects = (patch: Record<string, unknown>) => render({ effects: patch });
    const run = new Function("scene", "hooks", "effects", "render", `return (async () => { ${source} })();`) as (...args: unknown[]) => Promise<unknown>;
    return run(hooks.measuredScene(), hooks, effects, render);
  }, body);
}

/** Relative luminance's spread over a PNG and how much of it is clipped: whether two tiers show the same picture, in numbers. */
function pictureNumbers(page: Page, base64: string) {
  return page.evaluate(async (source) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${source}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const linear = Array.from({ length: 256 }, (_, value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    const luminance = new Float32Array(data.length / 4), mean = [0, 0, 0];
    let white = 0, black = 0, saturation = 0;
    for (let at = 0; at < data.length; at += 4) {
      const [r, g, b] = [data[at]!, data[at + 1]!, data[at + 2]!];
      luminance[at / 4] = 0.2126 * linear[r]! + 0.7152 * linear[g]! + 0.0722 * linear[b]!;
      mean[0]! += r; mean[1]! += g; mean[2]! += b;
      if (Math.max(r, g, b) >= 254) white += 1;
      if (Math.max(r, g, b) <= 3) black += 1;
      saturation += Math.max(r, g, b) === 0 ? 0 : 1 - Math.min(r, g, b) / Math.max(r, g, b);
    }
    const pixels = luminance.length;
    luminance.sort();
    const at = (share: number) => Number(luminance[Math.floor(share * (pixels - 1))]!.toFixed(4));
    return {
      width: bitmap.width, height: bitmap.height, p1: at(0.01), p10: at(0.1), p50: at(0.5), p90: at(0.9), p99: at(0.99),
      mean: Number((luminance.reduce((sum, value) => sum + value, 0) / pixels).toFixed(4)), rgb: mean.map((sum) => Math.round(sum / pixels)),
      whiteShare: Number((white / pixels).toFixed(4)), blackShare: Number((black / pixels).toFixed(4)), saturation: Number((saturation / pixels).toFixed(3)),
    };
  }, base64);
}

async function createStarter(page: Page, project: ProjectPlan): Promise<void> {
  await seedEngineSettings(page);
  await page.goto("/?test=1");
  await waitForIsolation(page);
  await expect(page.getByTestId("homepage")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("create-project").click();
  await expect(page.getByTestId("create-project-dialog")).toBeVisible();
  await page.getByTestId(`create-project-${project.starter}`).click();
  await page.getByTestId("create-project-name").fill("Visuals");
  await page.getByTestId("create-project-submit").click();
  await acceptUnsavedPlayPrompts(page);
  await expect(page.getByTestId("editor-chrome-bar")).toBeVisible({ timeout: 300_000 });
  await expect(page.locator(".haptic-loading")).toHaveCount(0, { timeout: 180_000 });
  await waitForTextureEncodes(page, 300_000);
  await waitForThumbnails(page, 300_000);
}

test.describe("starter pictures", () => {
  test.skip(!PLAN || !OUT, "Set HAPTIC_VISUALS_PLAN to a plan file and HAPTIC_VISUALS_OUT to an absolute folder.");
  // One test for every project of the plan, so a missing plan still lists one skipped test.
  test("writes the plan's pictures and numbers", async ({ browser }) => {
    test.setTimeout(10_800_000);
    const numbers: Record<string, unknown> = {};
    mkdirSync(OUT!, { recursive: true });
    const save = () => writeFileSync(path.join(OUT!, "numbers.json"), JSON.stringify(numbers, null, 1));
    for (const project of plan.projects) {
      const size = project.viewport ?? { width: 1600, height: 900, scale: 1 };
      const context = await browser.newContext(project.ipad
        ? { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, userAgent: IPAD_AGENT, baseURL: process.env.HAPTIC_TEST_BASE_URL }
        : { viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, baseURL: process.env.HAPTIC_TEST_BASE_URL });
      if (project.ipad) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 }));
      await installShaderTrial(context);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const prefix = project.label ?? project.starter;
      const keep = async (name: string, shot: Buffer) => {
        writeFileSync(path.join(OUT!, `${name}.png`), shot);
        numbers[name] = await pictureNumbers(page, shot.toString("base64"));
        save();
      };
      await createStarter(page, project);
      await page.waitForTimeout(1_500);
      await keep(`${prefix}-first-open`, await page.screenshot());
      for (const entry of project.scenes) {
        const scene = entry.label ?? entry.scene ?? "main";
        await openFeatureTestScene(page, entry.scene ?? "main", undefined, { discardUnsaved: true });
        if (entry.edit) {
          const content = await page.evaluate(() => (globalThis as unknown as { __hapticTest: { activeSceneContent(): SerializedScene | null } }).__hapticTest.activeSceneContent());
          if (!content) throw new Error(`No open scene to edit for ${scene}.`);
          new Function("scene", entry.edit)(content);
          await setPreviewScene(page, content, 180_000);
          await expect(page.getByTestId("viewport-panel")).toHaveAttribute("aria-busy", "false", { timeout: 300_000 });
        }
        if (entry.editor) {
          await page.waitForTimeout(1_500);
          await keep(`${prefix}-${scene}-editor-window`, await page.screenshot());
          await keep(`${prefix}-${scene}-editor`, await page.getByTestId("viewport-canvas").screenshot());
        }
        if (!entry.views.length) continue;
        await clickPlayAndWaitForOverlay(page);
        await expect(page.getByTestId("play-blocked-dialog")).toHaveCount(0);
        await waitForPlayLoaded(page, 300_000);
        await expect.poll(() => page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.tickIndex()), { timeout: 300_000, intervals: [50] })
          .toBeGreaterThan(entry.ticks ?? 240);
        const canvas = page.getByTestId("play-canvas"), placed = new Map<string, View>();
        for (const line of entry.commands ?? []) await command(page, line);
        await command(page, "pause");
        if (entry.probe) {
          // A level no picture starts with: setting a level again changes nothing to wait for.
          await setQuality(page, (entry.qualities[0] ?? entry.cost?.[0]) === "medium" ? "high" : "medium");
          await redraw(page, 6);
          numbers[`probe ${prefix}-${scene}`] = await runPageCode(page, entry.probe).catch((error: Error) => error.message);
          save();
        }
        if (entry.pictures !== false) for (const quality of entry.qualities) {
          await setQuality(page, quality);
          if (entry.runMs) {
            await command(page, "resume");
            await page.waitForTimeout(entry.runMs);
            await command(page, "pause");
          }
          for (const view of entry.views) {
            placed.set(view.name, await setView(page, view));
            await redraw(page, 6);
            await keep(`${prefix}-${scene}-${view.name}-${quality}`, await canvas.screenshot());
            for (const variant of entry.variants ?? []) {
              if (view.skip?.includes(variant.label)) continue;
              for (const line of variant.commands ?? []) await command(page, line);
              await runPageCode(page, variant.page);
              if (variant.shaders) await tryShaders(page, variant.shaders);
              if (variant.settleMs) {
                await redraw(page, 4);
                await page.waitForTimeout(variant.settleMs);
              }
              await redraw(page, 6);
              await keep(`${prefix}-${scene}-${view.name}-${quality}-${variant.label.replace(/\W+/g, "-")}`, await canvas.screenshot());
              for (const line of variant.restore ?? []) await command(page, line);
              await runPageCode(page, variant.restorePage);
              if (variant.shaders) await tryShaders(page, []);
              if (variant.settleMs) {
                await redraw(page, 4);
                await page.waitForTimeout(variant.settleMs);
              }
            }
          }
        }
        if (entry.cost?.length) {
          await command(page, "resume");
          await command(page, "holdframes off");
          for (const quality of entry.cost) {
            await setQuality(page, quality);
            for (const view of entry.views) {
              await setView(page, view);
              const steps: Array<Record<string, unknown>> = [];
              const time = async (label: string) => {
                // The processor's time swings from frame to frame: the mean of a few seconds.
                const cpu: number[] = [];
                for (let read = 0; read < 25; read += 1) {
                  await page.waitForTimeout(100);
                  cpu.push(await page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.rendering()?.cpuMs ?? 0));
                }
                const cpuMs = cpu.reduce((sum, value) => sum + value, 0) / cpu.length;
                const { frameMs, fastestMs, slowestMs, issueMs, linearity, failing, draws, targets } = await replayFrames(page, { rounds: 7, targets: true });
                const drawCalls = await page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.rendering()?.drawCalls);
                steps.push({ label, frameMs, fastestMs, slowestMs, issueMs, linearity, failing, draws, drawCalls, cpuMs, targets: targets.filter((target) => target.drawsMs > 0.03 || /shadow/i.test(target.target)) });
                numbers[`cost ${prefix}-${scene}-${view.name}-${quality}`] = steps;
                save();
              };
              await time("baseline");
              for (const variant of entry.variants ?? []) {
                if (view.skip?.includes(variant.label)) continue;
                for (const line of variant.commands ?? []) await command(page, line);
                await runPageCode(page, variant.page);
              if (variant.shaders) await tryShaders(page, variant.shaders);
                await time(variant.label);
                for (const line of variant.restore ?? []) await command(page, line);
                await runPageCode(page, variant.restorePage);
              if (variant.shaders) await tryShaders(page, []);
                await time("baseline");
              }
            }
          }
        }
        await page.getByTestId("play-overlay-close").click();
        await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 60_000 });
        if (entry.editorViews) for (const [name, view] of placed) {
          if (!view.position) continue;
          await page.evaluate(({ position, target, units }) => {
            const scaled = (point: number[]) => point.map((value) => value * units) as [number, number, number];
            (globalThis as unknown as { __hapticViewportTest: { setShadowCaptureView(position: number[], target: number[], fov: number): void } }).__hapticViewportTest.setShadowCaptureView(scaled(position), scaled(target), 0.8);
          }, { position: view.position, target: view.target ?? [0, 0, 0], units: UNITS_PER_METRE });
          await page.waitForTimeout(2_500);
          await keep(`${prefix}-${scene}-${name}-editor`, await page.getByTestId("viewport-canvas").screenshot());
        }
      }
      numbers[`errors ${prefix}`] = errors;
      save();
      await context.close();
    }
  });
});
