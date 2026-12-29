// OUT ART node order.mjs : LAB from the package with each Material's three textures arriving one after another, in several orders.
import fs from "node:fs"; import { execFileSync } from "node:child_process"; import { OUT, say } from "./lib.mjs";
const m = JSON.parse(fs.readFileSync(OUT + "/lab/game.json")), p = (n) => m.assets.find((a) => a.type === "Texture" && a.name === n).path.split("/").at(-1);
const hard = ["Knight_knight_texture", "lantern_colormap", "FT_PlatformerTiles_tileset"].map(p), soft = ["Rogue_Hooded_rogue_texture", "FT_Sky_Net", "ui_navmesh"].map(p);
for (const [name, o] of [["plain", null], ["o012", [0, 1, 2]], ["o210", [2, 1, 0]], ["o102", [1, 0, 2]]]) {
  const delay = o ? [hard, soft].flatMap((s) => o.map((i, k) => `${s[i]}:${2000 + k * 3000}`)).join(",") : "";
  const r = execFileSync("node", ["-e", `import(${JSON.stringify(new URL("./exp.mjs", import.meta.url).href)}).then(async (x) => { await x.runExport("LAB", { ticks: 200, dir: process.env.OUT + "/lab" }); process.exit(0); })`, "x"], { env: { ...process.env, DELAY: delay, MODE: name }, encoding: "utf8", maxBuffer: 1e8 });
  const rec = JSON.parse(fs.readFileSync(`${OUT}/rec-LAB-${name}.json`)); say(name, "ready", rec.readyMs, "failed", rec.failed, "arrived", [hard, soft].map((s) => s.map((f) => rec.arrivals.find((a) => a.path.endsWith(f))?.at)), "errors", rec.console.filter((c) => !/GL Driver/.test(c)), rec.log.filter((l) => /soft Mat|load failed/.test(l.msg)).map((l) => l.msg));
}
