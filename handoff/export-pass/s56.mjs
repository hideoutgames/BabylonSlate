// OUT=<lab dir whose project has LAB as Startup Scene> ART=… node s56.mjs : unsaved values and Packaged Scalability in Play, Preview Build and a package.
import fs from "node:fs"; import { execFileSync } from "node:child_process";
import { editorServer, editorContext, openProject, say, sleep, OUT } from "./lib.mjs"; import { closeTabs, debugToggle, setStartup, play, T, projectSettings, closeSettings } from "./edlib.mjs"; import { runExport } from "./exp.mjs";
const srv = await editorServer(), ctx = await editorContext(), page = ctx.pages()[0]; page.setDefaultTimeout(30_000); const t = T(page); const out = {};
const lab = (r) => r.log.filter((l) => /^LAB (LAB Slab|trace|done|gauge)/.test(l.msg)).map((l) => l.msg);
const shot = (n) => page.screenshot({ path: `${OUT}/s56-${n}.png` });
const pack = async (name) => { await t("settings-menu").click(); await page.getByRole("menuitem", { name: /Packaging/ }).click(); await t("packaging-dialog").waitFor(); await sleep(800); say("dialog", (await t("packaging-dialog").innerText()).replace(/\n+/g, " / ").slice(0, 700)); await shot("dialog-" + name); const dl = page.waitForEvent("download", { timeout: 600_000 }); await t("packaging-package").click(); const d = await dl; await d.saveAs(`${OUT}/${name}.zip`); fs.rmSync(`${OUT}/${name}`, { recursive: true, force: true }); execFileSync("unzip", ["-q", `${OUT}/${name}.zip`, "-d", `${OUT}/${name}`]); await sleep(500); await page.keyboard.press("Escape"); await sleep(500); };
const start = async (mode) => { await debugToggle(page, mode === "preview" ? "preview-build-toggle" : "play-mode-play", true); await t("play-preview").click(); await t("play-unsaved-dialog").waitFor({ timeout: 20_000 }).catch(() => say("no dialog", mode)); const txt = await t("play-unsaved-dialog").innerText().catch(() => null); say("dialog", mode, txt); await shot("unsaved-" + mode); };
const wait = async (mode) => { let f = page.mainFrame(); if (mode === "preview") { await t("preview-build-overlay").waitFor({ timeout: 300_000 }); for (let i = 0; i < 600; i++) { const el = await t("preview-build-iframe").elementHandle(); f = await el?.contentFrame(); if (f && await f.evaluate(() => !!document.getElementById("player-root")).catch(() => false)) break; await sleep(200); } } else await t("play-overlay").waitFor({ timeout: 300_000 });
  for (let i = 0; i < 400; i++) { const d = await f.evaluate(() => (globalThis.__xp?.log ?? []).some((l) => l.msg.startsWith("LAB done"))).catch(() => false); if (d) break; await sleep(500); }
  const r = { log: await f.evaluate(() => globalThis.__xp.log), scal: await f.evaluate(() => { const h = globalThis.__hapticPlayerTest ?? globalThis.__hapticPlayTest; const s = h.scalability(); const f = (o) => { if (!o || typeof o !== "object") return []; return Object.entries(o).flatMap(([k, v]) => k === "water" && v?.preset ? [v] : f(v)); }; return JSON.stringify(f(s).map((w) => [w.preset, w.fftSize, w.reflections])); }) };
  const c = t(mode === "preview" ? "preview-build-close" : "play-overlay-close"); await c.dispatchEvent("click"); await t(mode === "preview" ? "preview-build-overlay" : "play-overlay").waitFor({ state: "detached", timeout: 120_000 }); await sleep(1500); await page.evaluate(() => { globalThis.__xp.log = []; }); return r; };
try {
  await openProject(page, srv.url); await closeTabs(page); await debugToggle(page, "play-from-scene-toggle", false); const b = page.getByTestId("project-trust-accept"); if (await b.count()) await b.click();
  if (!process.env.ONLY6) { await setStartup(page, "LAB");
  // 5. The open Scene's Slab goes from Y 50 to 150 and stays unsaved.

  const { openAsset } = await import("./assets.mjs"); await openAsset(page, "assets/Lab/LAB.scene.hasset"); await sleep(3000); await page.locator('[data-testid^="outliner-"]').getByText("LAB Slab", { exact: true }).first().click().catch(async () => page.getByText("LAB Slab", { exact: true }).first().click()); await sleep(800);
  const y = page.getByTestId("property-actor-position-y"); await y.fill("250"); await y.press("Enter"); await sleep(800); await shot("edited");
  await start("play"); await t("play-unsaved-skip").click(); out.playUnsaved = lab(await wait("play")); say("Play without saving", out.playUnsaved);
  await start("preview"); await t("play-unsaved-cancel").click(); await sleep(500);
  await pack("unsaved"); const saved = JSON.parse(fs.readFileSync(`${OUT}/unsaved/game.json`)); say("saved package slab", (await (async () => { const a = saved.assets.find((a) => a.name === "LAB" && a.type === "Scene"); const d = JSON.parse(fs.readFileSync(`${OUT}/unsaved/${a.path}`)); return JSON.stringify((d.payload ?? d).actors.find((x) => x.name === "LAB Slab").transform.position); })()));
  await start("preview"); await t("play-unsaved-save").click(); const pv = await wait("preview"); say("Preview after Save & Preview", lab(pv));
  }
  await setStartup(page, "LAB");
  // 6. Packaged Scalability: Water High for the project.
  await projectSettings(page, "Export"); const s = t("settings-section-packagedScalability"); await s.getByRole("combobox", { name: "Water Quality" }).click(); await page.getByRole("option", { name: "Ultra" }).click(); await sleep(400); say("status", await t("setting-export-scalability-status").innerText()); await shot("scal"); await closeSettings(page);
  await debugToggle(page, "play-mode-play", true); await t("play-preview").click(); say("Play water", (await wait("play")).scal); await debugToggle(page, "preview-build-toggle", true); await t("play-preview").click(); say("Preview water", (await wait("preview")).scal); await pack("scal");
} catch (e) { say("ERR", String(e.stack).slice(0, 1200)); await shot("err"); }
await ctx.close(); await srv.close();
if (fs.existsSync(OUT + "/scal/game.json")) await runExport("LAB", { ticks: 200, dir: OUT + "/scal", after: async ({ page }) => say("export water", await page.evaluate(() => JSON.stringify(globalThis.__hapticPlayerTest.scalability()?.quality?.water ?? globalThis.__hapticPlayerTest.scalability()).slice(0, 500))) });
process.exit(0);
