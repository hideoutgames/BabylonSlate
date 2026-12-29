// node handoff/asset-pipeline/first-selection/early.cjs <b3d|ft> <delay ms> <tag> : the first tap this long after the Scene is ready, with its first-time work.
const L = require("./lib.cjs"); const base = L.BASE;
(async () => { const [kind, delay, tag] = process.argv.slice(2); const { ctx, page, errors } = await L.launch(kind === "ft" ? "base-ft" : "base-3d");
  await L.open(page, base, kind === "ft" ? "FeatureTest" : "Basic3D"); await L.sleep(1200); await L.openAsset(page, "assets/main.scene.hasset"); await L.sceneReady(page, 120000); const t = Date.now();
  const b = await L.center(page, "viewport-canvas"); const [fx, fy] = (process.env.AT ?? "0.45,0.38").split(",").map(Number); await L.sleep(Math.max(0, delay - (Date.now() - t)));
  const warm = await page.evaluate(() => { const w = __hapticViewportTest.renderingBaseline().render.selectionWarmUp; return w && `${w.prepared} prepared, ${w.waiting} waiting`; });
  const r = await L.measure(page, "tap", { x: b.x + b.width * fx, y: b.y + b.height * fy }, { max: 15000, tail: 500 }); const o = r.out;
  console.log(`${tag} | ${kind} | at ${delay} ms | outline ${o.outline ?? "never"} | row ${o.row ?? "never"} | programs ${o.links} | textures ${o.tex} | fbo+rb ${o.fbo + o.rb} | longest ${o.longest} | before: ${warm ?? "none"}`);
  if (process.env.WHAT) console.log(r.d.events.filter((e) => e.kind === "link").map((e) => `${Math.round(e.t)} ${e.label.slice(0, 44)} ${e.len}`).join("\n")); if (errors.length) console.log(errors.slice(0, 2)); await ctx.close(); })().catch((e) => { console.error(String(e).slice(0, 400)); process.exit(1); });
