// One case per run, so each stays short: node handoff/asset-pipeline/first-selection/first.cjs <case> <tag>.
// Cases: b3d, ft, flows (after Play and Stop, then a Prefab), prefab (opened before any Scene). create.cjs comes first.
const L = require("./lib.cjs"); const fs = require("node:fs"); const base = L.BASE;
const tab = (page, name) => page.locator('[data-testid="document-tab"]').filter({ hasText: name }).first().click();
(async () => {
  const [kind, tag] = process.argv.slice(2);
  const { ctx, page, errors } = await L.launch(kind === "ft" ? "base-ft" : "base-3d");
  const all = []; const settle = async (max = 12000, quiet = 1500) => { const s = await L.settle(page, quiet, max); console.log("settled", s.waited, "links", s.links, JSON.stringify(s.warm)); };
  const click = async (label, testid, fx, fy, max = 7000) => { const b = await L.center(page, testid); const r = await L.measure(page, label, { x: b.x + b.width * fx, y: b.y + b.height * fy }, { max, tail: 500 }); r.out.label = label; all.push(r); await page.screenshot({ path: `${L.S}/${tag}-${kind}-${all.length}.png` }); };
  const none = async (testid, fx, fy) => { const b = await L.center(page, testid); await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy); await L.sleep(1200); };
  const V = "viewport-canvas", P = "prefab-preview-canvas";
  const prefab = async () => { await L.openAsset(page, "assets/Mannequin.class.hasset"); await page.locator(".dv-tab, [role=tab]").filter({ hasText: /^Prefab$/ }).first().click(); await page.getByTestId("prefab-viewport-panel").waitFor({ timeout: 15000 }); await L.sleep(1500); };
  await L.open(page, base, kind === "ft" ? "FeatureTest" : "Basic3D");
  if (kind !== "prefab") { await L.openAsset(page, "assets/main.scene.hasset"); await L.sceneReady(page, 80000); }
  if (kind === "b3d") { await settle(); await click("Basic 3D, first (Mannequin)", V, 0.45, 0.38); await click("second (Floor)", V, 0.3, 0.75); await click("first again", V, 0.45, 0.38); await none(V, 0.75, 0.05); await click("after a deselect", V, 0.45, 0.38); }
  if (kind === "ft") { await settle(40000, 2000); await click("Feature Test, first (Mannequin)", V, 0.45, 0.38, 9000); await click("second (Fence)", V, 0.052, 0.193); await click("first again", V, 0.45, 0.38); }
  if (kind === "flows") { await settle(); await page.getByRole("button", { name: "Play", exact: true }).first().click(); await L.sleep(5000); await page.getByRole("button", { name: /^Stop/ }).first().click(); await L.sceneReady(page); await settle(); await click("after Play and Stop", V, 0.45, 0.38); await prefab(); await settle(); await click("Prefab opened second, first (Mesh)", P, 0.473, 0.25, 4000); await none(P, 0.9, 0.12); await click("Prefab, after a deselect", P, 0.44, 0.37, 4000); }
  if (kind === "prefab") { await prefab(); await settle(); await click("Prefab opened first, first (Mesh)", P, 0.473, 0.25, 4000); }
  for (const r of all) { const o = r.out; console.log([tag, o.label, "outline", o.outline ? Math.round(o.outline) : "never", "panel/row", o.panel ?? o.row ?? "never", "programs", o.links, "textures", o.tex, "fbo+rb", o.fbo + o.rb, "chunks", o.chunks, "longest", Math.round(o.longest)].join(" | ")); }
  fs.appendFileSync(`${L.S}/first-${tag}.jsonl`, all.map((r) => JSON.stringify(r.out)).join("\n") + "\n"); if (errors.length) console.log("ERRORS", errors.slice(0, 5)); await ctx.close();
})().catch((e) => { console.error(String(e).slice(0, 700)); process.exit(1); });
