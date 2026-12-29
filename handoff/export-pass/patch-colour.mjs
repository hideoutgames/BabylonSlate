// node patch-colour.mjs <x,y,w,h> <png>... : the mean colour of a patch in each picture.
import { LAUNCH, chromium } from "./lib.mjs"; import fs from "node:fs";
const [, , box, ...files] = process.argv, b = await chromium.launch(LAUNCH), p = await b.newPage();
for (const f of files) { if (!fs.existsSync(f)) { console.log(f, "missing"); continue; } await p.setContent(`<img src="data:image/png;base64,${fs.readFileSync(f).toString("base64")}">`); await p.waitForFunction(() => document.images[0].complete);
  console.log(f, await p.evaluate(([x, y, w, h]) => { const i = document.images[0], c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext("2d"); g.drawImage(i, 0, 0); const d = g.getImageData(x, y, w, h).data, t = [0, 0, 0]; for (let k = 0; k < d.length; k += 4) for (const n of [0, 1, 2]) t[n] += d[k + n]; return t.map((v) => Math.round(v / (d.length / 4))).join(","); }, box.split(",").map(Number))); }
await b.close();
