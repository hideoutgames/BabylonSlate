import { writeFileSync } from "node:fs";
import { test } from "@playwright/test";
import { createFeatureTestProject, openFeatureTestScene, seedEngineSettings, waitForTextureEncodes } from "./feature-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
test("draws by mesh", async ({ page }) => {
  test.setTimeout(400_000);
  await seedEngineSettings(page, (s) => { s.viewportIdleHalfRate = false; });
  await createFeatureTestProject(page); await waitForTextureEncodes(page);
  await openFeatureTestScene(page, (process.env.SWEEP_SCENE ?? "world") as "world");
  await clickPlayAndWaitForOverlay(page); await waitForPlayLoaded(page, 180_000);
  await page.waitForTimeout(8_000);
  const result = await page.evaluate(async () => {
    const host = (globalThis as any).__hapticPlayTest, scene = host.measuredScene(), engine = scene.getEngine();
    let proto = scene.meshes.find((m: any) => m._draw && m.getClassName() === "Mesh"); while (!Object.prototype.hasOwnProperty.call(proto, "_draw")) proto = Object.getPrototypeOf(proto);
    let current: any = null, frames = 0; const rows = new Map<string, number>(); const own = proto._draw;
    proto._draw = function (sub: any, ...rest: any[]) { const before = current; current = { mesh: this, sub }; try { return own.call(this, sub, ...rest); } finally { current = before; } };
    const note = (count: number, instances: number) => {
      const rt = engine._currentRenderTarget, m = current?.mesh, mat = engine._currentEffect;
      const pass = engine._renderPassNames?.[engine.currentRenderPassId] ?? engine.currentRenderPassId;
      const name = (m ? `${m.name}#${current.sub?._id ?? 0} [${(current.sub?.getMaterial?.() ?? m.material)?.name}]` : `(${typeof mat?.name === "string" ? mat.name : mat?.name?.fragment ?? "?"})`).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "#");
      const key = `${name} | ${pass} | ${rt?.label ?? (rt ? `${rt.width}x${rt.height}` : "canvas")}`; rows.set(key, (rows.get(key) ?? 0) + 1);
    };
    const undo: Array<() => void> = [];
    for (const fn of ["drawElementsType", "drawArraysType"]) { const had = engine[fn]; engine[fn] = function (...a: any[]) { note(a[2], a[3]); return had.apply(this, a); }; undo.push(() => { delete engine[fn]; }); }
    const samples: number[] = []; const end = performance.now() + 15_000; let last = -1;
    while (performance.now() < end) { await new Promise((r) => requestAnimationFrame(r)); const r = host.rendering(); if (r?.presentation?.drawn !== last) { last = r?.presentation?.drawn; frames++; samples.push(r?.drawCalls); } }
    proto._draw = own; undo.forEach((u) => u());
    const camera = scene.activeCamera; samples.sort((a, b) => a - b);
    return { frames, draws: samples[samples.length >> 1], min: samples[0], max: samples.at(-1), width: engine.getRenderWidth(), height: engine.getRenderHeight(), view: Array.from(camera.getViewMatrix().m), projection: Array.from(camera.getProjectionMatrix().m), rows: [...rows] };
  });
  writeFileSync(process.env.HAPTIC_PERF_OUT!, JSON.stringify(result));
});
