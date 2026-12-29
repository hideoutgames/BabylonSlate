// Records WebGL calls that create first-time work, per event window.
(() => {
  const R = globalThis.__rec = { on: false, t0: 0, counts: {}, ms: {}, events: [], frames: [], chunks: [], long: [], prog: new WeakMap(), shaderSrc: new WeakMap() };
  const P = WebGL2RenderingContext.prototype;
  const WATCH = new Set(["compileShader","linkProgram","getProgramParameter","getShaderParameter","getProgramInfoLog","getShaderInfoLog","readPixels","clientWaitSync","createTexture","createFramebuffer","createRenderbuffer","texStorage2D","texImage2D","renderbufferStorage","renderbufferStorageMultisample","createVertexArray","bufferData","getUniformLocation","getError","checkFramebufferStatus","getParameter","finish","getBufferSubData","fenceSync"]);
  let cur = null;
  for (const name of Object.getOwnPropertyNames(P)) {
    const d = Object.getOwnPropertyDescriptor(P, name);
    if (name === "constructor" || typeof d.value !== "function") continue;
    const orig = d.value;
    if (WATCH.has(name)) P[name] = function (...a) {
      if (!R.on) return orig.apply(this, a);
      const s = performance.now(); const r = orig.apply(this, a); const e = performance.now() - s;
      R.counts[name] = (R.counts[name] || 0) + 1; R.ms[name] = (R.ms[name] || 0) + e;
      if (name === "linkProgram") R.events.push({ t: +(s - R.t0).toFixed(1), kind: "link", ms: +e.toFixed(1), label: R.prog.get(a[0])?.label, len: R.prog.get(a[0])?.frag?.length, h: hash((R.prog.get(a[0])?.vert ?? "") + (R.prog.get(a[0])?.frag ?? "")) });
      if ((name === "getProgramParameter" || name === "getShaderParameter") && e > 5) R.events.push({ t: +(s - R.t0).toFixed(1), kind: "wait " + name, ms: +e.toFixed(1), label: R.prog.get(a[0])?.label });
      if (name === "texStorage2D" || name === "renderbufferStorageMultisample" || (name === "texImage2D" && a.length >= 8 && !a[8])) { const w = name === "texImage2D" ? a[3] : name === "texStorage2D" ? a[3] : a[3], h = name === "texImage2D" ? a[4] : a[4]; if (w * h > 10000) R.events.push({ t: +(s - R.t0).toFixed(1), kind: "alloc", label: `${name} ${w}x${h} f${name === "texImage2D" ? a[2] : name === "texStorage2D" ? a[2] : a[2]}${name.startsWith("renderbufferStorageM") ? " s" + a[1] : ""}` }); }
      if (name === "readPixels" && a[2] === 1 && a[3] === 1 && a[6]) R.events.push({ t: +(s - R.t0).toFixed(1), kind: "pick", label: String([...a[6]].slice(0, 4)) });
      return r;
    };
  }
  const hash = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(16); };
  R.srcs = () => R.linked; R.linked = [];
  const label = (src) => {
    const names = [["strokeTiles", "outline-stroke"], ["tileReach", "outline-tiles"], ["sampleSpread", "outline-seed"], ["hapticOutlineIdentity", "outline-mask"]];
    let l = ""; for (const [k, v] of names) if (src.includes(k)) l += v + " ";
    const n = /#define SHADER_NAME ([^\n]+)/.exec(src); if (n) l += n[1].replace("fragment:", "").replace("vertex:", "");
    if (/#define PREPASS_OBJECT_?ID/i.test(src) || /OBJECT_?ID_INDEX/i.test(src)) l += " [pick]";
    if (/outlineIdentity|OutlineIdentity|instanceSelectionId|vOutline|SelectionId/i.test(src)) l += " [mask]";
    if (/HapticLights|hapticLight/.test(src)) l += " [lit]";
    return l || "?";
  };
  const ss = P.shaderSource; P.shaderSource = function (s, src) { R.shaderSrc.set(s, src); return ss.call(this, s, src); };
  const as = P.attachShader; P.attachShader = function (p, s) { const e = R.prog.get(p) || { label: "" }; const src = R.shaderSrc.get(s) || ""; if (/fragment:|gl_FragColor|glFragColor|glFragData/.test(src)) { e.label = label(src); e.frag = src; } else { e.vert = src; } R.prog.set(p, e); return as.call(this, p, s); };
  const up = P.useProgram; P.useProgram = function (p) { cur = p; return up.call(this, p); };
  const tag = () => { const e = cur && R.prog.get(cur); if (!e) return; if (e.k === undefined) e.k = e.label.includes("outline-tiles") ? "T" : e.label.includes("outline-stroke") ? "S" : "o"; return e.k; };
  let f = null;
  for (const name of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) { const o = P[name]; P[name] = function (...a) {
    if (!R.on) return o.apply(this, a);
    const s = performance.now(); const r = o.apply(this, a); const e = performance.now() - s;
    f ??= { T: 0, S: 0, after: 0, draws: 0, ms: 0 }; const k = tag(); f.draws++; f.ms += e;
    if (e > 5) R.events.push({ t: +(s - R.t0).toFixed(1), kind: "slow draw", ms: +e.toFixed(1), label: R.prog.get(cur)?.label });
    if (k === "T") f.T++; else if (k === "S") { f.S++; f.after = 0; } else f.after++;
    return r; }; }
  const loop = () => { const now = performance.now(); if (R.on) { if (f) { f.t = +(now - R.t0).toFixed(1); R.frames.push(f); } f = null; R.probe?.(now - R.t0, R.frames); } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (R.on) R.long.push({ t: +(e.startTime - R.t0).toFixed(1), ms: +e.duration.toFixed(1) }); }).observe({ entryTypes: ["longtask"] }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (R.on && e.startTime >= R.t0 - 5) R.chunks.push({ t: +(e.startTime - R.t0).toFixed(1), n: e.name.split("/").pop().slice(0, 60), type: e.initiatorType }); }).observe({ entryTypes: ["resource"] }); } catch {}
  R.arm = (probe) => { R.counts = {}; R.ms = {}; R.events = []; R.frames = []; R.chunks = []; R.long = []; f = null; R.marks = {}; R.probe = probe; R.t0 = performance.now(); R.on = true; addEventListener("pointerup", () => { R.t0 = performance.now(); R.up = true; }, { capture: true, once: true }); };
  R.disarm = () => { R.on = false; const { counts, ms, events, frames, chunks, long, marks } = R; return { counts, ms, events, frames, chunks, long, marks }; };
})();
