// Creates the Feature Test project in the editor and packages it for the web through the Packaging dialog.
import { editorServer, editorContext, interactive, watch, say, sleep, OUT, openProject } from "./lib.mjs";
import fs from "node:fs"; import { execFileSync } from "node:child_process";
const srv = await editorServer(); const ctx = await editorContext(); const page = ctx.pages()[0] ?? await ctx.newPage(); const rec = {}; watch(page, rec); page.setDefaultTimeout(60_000);
const t = (id) => page.getByTestId(id);
try {
  if (!process.argv.includes("open")) {
    await page.goto(srv.url + "/__test_identity");
    await page.evaluate(() => localStorage.setItem("haptic:engine-settings", JSON.stringify({ debugMode: true })));
    await page.goto(srv.url + "/?test=1"); await t("homepage").waitFor(); await t("create-project").click(); await t("create-project-feature-test").click(); await t("create-project-name").fill("FeatureTest");
    const a = Date.now(); await t("create-project-submit").click(); await interactive(page); say("created", Date.now() - a, "ms");
  } else await openProject(page, srv.url);
  await page.screenshot({ path: OUT + "/created.png" });
  // Texture encodes finish in the background; the package waits for or carries what is ready, so let them finish.
  for (let i = 0; i < 600; i++) { const n = await page.evaluate(() => globalThis.__hapticTest?.pendingTextureEncodes?.().length ?? -1); if (i % 20 === 0) say("encodes", n); if (n === 0) break; await sleep(1000); }
  const dbg = process.argv.includes("debugger"), dir = dbg ? "export-dbg" : "export";
  if (dbg) { const { projectSettings, closeSettings } = await import("./edlib.mjs"); await projectSettings(page, "Export"); await page.screenshot({ path: OUT + "/exportset.png" }); const l = page.getByText("Bundle Debugger", { exact: true }).first(); await l.click(); await sleep(400); await closeSettings(page); }
  await t("settings-menu").click(); await page.getByRole("menuitem", { name: /Packaging/ }).click(); await t("packaging-dialog").waitFor(); await sleep(500);
  await page.screenshot({ path: OUT + "/packaging.png" });
  const b = Date.now(); const dl = page.waitForEvent("download", { timeout: 900_000 }); dl.catch(() => {});
  await t("packaging-package").click();
  const got = await Promise.race([dl, (async () => { for (;;) { await sleep(3000); const e = await page.locator('[data-testid="packaging-dialog"] [role=alert]').allInnerTexts().catch(() => []); if (e.some((x) => /fail/i.test(x))) { await page.screenshot({ path: OUT + "/pack-fail.png" }); throw new Error(e.join("\n").slice(0, 3000)); } } })()]);
  await got.saveAs(OUT + "/" + (process.argv.includes("debugger") ? "export-dbg.zip" : "export.zip")); say("packaged", Date.now() - b, "ms", fs.statSync(OUT + "/" + (process.argv.includes("debugger") ? "export-dbg.zip" : "export.zip")).size, "bytes");
  await sleep(1000); await page.screenshot({ path: OUT + "/packaged.png" }); say("dialog", (await t("packaging-dialog").innerText()).slice(0, 1500));
  fs.rmSync(OUT + "/" + dir, { recursive: true, force: true }); execFileSync("unzip", ["-q", OUT + "/" + (process.argv.includes("debugger") ? "export-dbg.zip" : "export.zip"), "-d", OUT + "/" + dir]);
  const m = JSON.parse(fs.readFileSync(OUT + "/" + dir + "/game.json")); say("scenes", m.assets.filter((x) => x.type === "Scene").map((x) => [x.name ?? x.path, x.guid]), "debugger", m.bundleDebugger);
} catch (e) { say("ERR", String(e).slice(0, 1500)); await page.screenshot({ path: OUT + "/err.png" }).catch(() => {}); }
say("console", [...new Set(rec.console)].slice(0, 30), "failed", [...new Set(rec.failed)].slice(0, 20));
await ctx.close(); await srv.close(); process.exit(0);
