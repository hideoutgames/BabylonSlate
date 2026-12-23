import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";

/**
 * What a frame asked of the GPU, as one number: every WebGL call that can reach a pixel, in order, with its arguments
 * and the bytes it uploaded. Two frames in a row with one fingerprint drew the same picture, since they ran the same
 * commands on the same textures and buffers, so the next frame would draw it again (`still-view.ts` holds the view then).
 *
 * Texture and uniform buffer binds, and how a texture is sampled, are read at each draw, as what the drawing program's
 * samplers and blocks hold, not as the calls that got them there: one already in place is left out, so the same draw
 * makes more or fewer calls by what drew before it.
 * For the same reason a recorded frame starts with the Engine's state caches wiped (`wipeCaches`), so it sets every
 * state it draws with, whatever ran on the Engine since the frame before.
 *
 * The frame is recorded through a stand-in for the Engine's context (`_gl`) that notes each call and makes it on the
 * real one: the context itself is never wrapped, so a frame that is not recorded costs nothing.
 */

type Method = (...args: unknown[]) => unknown;
type Context = Record<string, unknown>;
type EngineTexture = {
  _hardwareTexture?: { underlyingResource?: object | null } | null;
  samplingMode?: number;
  _comparisonFunction?: number;
  _cachedAnisotropicFilteringLevel?: number | null;
  _cachedWrapU?: number | null;
  _cachedWrapV?: number | null;
  _cachedWrapR?: number | null;
} | null | undefined;
type EngineEffect = {
  _samplerList: readonly string[];
  _samplers: Record<string, number>;
  _uniformBuffersNames: Record<string, number>;
  _pipelineContext?: { program?: object | null } | null;
};
/** What the fingerprint reads of a WebGL Engine (Babylon 9.40 internals). */
type NativeEngine = AbstractEngine & {
  _gl?: Context | null;
  webGLVersion?: number;
  _boundTexturesCache?: Record<string, EngineTexture>;
  _currentTextureChannel?: number;
  _currentEffect?: EngineEffect | null;
  _currentProgram?: object | null;
};

/** Calls that change no pixel: queries, fences and read-backs. */
const UNSEEN = /^(get|is|check)[A-Z]|^(fenceSync|deleteSync|clientWaitSync|waitSync|flush|finish|createQuery|deleteQuery|beginQuery|endQuery|readPixels|hint)$/;
/** A frame that makes, fills or frees GPU objects is still settling: no two such frames are alike. */
const SETTLING = /^(create|delete)[A-Z]|^(linkProgram|compileShader|shaderSource|attachShader|detachShader|texStorage[23]D|renderbufferStorage|renderbufferStorageMultisample)$/;

const DRAW = /^draw(Arrays|Elements|RangeElements)/;
/** Calls on the texture the active unit holds. */
const ON_TEXTURE = /^(tex(Image|SubImage)|copyTex|compressedTex|generateMipmap)/;
const TEXTURE0 = 0x84c0;
const UNIFORM_BUFFER = 0x8a11;
const UNIFORM_BUFFER_BINDING = 0x8a28;
const UNIFORM_BUFFER_START = 0x8a29;
const UNIFORM_BUFFER_SIZE = 0x8a2a;
/** The uniform buffer binding points followed: what WebGL2 gives a vertex stage at least, more than any program here uses. */
const BLOCKS = 12;

const PRIME_LOW = 0x01000193;
const PRIME_HIGH = 0x85ebca6b;
/** Argument kinds with no value of their own, and what separates two calls. */
const TAG_NULL = 0x9e3779b1;
const TAG_UNDEFINED = 0x7f4a7c15;
const TAG_CALL = 0x632be59b;

function resource(texture: EngineTexture): object | null {
  return texture?._hardwareTexture?.underlyingResource ?? null;
}

/** Every method on `context`'s prototype chain and on itself, by name. */
function methodNames(context: object): string[] {
  const names = new Set<string>();
  for (let level: object | null = context; level && level !== Object.prototype; level = Object.getPrototypeOf(level) as object | null)
    for (const name of Object.getOwnPropertyNames(level)) if (name !== "constructor") names.add(name);
  return [...names];
}

export class GlFrameFingerprint {
  /** Stands in for the context while a frame is recorded. */
  readonly standIn: Context;
  private low = 0;
  private high = 0;
  private settling = false;
  private readonly ids = new WeakMap<object, number>();
  private nextId = 1;
  private engine: NativeEngine | null = null;
  /** The texture each unit holds, and the active unit. */
  private readonly units: (object | null)[] = [];
  private unit = 0;
  /** The buffer each uniform block binding point holds, and the range of it (start and size, 0 and 0 for the whole). */
  private readonly blocks: (object | null)[] = [];
  private readonly ranges: number[] = [];
  /** The units each Effect's samplers read, for as many samplers as it had, and the binding points of its blocks. */
  private readonly reads = new WeakMap<object, { samplers: number; units: readonly number[]; blocks: readonly number[] }>();
  private readonly double = new Float64Array(1);
  private readonly words = new Uint32Array(this.double.buffer);

  private readonly source: Context;

  constructor(context: object) {
    const source = (this.source = context as Context);
    // `instanceof` and the constants hold; every member that reads the real context's own slots is defined below.
    const standIn = Object.create(Object.getPrototypeOf(context) as object) as Context;
    let index = 0;
    for (const name of methodNames(context)) {
      let value: unknown;
      try { value = source[name]; } catch { continue; }
      if (typeof value !== "function") {
        Object.defineProperty(standIn, name, {
          configurable: true, enumerable: true,
          get: () => source[name],
          set: (next: unknown) => { source[name] = next; },
        });
        continue;
      }
      standIn[name] = this.recorder(source, name, ++index);
    }
    this.standIn = standIn;
  }

  begin(engine: AbstractEngine): void {
    const native = (this.engine = engine as NativeEngine);
    this.units.length = 0;
    const bound = native._boundTexturesCache;
    if (bound) for (const unit in bound) this.units[Number(unit)] = resource(bound[unit]);
    this.unit = Math.max(0, native._currentTextureChannel ?? 0);
    const held = (kind: number, block: number) => (this.source.getIndexedParameter as Method | undefined)?.call(this.source, kind, block);
    this.blocks.length = this.ranges.length = 0;
    for (let block = 0; block < BLOCKS; block++)
      this.hold(block, held(UNIFORM_BUFFER_BINDING, block), held(UNIFORM_BUFFER_START, block), held(UNIFORM_BUFFER_SIZE, block));
    this.low = 0x811c9dc5;
    this.high = 0x2f0b4c47;
    this.settling = false;
  }

  /** The frame's fingerprint; null for a frame no other can equal (it made or freed GPU objects, or uploaded an image). */
  end(): number | null {
    this.engine = null;
    return this.settling ? null : (this.high & 0x1fffff) * 0x1_0000_0000 + (this.low >>> 0);
  }

  private recorder(source: Context, name: string, id: number): Method {
    // Looked up at each call: a measurement may wrap the context's calls meanwhile (`webgl-call-timer.ts`).
    if (UNSEEN.test(name)) return (...args) => (source[name] as Method)(...args);
    if (SETTLING.test(name)) {
      return (...args) => {
        this.settling = true;
        return (source[name] as Method)(...args);
      };
    }
    if (name === "activeTexture") {
      return (...args) => {
        this.unit = (args[0] as number) - TEXTURE0;
        return (source[name] as Method)(...args);
      };
    }
    if (name === "bindTexture") {
      return (...args) => {
        this.units[this.unit] = (args[1] as object | null | undefined) ?? null;
        return (source[name] as Method)(...args);
      };
    }
    if (name === "bindBufferBase" || name === "bindBufferRange") {
      return (...args) => {
        // A transform feedback target: the frame steps GPU particles.
        if (args[0] !== UNIFORM_BUFFER) this.settling = true;
        else this.hold(args[1] as number, args[2], args[3], args[4]);
        return (source[name] as Method)(...args);
      };
    }
    if (name === "texParameteri" || name === "texParameterf") {
      return (...args) => {
        // The Engine's own textures say how they are sampled (`sampledTexture`).
        const texture = this.units[this.unit] ?? null;
        if (texture !== resource(this.engine?._boundTexturesCache?.[this.unit])) {
          this.word(TAG_CALL ^ id);
          this.argument(texture);
          for (const arg of args) this.argument(arg);
        }
        return (source[name] as Method)(...args);
      };
    }
    const draws = DRAW.test(name), onTexture = ON_TEXTURE.test(name);
    return (...args) => {
      this.word(TAG_CALL ^ id);
      if (draws) this.bindings();
      else if (onTexture) this.argument(this.units[this.unit] ?? null);
      for (let i = 0; i < args.length; i++) this.argument(args[i]);
      return (source[name] as Method)(...args);
    };
  }

  private hold(block: number, buffer: unknown, start: unknown, size: unknown): void {
    this.blocks[block] = (buffer as object | null | undefined) ?? null;
    this.ranges[2 * block] = (start as number | undefined) ?? 0;
    this.ranges[2 * block + 1] = (size as number | undefined) ?? 0;
  }

  private block(block: number): void {
    this.argument(this.blocks[block] ?? null);
    this.word(this.ranges[2 * block] ?? 0);
    this.word(this.ranges[2 * block + 1] ?? 0);
  }

  /** What `unit` holds and, where the Engine bound it, how it is sampled. */
  private texture(unit: number): void {
    const held = this.units[unit] ?? null;
    this.argument(held);
    const texture = this.engine?._boundTexturesCache?.[unit];
    if (!held || !texture || resource(texture) !== held) return;
    this.argument(texture.samplingMode);
    this.argument(texture._comparisonFunction);
    this.argument(texture._cachedAnisotropicFilteringLevel);
    this.argument(texture._cachedWrapU);
    this.argument(texture._cachedWrapV);
    this.argument(texture._cachedWrapR);
  }

  /** The textures and uniform buffers the drawing program reads; every one bound where the Engine did not bind the program itself. */
  private bindings(): void {
    const effect = this.engine?._currentEffect;
    const program = effect?._pipelineContext?.program;
    if (!effect || !program || program !== this.engine?._currentProgram) {
      for (let unit = 0; unit < this.units.length; unit++) this.texture(unit);
      for (let block = 0; block < this.blocks.length; block++) this.block(block);
      return;
    }
    let known = this.reads.get(effect);
    if (!known || known.samplers !== effect._samplerList.length) {
      known = {
        samplers: effect._samplerList.length,
        units: effect._samplerList.map((name) => effect._samplers[name] ?? -1).filter((unit) => unit >= 0),
        blocks: Object.values(effect._uniformBuffersNames ?? {}),
      };
      this.reads.set(effect, known);
    }
    for (const unit of known.units) this.texture(unit);
    for (const block of known.blocks) this.block(block);
  }

  private word(value: number): void {
    this.low = Math.imul(this.low ^ value, PRIME_LOW);
    this.high = Math.imul((this.high ^ value) + (this.low >>> 15), PRIME_HIGH);
  }

  private number(value: number): void {
    if ((value | 0) === value && !Object.is(value, -0)) { this.word(value); return; }
    this.double[0] = value;
    this.word(this.words[0]!);
    this.word(this.words[1]!);
  }

  private argument(value: unknown): void {
    if (typeof value === "number") this.number(value);
    else if (typeof value === "boolean") this.word(value ? 1 : 0);
    else if (value === null) this.word(TAG_NULL);
    else if (value === undefined) this.word(TAG_UNDEFINED);
    else if (typeof value === "string") for (let i = 0; i < value.length; i++) this.word(value.charCodeAt(i));
    else if (ArrayBuffer.isView(value)) this.bytes(value.buffer, value.byteOffset, value.byteLength);
    else if (value instanceof ArrayBuffer) this.bytes(value, 0, value.byteLength);
    else if (Array.isArray(value)) {
      this.word(value.length);
      for (const item of value) this.argument(item);
    } else if (typeof value === "object") {
      // An image, a canvas or a video brings pixels the frame cannot answer for.
      if (/Image|Canvas|Video|Bitmap|Frame$/.test(value.constructor?.name ?? "")) this.settling = true;
      this.word(this.idOf(value));
    }
  }

  private bytes(buffer: ArrayBufferLike, offset: number, length: number): void {
    this.word(length);
    const aligned = (offset & 3) === 0 ? length >> 2 : 0;
    if (aligned) {
      const words = new Int32Array(buffer, offset, aligned);
      let low = this.low, high = this.high;
      for (let i = 0; i < aligned; i++) {
        const value = words[i]!;
        low = Math.imul(low ^ value, PRIME_LOW);
        high = Math.imul((high ^ value) + (low >>> 15), PRIME_HIGH);
      }
      this.low = low;
      this.high = high;
    }
    const rest = length - aligned * 4;
    if (!rest) return;
    const tail = new Uint8Array(buffer, offset + aligned * 4, rest);
    for (let i = 0; i < rest; i++) this.word(tail[i]!);
  }

  private idOf(value: object): number {
    let id = this.ids.get(value);
    if (id === undefined) this.ids.set(value, (id = this.nextId++));
    return id;
  }
}

const recorders = new WeakMap<object, GlFrameFingerprint>();

/**
 * Records `engine`'s calls from now until the function it returns is called, which gives the frame's fingerprint: null
 * for a frame no other can equal. Null on an Engine without a WebGL2 context, which records nothing.
 */
export function recordFrame(engine: AbstractEngine): (() => number | null) | null {
  const native = engine as NativeEngine;
  const context = native._gl;
  if (!context || native.webGLVersion !== 2) return null;
  let recorder = recorders.get(context);
  if (!recorder) recorders.set(context, (recorder = new GlFrameFingerprint(context)));
  engine.wipeCaches(true);
  const { standIn } = recorder;
  native._gl = standIn;
  recorder.begin(engine);
  return () => {
    // A context restored meanwhile brought its own.
    if (native._gl === standIn) native._gl = context;
    return recorder.end();
  };
}
