// Draws the sky's box in a plain WebGL page at 17 headings and compares each sampled pixel's direction with the exact one.
const { chromium } = require("@playwright/test");
(async () => {
  const args = process.argv[2] ? process.argv[2].split(" ") : process.env.HAPTIC_RENDER_NATIVE_GPU === "1" ? [`--use-angle=${process.platform === "darwin" ? "metal" : "d3d11"}`, "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader"];
  const browser = await chromium.launch({ args, ...(process.env.HAPTIC_RENDER_NATIVE_GPU === "1" ? { channel: "chromium" } : {}), headless: process.env.HEADED !== "1", ignoreDefaultArgs: process.env.HEADED === "1" ? ["--enable-unsafe-swiftshader", "--disable-gpu"] : undefined, ...(process.env.EXE ? { executablePath: process.env.EXE } : {}) });
  const page = await browser.newPage(); await page.goto("about:blank");
  const out = await page.evaluate(() => {
    const W = 1028, H = 756, c = document.createElement("canvas"); c.width = W; c.height = H;
    const gl = c.getContext("webgl2", { antialias: false }); const info = gl.getExtension("WEBGL_debug_renderer_info");
    const lines = [gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)];
    gl.getExtension("EXT_color_buffer_float");
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const prog = (mode) => {
      const p = gl.createProgram();
      const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); };
      sh(gl.VERTEX_SHADER, `#version 300 es
in vec3 position; uniform mat4 view; uniform mat4 projection; out vec3 vDirection;
void main() { vDirection = position; vec4 clip = projection * vec4(mat3(view) * position, 1.0); gl_Position = ${mode}; }`);
      sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; in vec3 vDirection; out vec4 o; void main() { o = vec4(normalize(vDirection), 1.0); }`);
      gl.linkProgram(p); return p;
    };
    // The far plane as our sky has it; the same box drawn as ordinary geometry; and at half depth.
    const modes = { "xyww (our sky)": "clip.xyww", "xyzw (an ordinary box)": "clip", "z = w / 2": "vec4(clip.xy, clip.w * 0.5, clip.w)" };
    const v = []; const face = (o, a, b) => { const q = (s, t) => [0, 1, 2].map((i) => o[i] + s * a[i] + t * b[i]); v.push(...q(-1, -1), ...q(1, -1), ...q(1, 1), ...q(-1, -1), ...q(1, 1), ...q(-1, 1)); };
    for (const s of [-1, 1]) { face([s, 0, 0], [0, 1, 0], [0, 0, 1]); face([0, s, 0], [1, 0, 0], [0, 0, 1]); face([0, 0, s], [1, 0, 0], [0, 1, 0]); }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const fov = 40 * Math.PI / 180, f = 1 / Math.tan(fov / 2), near = 0.001, far = 1000, asp = W / H;
    const proj = [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (far - near), 1, 0, 0, -2 * far * near / (far - near), 0]; // left-handed, w = z
    const px = new Float32Array(W * H * 4); gl.viewport(0, 0, W, H); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    for (const [name, mode] of Object.entries(modes)) {
      const p = prog(mode); gl.useProgram(p); const row = [];
      for (const deg of [0, 30, 44, 44.5, 44.9, 44.98, 44.999, 45, 45.001, 45.02, 45.1, 45.5, 46, 60, 135, 135.02, 315.02]) {
        const a = deg * Math.PI / 180, fx = Math.sin(a), fz = Math.cos(a), r = [fz, 0, -fx], u = [0, 1, 0], d = [fx, 0, fz];
        gl.uniformMatrix4fv(gl.getUniformLocation(p, "view"), false, [r[0], u[0], d[0], 0, r[1], u[1], d[1], 0, r[2], u[2], d[2], 0, 0, 0, 0, 1]);
        gl.uniformMatrix4fv(gl.getUniformLocation(p, "projection"), false, proj);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 36); gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, px);
        let holes = 0, worst = 0, off = 0;
        for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) {
          const i = (y * W + x) * 4; if (px[i + 3] === 0) { holes++; continue; }
          const sx = ((x + 0.5) / W * 2 - 1) * asp / f, sy = ((y + 0.5) / H * 2 - 1) / f, e = [0, 1, 2].map((k) => r[k] * sx + u[k] * sy + d[k]), l = Math.hypot(...e);
          const g = Math.hypot(...[0, 1, 2].map((k) => e[k] / l - px[i + k])) * 180 / Math.PI; worst = Math.max(worst, g); if (g > 0.1) off++;
        }
        const n = Math.ceil(W / 4) * Math.ceil(H / 4);
        row.push(`${deg}: ${holes || off ? `holes ${(holes / n * 100).toFixed(0)}% wrong ${(off / n * 100).toFixed(0)}% worst ${worst.toFixed(1)} deg` : `ok (${worst.toFixed(3)})`}`);
      }
      lines.push(name, ...row.map((x) => "   " + x));
    }
    return lines;
  });
  console.log(out.join("\n")); await browser.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
