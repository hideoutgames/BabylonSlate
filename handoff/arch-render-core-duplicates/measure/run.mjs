import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// One process, one line of JSON: the median nanoseconds of a call of each function in the bundle. `node run.mjs <bundle.mjs>`
const m = await import(pathToFileURL(resolve(process.argv[2])).href);
let seed = 7; const r = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
const N = 2000;
const rot = () => { const q = [r(), r(), r(), r()], l = Math.hypot(...q); return { x: q[0] / l, y: q[1] / l, z: q[2] / l, w: q[3] / l }; };
const tr = (uniform) => { const s = 1 + r() / 2; return { position: { x: r() * 500, y: r() * 500, z: r() * 500 }, rotation: rot(), scale: uniform ? { x: s, y: s, z: s } : { x: s, y: 1 + r() / 2, z: 1 + r() / 2 } }; };
const make = (f) => Array.from({ length: N }, f);
const uni = make(() => tr(true)), non = make(() => tr(false)), loc = make(() => tr(false)), out = make(() => tr(true));
const vec = make(() => ({ x: r() * 100, y: r() * 100, z: r() * 100 })), tup = make(() => [r(), r(), r()]);
let sink = 0;
const cases = {
  "compose a pose (uniform parent)": () => { for (let i = 0; i < N; i++) sink += m.composeParentChildTransformInto(uni[i], loc[i], out[i]).position.x; },
  "compose a pose (sheared)": () => { for (let i = 0; i < N; i++) sink += m.composeParentChildTransformInto(non[i], loc[i], out[i]).position.x; },
  "relative pose": () => { for (let i = 0; i < N; i++) sink += m.relativeTransform(uni[i], loc[i]).position.x; },
  "rotateVector": () => { for (let i = 0; i < N; i++) sink += m.rotateVector(uni[i].rotation, vec[i]).x; },
  "rotateQuatVec": () => { for (let i = 0; i < N; i++) sink += m.rotateQuatVec(uni[i].rotation, vec[i]).x; },
  "multiplyQuat": () => { for (let i = 0; i < N; i++) sink += m.multiplyQuat(uni[i].rotation, loc[i].rotation).x; },
  "cable point": () => { for (let i = 0; i < N; i++) { const p = tup[i]; p[0] = i; p[1] = 1.5; p[2] = 2.5; m.benchCable(uni[i], p); sink += p[0]; } },
  "dynamic mesh point": () => { for (let i = 0; i < N; i++) { const p = vec[i]; p.x = i; p.y = 1.5; p.z = 2.5; m.benchLift(p, uni[i]); sink += p.x; } },
};
const result = {};
for (let warm = 0; warm < 400; warm++) for (const run of Object.values(cases)) run();
for (const [name, run] of Object.entries(cases)) {
  const samples = [];
  for (let s = 0; s < 40; s++) { const t = process.hrtime.bigint(); for (let k = 0; k < 25; k++) run(); samples.push(Number(process.hrtime.bigint() - t) / (25 * N)); }
  samples.sort((a, b) => a - b); result[name] = samples[20];
}
console.log(JSON.stringify(result)); if (sink === 42) console.log(sink);
