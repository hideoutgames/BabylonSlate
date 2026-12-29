import { describe, expect, it, vi } from "vitest";
import { RepeatedFrames, settlesBetweenFrames, type RepeatedFramesEngine } from "./repeated-frames";

const COLOR_BUFFER_BIT = 0x4000, BLEND = 0x0be2, FRAMEBUFFER = 0x8d40, TEXTURE0 = 0x84c0, TEXTURE_2D = 0x0de1;
const COLOR_ATTACHMENT0 = 0x8ce0;

type Target = { name: string; texture: object };

/** A context as a browser gives one: its methods on the prototype, its state in slots only it can read. */
class FakeContext {
  readonly calls: string[] = [];
  #blend = false;
  #framebuffer: Target | null = null;
  #note(name: string, ...values: unknown[]) {
    this.calls.push(`${name} ${values.map((value) => (ArrayBuffer.isView(value) ? `[${[...(value as Float32Array)]}]` : (value as Target | null)?.name ?? String(value))).join(" ")}`);
  }
  bindFramebuffer(_target: number, framebuffer: Target | null) { this.#framebuffer = framebuffer; this.#note("bind", framebuffer); }
  enable(value: number) { if (value === BLEND) this.#blend = true; this.#note("enable", value); }
  disable(value: number) { if (value === BLEND) this.#blend = false; this.#note("disable", value); }
  isEnabled(value: number) { return value === BLEND && this.#blend; }
  getParameter() { return this.#framebuffer; }
  getFramebufferAttachmentParameter(_target: number, attachment: number, what: number) {
    return attachment === COLOR_ATTACHMENT0 && this.#framebuffer ? (what === 0x8cd0 ? 1 : this.#framebuffer.texture) : null;
  }
  clear(mask: number) { this.#note("clear", mask); }
  activeTexture(unit: number) { this.#note("unit", unit - TEXTURE0); }
  bindTexture(_target: number, texture: object | null) { this.#note("texture", (texture as { id?: number } | null)?.id ?? null); }
  uniform1f(location: unknown, value: number) { this.#note("uniform", value); }
  bufferSubData(_target: number, offset: number, data: Float32Array) { this.#note("upload", offset, data); }
  texSubImage2D(...values: unknown[]) { this.#note("image", values.length); }
  drawArrays(_mode: number, first: number, count: number) { this.#note("draw", first, count); }
  bindBufferBase(target: number, index: number) { this.#note("base", target, index); }
  beginTransformFeedback() { this.#note("feedback"); }
  framebufferTextureLayer(_target: number, _attachment: number, _texture: object, _level: number, layer: number) { this.#note("layer", layer); }
  copyTexSubImage2D() { this.#note("copy"); }
  createTexture() { this.#note("create"); return {}; }
  fenceSync() { this.#note("fence"); return {}; }
  getError() { this.#note("error"); return 0; }
}

const FRAME_MS = 1000 / 60;

function harness(engine: RepeatedFramesEngine = {}) {
  const gl = new FakeContext();
  const frames = new RepeatedFrames(gl, engine);
  let now = 1000;
  /** Runs one frame and returns what reached the context, and whether the frame counted as repeated. */
  const frame = (draw: (gl: FakeContext) => void, eligible = true) => {
    gl.calls.length = 0;
    frames.begin(now, eligible);
    draw(gl);
    const repeated = frames.end();
    now += FRAME_MS;
    return { made: [...gl.calls], repeated };
  };
  const rest = (draw: (gl: FakeContext) => void, count = 60) => {
    let last = frame(draw);
    for (let index = 1; index < count; index++) last = frame(draw);
    return last;
  };
  return { gl, frames, frame, rest, wait: (ms: number) => { now += ms; } };
}

/** A frame that clears the canvas and draws over it, as a view does, with one value and one upload that may change. */
const picture = (value = 1, count = 3, tail = 0) => (gl: FakeContext) => {
  gl.bindFramebuffer(FRAMEBUFFER, null);
  gl.clear(COLOR_BUFFER_BIT);
  gl.enable(BLEND);
  gl.uniform1f(null, 0.5);
  gl.bufferSubData(1, 0, new Float32Array([1, 2, value]));
  gl.drawArrays(4, 0, count);
  gl.disable(BLEND);
  for (let index = 0; index < tail; index++) gl.drawArrays(4, 9, index);
};
const made = (draw: (gl: FakeContext) => void) => {
  const gl = new FakeContext();
  draw(gl);
  return gl.calls;
};

describe("frames that repeat the last one", () => {
  it("submit nothing once half a second of them came out the same", () => {
    const { frame, frames } = harness();
    for (let index = 0; index < 31; index++) {
      const { made: calls, repeated } = frame(picture());
      expect(repeated).toBe(false);
      expect(calls).toEqual(made(picture()));
    }
    for (let index = 0; index < 100; index++) expect(frame(picture())).toEqual({ made: [], repeated: true });
    expect(frames.stats()).toEqual({ repeated: 100, recorded: 1, watched: 0, holding: true, ended: null });
  });

  it.each([
    ["an upload in its middle", picture(2)],
    ["a draw after it", picture(1, 6)],
    ["more calls at its end", picture(1, 3, 2)],
    ["fewer calls", (gl: FakeContext) => { gl.bindFramebuffer(FRAMEBUFFER, null); gl.clear(COLOR_BUFFER_BIT); }],
    ["nothing at all", () => {}],
    ["a new GPU object", (gl: FakeContext) => { picture()(gl); gl.createTexture(); }],
    ["a fence in its middle", (gl: FakeContext) => { gl.bindFramebuffer(FRAMEBUFFER, null); gl.clear(COLOR_BUFFER_BIT); gl.fenceSync(); gl.drawArrays(4, 0, 3); }],
  ])("reach the GPU whole and in order in the frame that differs by %s", (_what, changed) => {
    const { frame, rest } = harness();
    expect(rest(picture()).repeated).toBe(true);
    expect(frame(changed)).toEqual({ made: made(changed), repeated: false });
    // The context is untouched again, so the next frames go straight to it.
    expect(frame(picture()).made).toEqual(made(picture()));
  });

  it("holds again soon after a change", () => {
    const { frame, rest } = harness();
    rest(picture());
    frame(picture(2));
    expect(rest(picture(2), 50).repeated).toBe(true);
  });

  it("answers a held frame's questions as the submitted one's were answered at the same place", () => {
    const { frame, gl } = harness();
    const answers: boolean[] = [];
    const draw = (context: FakeContext) => {
      context.clear(COLOR_BUFFER_BIT);
      answers.push(context.isEnabled(BLEND));
      context.enable(BLEND);
      answers.push(context.isEnabled(BLEND));
      context.drawArrays(4, 0, 3);
      context.disable(BLEND);
    };
    for (let index = 0; index < 60; index++) frame(draw);
    answers.length = 0;
    expect(frame(draw)).toEqual({ made: [], repeated: true });
    // The context itself says false throughout: the held frame never turned blending on.
    expect(gl.isEnabled(BLEND)).toBe(false);
    expect(answers).toEqual([false, true]);
  });

  it("copies what a frame uploads, which its owner writes in place", () => {
    const { frame, gl } = harness();
    const data = new Float32Array([1, 2, 3]);
    const draw = (context: FakeContext) => { context.clear(COLOR_BUFFER_BIT); context.bufferSubData(1, 0, data); };
    for (let index = 0; index < 60; index++) frame(draw);
    data[1] = 7;
    expect(frame(draw)).toEqual({ made: ["clear 16384", "upload 0 [1,7,3]"], repeated: false });
    expect(gl.calls).toHaveLength(2);
  });

  it("costs a game in motion one call watched every few seconds, after one recorded frame, and changes none of its calls", () => {
    const { frame, frames } = harness();
    for (let index = 0; index < 60 * 60; index++) {
      const draw = picture(index);
      expect(frame(draw).made).toEqual(made(draw));
    }
    expect(frames.stats()).toMatchObject({ repeated: 0, recorded: 1, ended: "bufferSubData changes at every look" });
    expect(frames.stats().watched).toBeGreaterThan(10);
    expect(frames.stats().watched).toBeLessThan(25);
  });

  it("holds a game that comes to rest as soon as one never seen moving", () => {
    const framesToHold = (moved: boolean) => {
      const { frame, frames, rest } = harness();
      if (moved) for (let index = 0; index < 600; index++) frame(picture(index));
      // From the frame the next attempt is due, which the wait before it decides.
      const { recorded, watched } = frames.stats();
      let waited = 0;
      while (frames.stats().recorded === recorded && frames.stats().watched === watched) { frame(picture(-1)); waited++; }
      expect(waited * FRAME_MS).toBeLessThan(4000);
      let count = 0;
      for (; !frames.stats().holding; count++) frame(picture(-1));
      expect(rest(picture(-1), 3)).toEqual({ made: [], repeated: true });
      return count;
    };
    // Two frames of watching, which the attempt begins three frames earlier for.
    expect(framesToHold(true) - framesToHold(false)).toBeLessThanOrEqual(3);
  });

  it("copies every recorded frame into the same memory, however many there are", () => {
    const { frame, frames, wait } = harness();
    // Two uploads, of which another one changes at every attempt: what was watched came out the same, so each records.
    const uploads = [new Float32Array(50_000), new Float32Array(50_000)];
    const stores = new Set<ArrayBufferLike>();
    let copies = 0;
    const set = vi.spyOn(Uint8Array.prototype, "set").mockImplementation(function (this: Uint8Array, source, offset) {
      stores.add(this.buffer);
      copies += 1;
      for (let index = 0; index < 4; index++) this[(offset ?? 0) + index] = (source as Uint8Array)[index]!;
    });
    const slice = vi.spyOn(Float32Array.prototype, "slice");
    try {
      const run = (attempts: number) => {
        for (let attempt = 0; attempt < attempts; attempt++) {
          const { recorded } = frames.stats();
          for (let index = 0; index < 5; index++) {
            if (frames.stats().recorded > recorded) uploads[attempt % 2]![0]! += 1;
            frame((gl) => { for (const upload of uploads) gl.bufferSubData(1, 0, upload); });
          }
          wait(5000);
        }
      };
      run(3);
      const warm = stores.size;
      run(50);
      expect(frames.stats().recorded).toBe(53);
      expect(copies).toBeGreaterThan(100);
      expect(stores.size).toBe(warm);
      expect(slice).not.toHaveBeenCalled();
      for (const store of stores) expect(store.byteLength).toBeLessThanOrEqual(8 * 1024 * 1024);
    } finally {
      set.mockRestore();
      slice.mockRestore();
    }
  }, 30_000);

  it("keeps each upload of a frame apart, whatever its kind and size, and holds and replays them", () => {
    const { frame, rest } = harness();
    const uploads = (last: number) => (gl: FakeContext) => {
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.clear(COLOR_BUFFER_BIT);
      gl.bufferSubData(1, 0, new Uint8Array([1, 2, 3]) as never);
      gl.bufferSubData(1, 1, new Float64Array([0.1, 0.2]) as never);
      gl.bufferSubData(1, 2, new Uint16Array([7, 8, 9]) as never);
      gl.bufferSubData(1, 3, new Float32Array([4, 5]));
      gl.drawArrays(4, 0, last);
    };
    // A shorter frame first, so what follows is written over an earlier recording.
    frame(picture(1)); frame(picture(2));
    expect(rest(uploads(3), 400)).toEqual({ made: [], repeated: true });
    expect(frame(uploads(4))).toEqual({ made: made(uploads(4)), repeated: false });
  });

  it("ends the hold for an upload made between two frames, and not for a fence", () => {
    const { frames, frame, gl } = harness();
    const between = () => { gl.fenceSync(); };
    for (let index = 0; index < 60; index++) { frame(picture()); between(); }
    expect(frame(picture()).repeated).toBe(true);
    between();
    expect(frames.stats().holding).toBe(true);
    // A texture that finished loading writes into one the frame already samples.
    gl.bufferSubData(1, 0, new Float32Array([9]));
    expect(gl.calls.at(-1)).toBe("upload 0 [9]");
    expect(frame(picture())).toEqual({ made: made(picture()), repeated: false });
  });

  it("follows the functions a context has of its own, which Babylon gives it from an extension", () => {
    const { frames, frame, gl } = harness();
    const own = gl as unknown as { disableIndexed(value: number, index: number): void };
    const original = (value: number, index: number) => { gl.calls.push(`disableIndexed ${value} ${index}`); };
    own.disableIndexed = original;
    const pass = (value: number) => (context: FakeContext) => {
      picture()(context);
      own.disableIndexed(BLEND, 1);
      context.drawArrays(4, 0, value);
    };
    for (let index = 0; index < 60; index++) frame(pass(3));
    expect(frame(pass(3))).toEqual({ made: [], repeated: true });
    // The held call is made in its place.
    expect(frame(pass(4)).made).toEqual([...made(picture()), `disableIndexed ${BLEND} 1`, "draw 0 4"]);
    expect(frames.stats().holding).toBe(false);
    expect(own.disableIndexed).toBe(original);
  });

  it("leaves in place what a measurement put before the context's calls while frames are held", () => {
    const { rest, frame, gl } = harness();
    rest(picture());
    const measured: string[] = [];
    const before = gl.drawArrays;
    const probe = function (this: FakeContext, ...args: [number, number, number]) { measured.push("draw"); before.apply(this, args); };
    gl.drawArrays = probe;
    const own = (gl as unknown as { drawArrays: unknown });
    // The probe's frames must all reach the GPU.
    expect(frame(picture(), false)).toEqual({ made: made(picture()), repeated: false });
    expect(measured).toEqual(["draw"]);
    expect(own.drawArrays).toBe(probe);
    rest(picture(), 2);
    expect(frame(picture(), false).made).toEqual(made(picture()));
    expect(own.drawArrays).toBe(probe);
  });

  it("makes each call once where a tool wrapped a call of the context while frames were held", () => {
    const { rest, frame, gl, wait } = harness();
    rest(picture());
    // What the wrapper takes for the context's own call is a follower.
    const taken = gl.drawArrays, asked = gl.isEnabled;
    gl.drawArrays = function (this: FakeContext, ...args) { taken.apply(this, args); };
    gl.isEnabled = function (this: FakeContext, ...args) { return asked.apply(this, args); };
    const draw = (value: number) => (context: FakeContext) => { context.isEnabled(BLEND); picture(value)(context); };
    for (let index = 0; index < 600; index++) expect(frame(draw(index)).made).toEqual(made(draw(index)));
    wait(5000);
    expect(rest(draw(1))).toEqual({ made: [], repeated: true });
    expect(frame(draw(2)).made).toEqual(made(draw(2)));
  });

  it("looks ever more rarely where the canvas is resized at every frame, as two views of different sizes do", () => {
    const { frame, frames } = harness();
    for (let index = 0; index < 60 * 60; index++) { frames.release(); frame(picture()); }
    expect(frames.stats().recorded).toBeLessThan(25);
  });

  it("copies nothing of an upload larger than it keeps", () => {
    const { frame, frames } = harness();
    const data = new Uint8Array(9 * 1024 * 1024), copy = vi.spyOn(Uint8Array.prototype, "set");
    frame((gl) => { gl.bufferSubData(1, 0, data as unknown as Float32Array); });
    expect(copy).not.toHaveBeenCalled();
    copy.mockRestore();
    expect(frames.stats().ended).toBe("too much uploaded");
  });

  it("is not held while anything is drawn between two frames: it works from the state the frame left", () => {
    const { frames, frame, gl } = harness();
    // Another view's draw, the same after every frame: with the frame held, it would draw with its own leftovers.
    const between = () => { gl.drawArrays(4, 0, 6); };
    for (let index = 0; index < 90; index++) { frame(picture()); between(); }
    expect(frames.stats()).toMatchObject({ holding: false, repeated: 0, ended: "drawArrays between frames" });
    // Looked for ever more rarely.
    expect(frames.stats().recorded).toBeLessThan(6);
  });

  it("follows a context for one view at a time, and one made meanwhile leaves the context as it was", () => {
    const { frames, rest, gl } = harness();
    const native = Object.getPrototypeOf(gl) as object;
    rest(picture());
    expect(frames.stats().holding).toBe(true);
    // A second view on the Engine starts while the first one's frames are held.
    const other = new RepeatedFrames(gl, {});
    other.begin(5000, true);
    gl.drawArrays(4, 0, 9);
    expect(other.end()).toBe(false);
    expect(gl.calls.at(-1)).toBe("draw 0 9");
    expect([frames.stats().holding, other.stats().recorded]).toEqual([false, 0]);
    expect(Object.getPrototypeOf(gl)).toBe(native);
    other.begin(5016, true);
    other.release();
    expect(other.stats().recorded).toBe(1);
    expect(Object.getPrototypeOf(gl)).toBe(native);
  });

  it("leaves a frame that must reach the GPU alone", () => {
    const { frame, rest, frames } = harness();
    rest(picture());
    expect(frame(picture(), false)).toEqual({ made: made(picture()), repeated: false });
    expect(frames.stats().holding).toBe(false);
  });

  it("lets the context go at once when turned off, follows no frame until turned on again, and then holds again", () => {
    const { frames, gl, frame, rest, wait } = harness();
    rest(picture());
    gl.calls.length = 0;
    // Off in the middle of a held frame: what was held back is made, and the rest goes straight through.
    frames.begin(1e6, true);
    gl.bindFramebuffer(FRAMEBUFFER, null);
    expect(gl.calls).toEqual([]);
    frames.setEnabled(false);
    expect(gl.calls).toEqual(["bind null"]);
    expect(Object.getPrototypeOf(gl)).toBe(FakeContext.prototype);
    gl.clear(COLOR_BUFFER_BIT);
    expect(frames.end()).toBe(false);
    const { recorded } = frames.stats();
    for (let index = 0; index < 1200; index++) {
      frames.begin(1e6 + index * 1000, true);
      expect(Object.getPrototypeOf(gl)).toBe(FakeContext.prototype);
      expect(frames.end()).toBe(false);
      expect(frame(picture())).toEqual({ made: made(picture()), repeated: false });
    }
    expect(frames.stats()).toMatchObject({ holding: false, recorded, ended: "turned off" });
    frames.setEnabled(true);
    wait(1e7);
    expect(rest(picture())).toEqual({ made: [], repeated: true });
  });

  it("makes a held frame's calls when the context is let go in its middle", () => {
    const { frames, gl, rest } = harness();
    rest(picture());
    gl.calls.length = 0;
    frames.begin(1e6, true);
    gl.bindFramebuffer(FRAMEBUFFER, null);
    gl.clear(COLOR_BUFFER_BIT);
    expect(gl.calls).toEqual([]);
    frames.release();
    expect(gl.calls).toEqual(["bind null", "clear 16384"]);
    gl.drawArrays(4, 0, 3);
    expect(gl.calls).toHaveLength(3);
    expect(Object.getPrototypeOf(gl)).toBe(FakeContext.prototype);
  });
});

describe("a frame that reads what the last one drew", () => {
  const target: Target = { name: "target", texture: { id: 1 } };
  const never = (draw: (gl: FakeContext) => void, engine?: RepeatedFramesEngine) => {
    const { rest, frames } = harness(engine);
    expect(rest(draw, 600).repeated).toBe(false);
    expect(frames.stats().repeated).toBe(0);
  };

  it("is never held: it blends into a target it did not clear", () => {
    never((gl) => { gl.bindFramebuffer(FRAMEBUFFER, target); gl.enable(BLEND); gl.drawArrays(4, 0, 3); });
  });

  it("is never held: it samples a target before it draws it", () => {
    never((gl) => {
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.clear(COLOR_BUFFER_BIT);
      gl.activeTexture(TEXTURE0);
      gl.bindTexture(TEXTURE_2D, target.texture);
      gl.drawArrays(4, 0, 3);
      gl.bindFramebuffer(FRAMEBUFFER, target);
      gl.bindTexture(TEXTURE_2D, null);
      gl.clear(COLOR_BUFFER_BIT);
    });
  });

  it("is held where the target it samples before drawing it is one its owner says settles", () => {
    // The same calls as the frame above that is never held.
    const memory: Target = { name: "memory", texture: { id: 7 } };
    settlesBetweenFrames({ _hardwareTexture: { underlyingResource: memory.texture } });
    const { rest } = harness();
    expect(rest((gl) => {
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.clear(COLOR_BUFFER_BIT);
      gl.activeTexture(TEXTURE0);
      gl.bindTexture(TEXTURE_2D, memory.texture);
      gl.drawArrays(4, 0, 3);
      gl.bindFramebuffer(FRAMEBUFFER, memory);
      gl.bindTexture(TEXTURE_2D, null);
      gl.clear(COLOR_BUFFER_BIT);
    }, 600).repeated).toBe(true);
  });

  it("is never held: it blends into a layer attached after the one it cleared", () => {
    never((gl) => {
      gl.bindFramebuffer(FRAMEBUFFER, target);
      gl.framebufferTextureLayer(FRAMEBUFFER, COLOR_ATTACHMENT0, target.texture, 0, 0);
      gl.clear(COLOR_BUFFER_BIT);
      gl.framebufferTextureLayer(FRAMEBUFFER, COLOR_ATTACHMENT0, target.texture, 0, 1);
      gl.enable(BLEND);
      gl.drawArrays(4, 0, 3);
      gl.disable(BLEND);
    });
  });

  it("is never held: it copies into a texture that it sampled before", () => {
    never((gl) => {
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.clear(COLOR_BUFFER_BIT);
      gl.activeTexture(TEXTURE0);
      gl.bindTexture(TEXTURE_2D, target.texture);
      gl.drawArrays(4, 0, 3);
      gl.copyTexSubImage2D();
    });
  });

  it("is never held: it copies the canvas before it draws on it", () => {
    never((gl) => {
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.activeTexture(TEXTURE0);
      gl.bindTexture(TEXTURE_2D, target.texture);
      gl.copyTexSubImage2D();
      gl.clear(COLOR_BUFFER_BIT);
      gl.drawArrays(4, 0, 3);
    });
  });

  it("is never held: it steps GPU particles", () => {
    never((gl) => { picture()(gl); gl.beginTransformFeedback(); gl.drawArrays(0, 0, 9); });
  });

  it("is held where it samples a target it drew first", () => {
    const { rest } = harness();
    expect(rest((gl) => {
      gl.activeTexture(TEXTURE0);
      gl.bindTexture(TEXTURE_2D, null);
      gl.bindFramebuffer(FRAMEBUFFER, target);
      gl.clear(COLOR_BUFFER_BIT);
      gl.drawArrays(4, 0, 3);
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.bindTexture(TEXTURE_2D, target.texture);
      gl.drawArrays(4, 0, 3);
    }).repeated).toBe(true);
  });

  it("counts only the textures its program samples, not one a unit still holds from an earlier pass", () => {
    const program = {};
    const engine: RepeatedFramesEngine = {
      _currentProgram: program,
      _currentEffect: { _samplerList: ["map"], _samplers: { map: 1 }, _pipelineContext: { program } },
    };
    const { rest } = harness(engine);
    expect(rest((gl) => {
      // Unit 0 holds the target from the last frame's final pass; the program reads unit 1.
      gl.bindFramebuffer(FRAMEBUFFER, target);
      gl.clear(COLOR_BUFFER_BIT);
      gl.drawArrays(4, 0, 3);
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.activeTexture(TEXTURE0);
      gl.bindTexture(TEXTURE_2D, target.texture);
      gl.drawArrays(4, 0, 3);
    }).repeated).toBe(true);
  });
});
