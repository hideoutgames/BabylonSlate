// Opens a project in a profile that stays, clicks an actor, and records what the click makes: time to the outline, row and
// Inspector, WebGL programs, textures, scripts and long tasks. Run from the repository root.
const { chromium } = require("@playwright/test");
const fs = require("node:fs"), path = require("node:path");
const S = path.resolve("test-results/handoff/first-selection"); fs.mkdirSync(S, { recursive: true });
const BASE = process.env.BASE ?? "http://127.0.0.1:5199", gpu = process.env.HAPTIC_RENDER_NATIVE_GPU === "1";
const init = fs.readFileSync(path.join(__dirname, "record.js"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function launch(profile, { record = true, settings } = {}) {
  const ctx = await chromium.launchPersistentContext(`${S}/profiles/${profile}`, { viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, ...(gpu ? { channel: "chromium" } : {}), args: gpu ? [`--use-angle=${process.platform === "darwin" ? "metal" : "d3d11"}`, "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader"] });
  if (record) await ctx.addInitScript(init);
  const page = ctx.pages()[0] ?? await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" || /\[render\]/.test(m.text())) errors.push(m.type() + ": " + m.text().slice(0, 300)); });
  page.on("pageerror", (e) => errors.push("pageerror: " + String(e).slice(0, 300)));
  return { ctx, page, errors };
}
async function interactive(page, timeout = 180000) {
  await page.getByTestId("editor-chrome-bar").waitFor({ timeout });
  await page.locator(".haptic-loading").first().waitFor({ state: "detached", timeout });
}
async function home(page, base) {
  await page.goto(base + "/?test=1");
  await page.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 30000 }).catch(() => {});
  await page.getByTestId("homepage").waitFor({ timeout: 60000 });
  await page.locator(".haptic-loading").first().waitFor({ state: "detached", timeout: 60000 });
}
async function open(page, base, name) {
  await home(page, base);
  await page.getByTestId(`open-listed-project-${name}`).click();
  await interactive(page);
}
async function openAsset(page, path) {
  await page.locator('[data-testid="document-tab"]').filter({ hasText: "Content Browser" }).first().click();
  const folder = path.split("/").slice(0, -1), file = path.split("/").pop();
  await page.getByTestId("content-browser-search").or(page.getByPlaceholder("Search assets...")).first().fill(file.split(".")[0], { timeout: 5000 });
  await page.locator(`[data-asset-path="${path}"]`).first().dblclick({ timeout: 10000 });
  await page.locator('[data-testid="document-tab"][data-active="true"]').filter({ hasNotText: "Content Browser" }).waitFor({ timeout: 20000 });
}
async function sceneReady(page, timeout = 45000) {
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport-panel"]')?.getAttribute("data-scene-ready") === "true" && !document.querySelector('[data-testid="scene-loading-dialog"]'), null, { timeout });
}
/** Until no WebGL program or texture has been made and no script fetched for `quiet` ms. */
async function settle(page, quiet = 3000, max = 60000) {
  return page.evaluate(async ({ quiet, max }) => {
    const R = __rec; R.arm(); const start = performance.now(); let last = start, key = "";
    for (;;) {
      await new Promise((r) => setTimeout(r, 200));
      const now = performance.now(), w = globalThis.__hapticViewportTest?.renderingBaseline?.()?.render?.selectionWarmUp ?? globalThis.__hapticPrefabViewportTest?.diagnostics?.()?.selectionWarmUp, k = `${R.counts.linkProgram}|${R.counts.createTexture}|${R.chunks.length}`; globalThis.__warm = w && { ...w };
      if (w && !w.settled) last = now;
      if (k !== key) { key = k; last = now; }
      if (now - last > quiet || now - start > max) { const d = R.disarm(); return { warm: globalThis.__warm, waited: Math.round(now - start), counts: d.counts, frames: d.frames.length, links: d.events.filter((e) => e.kind === "link").length, chunks: d.chunks.length }; }
    }
  }, { quiet, max });
}
/** Click at x,y and record until the outline, row and inspector all show and it is quiet. `done` = page predicate for the panel. */
async function measure(page, label, at, { panel, row, max = 12000, tail = 900, noStroke = false }) {
  await page.evaluate((v) => { globalThis.__noStroke = v; }, noStroke);
  await page.evaluate(({ panel, row }) => {
    const R = __rec; R.arm((t) => {
      const m = R.marks; if (!R.up) return;
      if (!m.row) { const e = [...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].find((x) => x.offsetParent !== null && !/^tree-row-(assets|folder)/.test(x.dataset.testid ?? "") && x.textContent !== __rec.prev); if (e) { m.row = Math.round(t); m.name = e.textContent; } }
      const panel = m.name?.replace(/ \([^()]*\)$/, "");
      if (m.name && !m.panel) { const p = [...document.querySelectorAll('[data-testid="scene-details-panel"],[data-testid="inspector-panel"]')].find((e) => e.offsetParent !== null); if (p && [...p.querySelectorAll("input,textarea,h2,h3,span,div")].some((e) => (e.value ?? "") === panel || (e.childElementCount === 0 && e.textContent === panel))) m.panel = Math.round(t); }
    });
    R.up = false; R.prev = [...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].filter((x) => x.offsetParent !== null).map((x) => x.textContent)[0];
  }, { panel, row });
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.up();
  const t = Date.now(); let last = 0;
  for (;;) {
    await sleep(150);
    const s = await page.evaluate(() => ({ m: { ...__rec.marks }, stroke: __rec.marks.row && __rec.frames.find((f) => f.t >= __rec.marks.row - 1 && (__noStroke || (f.S > 0 && f.T > 0)))?.t, n: __rec.counts.linkProgram ?? 0, now: performance.now() - __rec.t0 }));
    const full = s.m.row && s.m.panel && s.stroke;
    if (full && !last) last = Date.now();
    if ((last && Date.now() - last > tail) || Date.now() - t > max) break;
  }
  const d = await page.evaluate(() => __rec.disarm());
  const row0 = d.marks.row ?? 0, stroke = d.frames.find((f) => f.t >= row0 - 1 && f.S > 0 && f.T > 0), withGizmo = d.frames.find((f) => f.t >= row0 - 1 && f.S > 0 && f.T > 0 && f.after > 0);
  const c = d.counts, m = d.ms;
  const out = { label: d.marks.name ?? label, outline: stroke?.t, gizmo: withGizmo?.t, row: d.marks.row, panel: d.marks.panel,
    links: c.linkProgram ?? 0, compile: c.compileShader ?? 0, linkMs: Math.round((m.linkProgram ?? 0) + (m.compileShader ?? 0) + (m.getProgramParameter ?? 0) + (m.getShaderParameter ?? 0)),
    tex: c.createTexture ?? 0, fbo: c.createFramebuffer ?? 0, rb: c.createRenderbuffer ?? 0, reads: c.readPixels ?? 0, chunks: d.chunks.length, longMs: Math.round(d.long.reduce((s, e) => s + e.ms, 0)), longest: Math.max(0, ...d.long.map((e) => e.ms)), frames: d.frames.length };
  return { out, d };
}
const center = async (page, testid) => page.getByTestId(testid).first().boundingBox();
async function actorAt(page, id) {
  const b = await center(page, "viewport-canvas");
  const f = await page.evaluate((id) => __hapticViewportTest.actorCanvasFraction(id), id);
  return f && { x: b.x + f.x * b.width, y: b.y + f.y * b.height };
}
module.exports = { BASE, openAsset, launch, interactive, home, open, sceneReady, settle, measure, actorAt, center, sleep, S };
