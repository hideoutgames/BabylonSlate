import { computeSkyTable, sampleSkyTable, DEFAULT_SKY_ATMOSPHERE } from "../../../packages/core/src/sky-atmosphere.ts";
const share = (c: number) => { const t = Math.max(0, c) ** 4; return 0.4 * t + 0.6 * t ** 6; };
const neutral = (color: number[]) => { const low = Math.min(...color), o = low < 0.08 ? low - 6.25 * low * low : 0.04; const s = color.map((v) => v - o); const p = Math.max(...s); if (p < 0.76) return s; const sh = 1 - 0.0576 / (p - 0.52), k = 1 / (0.15 * (p - sh) + 1); return s.map((v) => sh + (v * (sh / p) - sh) * k); };
const srgb = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2));
const I = Number(process.argv[2] ?? 3);
for (const sunDeg of [60, 45, 25, 10, 4]) {
  const sine = Math.sin(sunDeg * Math.PI / 180), table = computeSkyTable(DEFAULT_SKY_ATMOSPHERE, sine);
  const at = (e: number, az: number) => sampleSkyTable(table, sine, e, az).map((v) => v * I);
  const beside = at(0.03, Math.PI / 2), behind = at(0.03, Math.PI), before = at(0.03, 0);
  const color = beside.map((v, i) => (v + behind[i]!) / 2), sh = Math.max(0.3, share(Math.cos(sunDeg * Math.PI / 180)));
  const glow = before.map((v, i) => Math.max(0, v - color[i]!) / sh);
  console.log(`sun ${sunDeg} deg`);
  for (const az of [0, 20, 45, 70, 90, 120, 150, 180]) {
    const a = az * Math.PI / 180, cos = Math.cos(a) * Math.cos(sunDeg * Math.PI / 180);
    const fog = color.map((v, i) => v + glow[i]! * share(cos));
    const show = (c: number[]) => neutral(c).map(srgb).map((v) => String(v).padStart(3)).join(",");
    console.log(`  az ${String(az).padStart(3)}  fog ${show(fog)}   sky@0 ${show(at(0.004, a))}  sky@1deg ${show(at(0.0175, a))}  @1.7deg ${show(at(0.03, a))}  @3deg ${show(at(0.052, a))} @6 ${show(at(0.105, a))}`);
  }
}
