import { computeSkyTable, sampleSkyTable, skyHazePhase, DEFAULT_SKY_ATMOSPHERE, SKY_TABLE_HEIGHT, SKY_TABLE_WIDTH } from "../../../packages/core/src/sky-atmosphere.ts";
const neutral = (color: number[]) => { const low = Math.min(...color), o = low < 0.08 ? low - 6.25 * low * low : 0.04; const s = color.map((v) => v - o); const p = Math.max(...s); if (p < 0.76) return s; const sh = 1 - 0.0576 / (p - 0.52), k = 1 / (0.15 * (p - sh) + 1); return s.map((v) => sh + (v * (sh / p) - sh) * k); };
const srgb = (v: number) => 255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2);
const E = 0.004, W = SKY_TABLE_WIDTH;
const part = (t: any, hazeRow: boolean, az: number) => { // rows as sampleSkyTable, without phase
  const zero = { ...t, data: t.data.slice() } as any; const n = W * SKY_TABLE_HEIGHT * 3; if (hazeRow) { for (let i = 0; i < n; i++) zero.data[i] = t.data[n + i]; } for (let i = 0; i < n; i++) zero.data[n + i] = 0; return (a: number) => sampleSkyTable(zero, 0, E, a); };
for (const I of [3, 4.6]) for (const haze of [1, 4]) for (const deg of [60, 35, 20, 8, 2]) {
  const s = Math.sin(deg * Math.PI / 180), t = computeSkyTable({ ...DEFAULT_SKY_ATMOSPHERE, haze }, s);
  const air = part(t, false, 0), glow = part(t, true, 0);
  for (const knots of [[1, 0.5, 0, -0.5, -1], [1, 0, -1]]) {
    const A = knots.map((c) => air(Math.acos(c))), G = knots.map((c) => glow(Math.acos(c)));
    let worst = 0, at = 0;
    for (let az = 0; az <= 180; az += 2) {
      const c = Math.cos(az * Math.PI / 180), pos = (1 - c) / 2 * (knots.length - 1), i = Math.min(knots.length - 2, Math.floor(pos)), f = pos - i;
      const ph = skyHazePhase(Math.cos(E) * c * Math.sqrt(1 - s * s) + Math.sin(E) * s);
      const est = [0, 1, 2].map((k) => I * (A[i]![k]! * (1 - f) + A[i + 1]![k]! * f + ph * (G[i]![k]! * (1 - f) + G[i + 1]![k]! * f)));
      const real = sampleSkyTable(t, s, E, az * Math.PI / 180).map((v) => v * I);
      const e = Math.max(...neutral(est).map((v, k) => Math.abs(srgb(v) - srgb(neutral(real)[k]!))));
      if (e > worst) { worst = e; at = az; }
    }
    console.log(`I ${I} haze ${haze} sun ${deg} knots ${knots.length}: worst ${worst.toFixed(2)} levels at az ${at}`);
  }
}
