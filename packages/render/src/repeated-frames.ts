/**
 * Frames that repeat the last one, kept from the GPU.
 *
 * A game at rest (a menu, a card or word game waiting for a tap) draws the same picture at the display's rate, an idle
 * editor viewport at half its cap, and the GPU and the browser's compositor work through every one of those frames. The
 * view runs each frame in full as always, so nothing it shows is ever late, but while its frames repeat, their WebGL
 * calls are compared with the last submitted frame's instead of made. A frame whose every call and upload is the same submits nothing, and the canvas
 * keeps its picture. At the first call that differs, the calls held back so far, which are the recorded ones, are made,
 * and the rest of the frame goes to the GPU as it comes: the GPU gets the frame it would have had.
 *
 * Phases: `off` (the context is untouched), `watch` (after an attempt found the game moving: only the call that changed
 * then is kept, and one that changes again ends the attempt, so a game that keeps moving copies one call, not a frame),
 * `record` (one frame's calls are made and kept), `verify` (made and
 * compared; the first difference ends the attempt, so a game in motion pays for one recorded frame every few seconds)
 * and `hold` (compared, not made). Calls between two frames (the frame end's, another view's, an upload that finished)
 * are always made, and one that is not a question or a fence ends the attempt: it works from the state the frame before
 * left, which a held frame leaves as it was.
 *
 * Equal calls give an equal picture unless a frame reads what the last one drew. Such a frame is never held: one that
 * steps GPU particles, blends into a target it did not clear, or samples a target before it draws it. The one exception
 * is a target its owner declares to settle (`settlesBetweenFrames`): frames with equal calls reach one picture within
 * fewer frames than must repeat before one is held (`EQUAL_FRAMES`), and stay on it.
 */

type Method = (...args: unknown[]) => unknown;
type Context = Record<string, unknown>;

/** What the feedback check reads of the Engine (Babylon 9.40 internals). */
export interface RepeatedFramesEngine {
  _boundTexturesCache?: Record<string, { _hardwareTexture?: { underlyingResource?: object | null } | null } | null | undefined>;
  _currentTextureChannel?: number;
  _currentEffect?: {
    _samplerList: readonly string[];
    _samplers: Record<string, number>;
    _pipelineContext?: { program?: object | null } | null;
  } | null;
  _currentProgram?: object | null;
}

export interface RepeatedFrameStats {
  /** Frames that repeated the last one, so nothing was submitted for them. */
  repeated: number;
  /** Frames recorded to look for a repeat. */
  recorded: number;
  /** Attempts that watched the call that last changed first; those that saw it change again recorded no frame. */
  watched: number;
  /** Whether frames are held back now. */
  holding: boolean;
  /** Why frames were last followed no further: the call that differed, or what kept a frame from being held. */
  ended: string | null;
}

type Phase = "off" | "watch" | "record" | "verify" | "hold";

/** Frames in a row that must repeat before one is held back: reads across frames the check cannot see settle within it. */
const EQUAL_FRAMES = 30;
/** The wait before the next attempt: after a hold, and doubled after each attempt in a row that found the game moving. */
const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 4000;
/** How much sooner an attempt that watches first begins, so its two frames of watching hold a game at rest no later. */
const WATCH_LEAD_MS = 50;
/** Bytes one recorded frame may upload: past it a copy costs more than an attempt is worth. */
const MAX_RECORDED_BYTES = 8 * 1024 * 1024;

/** Calls that change nothing on the context and whose answer no held call changes. */
const NEUTRAL = new Set(["isContextLost", "getExtension", "getSupportedExtensions", "getContextAttributes", "getAttribLocation", "getUniformLocation"]);
/** Calls that answer from the context's state, which the calls before them decide: a held one gives the recorded answer. */
const ASKS = /^(isEnabled|checkFramebufferStatus|getError|getParameter|getIndexedParameter|get(Tex|Buffer|Sampler|Renderbuffer|FramebufferAttachment)Parameter|getVertexAttrib)$/;
/** The other calls that answer, the GPU's progress among them: a frame that makes one cannot be held back. */
const ANSWERS = /^(get|is|check)[A-Z]|^(fenceSync|deleteSync|clientWaitSync|waitSync|flush|finish|createQuery|deleteQuery|beginQuery|endQuery|readPixels)$/;
/** Calls that make, free or fill GPU objects. */
const BUILDS = /^(create|delete)[A-Z]|^(linkProgram|compileShader|shaderSource|attachShader|detachShader|texStorage[23]D|renderbufferStorage|renderbufferStorageMultisample|beginTransformFeedback)$/;
const DRAWS = /^draw(Arrays|Elements|RangeElements)/;

const TEXTURE0 = 0x84c0;
const BLEND = 0x0be2;
const SCISSOR_TEST = 0x0c11;
const READ_FRAMEBUFFER = 0x8ca8;
const DRAW_FRAMEBUFFER = 0x8ca9;
const DRAW_FRAMEBUFFER_BINDING = 0x8ca6;
const READ_FRAMEBUFFER_BINDING = 0x8caa;
const COLOR_BUFFER_BIT = 0x4000;
const COLOR = 0x1800;
const ATTACHMENT_OBJECT_TYPE = 0x8cd0;
const ATTACHMENT_OBJECT_NAME = 0x8cd1;
const MAX_COLOR_ATTACHMENTS = 0x8cdf;
const COLOR_ATTACHMENT0 = 0x8ce0;
const DEPTH_ATTACHMENT = 0x8d00;

interface Call { name: string; readonly args: unknown[]; answer?: unknown }

const copied = (value: unknown): unknown =>
  ArrayBuffer.isView(value) && !(value instanceof DataView) ? (value as unknown as { slice(): unknown }).slice() : Array.isArray(value) ? value.slice() : value;

function sameBytes(a: ArrayBufferView, b: ArrayBufferView): boolean {
  if (a.byteLength !== b.byteLength || a.constructor !== b.constructor) return false;
  const length = a.byteLength, words = (a.byteOffset & 3) === 0 && (b.byteOffset & 3) === 0 ? length >> 2 : 0;
  if (words) {
    const x = new Int32Array(a.buffer, a.byteOffset, words), y = new Int32Array(b.buffer, b.byteOffset, words);
    for (let i = 0; i < words; i++) if (x[i] !== y[i]) return false;
  }
  const rest = length - words * 4;
  if (!rest) return true;
  const x = new Uint8Array(a.buffer, a.byteOffset + words * 4, rest), y = new Uint8Array(b.buffer, b.byteOffset + words * 4, rest);
  for (let i = 0; i < rest; i++) if (x[i] !== y[i]) return false;
  return true;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (ArrayBuffer.isView(a)) return ArrayBuffer.isView(b) && sameBytes(a, b);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  return Object.is(a, b);
}

/** The native textures of targets that settle (`settlesBetweenFrames`). */
const settling = new WeakSet<object>();

/**
 * Declares that reading `texture` before the frame draws it cannot keep frames with equal calls from repeating: what
 * the frame draws from it and its unchanged inputs is the same picture again after at most a few frames, and then every
 * frame. Pixel Art's memory of its last picture is one (`FrameGraphPixelArtResolveTask`): each frame's choice is the
 * best of the choices that match the last, the last one among them, so an unchanged view only ever moves to a better
 * choice and stops after fewer steps than a block has samples. Call it again for a texture the Engine made anew.
 */
export function settlesBetweenFrames(texture: { _hardwareTexture?: { underlyingResource?: object | null } | null }): void {
  const native = texture._hardwareTexture?.underlyingResource;
  if (native) settling.add(native);
}

/**
 * Whether a frame reads what the frame before drew, followed over one frame's calls: a target blended into without a
 * clear, or sampled before it is drawn (unless it settles, `settlesBetweenFrames`).
 */
class FeedbackCheck {
  /** What was found, or an empty string. */
  found = "";
  private readonly context: Context;
  private readonly engine: RepeatedFramesEngine;
  private readonly units: (object | null)[] = [];
  private unit: number;
  private blend: boolean;
  private scissor: boolean;
  private drawn: object | null;
  private read: object | null;
  private readonly attachments = new Map<object, object[]>();
  /** The colour attachments the device has, and depth: asking for another is an error. */
  private readonly points: readonly number[];
  /** The default framebuffer, as something its writes and clears can be kept under. */
  private readonly canvas = {};
  private readonly cleared = new Set<object>();
  private readonly written = new Set<object>();
  private readonly readFirst = new Set<object>();

  constructor(context: Context, engine: RepeatedFramesEngine) {
    this.context = context;
    this.engine = engine;
    const bound = engine._boundTexturesCache;
    if (bound) for (const unit in bound) this.units[Number(unit)] = bound[unit]?._hardwareTexture?.underlyingResource ?? null;
    this.unit = Math.max(0, engine._currentTextureChannel ?? 0);
    const colors = Number(this.ask("getParameter", MAX_COLOR_ATTACHMENTS)) || 4;
    this.points = [...Array.from({ length: Math.min(8, colors) }, (_, index) => COLOR_ATTACHMENT0 + index), DEPTH_ATTACHMENT];
    this.blend = this.ask("isEnabled", BLEND) === true;
    this.scissor = this.ask("isEnabled", SCISSOR_TEST) === true;
    this.drawn = this.ask("getParameter", DRAW_FRAMEBUFFER_BINDING) as object | null;
    this.read = this.ask("getParameter", READ_FRAMEBUFFER_BINDING) as object | null;
  }

  call(name: string, args: readonly unknown[]): void {
    if (this.found) return;
    if (name === "activeTexture") this.unit = (args[0] as number) - TEXTURE0;
    else if (name === "bindTexture") this.units[this.unit] = (args[1] as object | null) ?? null;
    else if (name === "enable" || name === "disable") {
      if (args[0] === BLEND) this.blend = name === "enable";
      else if (args[0] === SCISSOR_TEST) this.scissor = name === "enable";
    } else if (name === "enableIndexed") {
      if (args[0] === BLEND) this.blend = true;
    } else if (name === "bindFramebuffer") {
      const framebuffer = (args[1] as object | null) ?? null;
      if (args[0] !== READ_FRAMEBUFFER) this.drawn = framebuffer;
      if (args[0] !== DRAW_FRAMEBUFFER) this.read = framebuffer;
    } else if (name.startsWith("framebufferTexture") || name === "framebufferRenderbuffer") {
      // Another texture on the target: read again at its next use.
      const target = args[0] === READ_FRAMEBUFFER ? this.read : this.drawn;
      if (target) {
        this.attachments.delete(target);
        this.cleared.delete(target);
      }
    } else if (name === "clear") {
      if (!this.scissor && ((args[0] as number) & COLOR_BUFFER_BIT)) this.cleared.add(this.drawn ?? this.canvas);
      this.write();
    } else if (name.startsWith("clearBuffer")) {
      if (!this.scissor && args[0] === COLOR) this.cleared.add(this.drawn ?? this.canvas);
      this.write();
    } else if (name === "blitFramebuffer") {
      for (const source of this.attached(this.read)) this.reads(source);
      if (!this.scissor) this.cleared.add(this.drawn ?? this.canvas);
      this.write();
    } else if (name.startsWith("copyTex")) {
      for (const source of this.attached(this.read)) this.reads(source);
      const target = this.units[this.unit];
      if (target) this.writes(target);
    } else if (DRAWS.test(name)) {
      for (const texture of this.sampled()) this.reads(texture);
      if (this.blend && !this.cleared.has(this.drawn ?? this.canvas)) this.found = "blends into a target it did not clear";
      this.write();
    }
  }

  private ask(name: string, value: number): unknown {
    return (this.context[name] as Method | undefined)?.call(this.context, value) ?? null;
  }

  private reads(texture: object | null): void {
    if (texture && !this.written.has(texture) && !settling.has(texture)) this.readFirst.add(texture);
  }

  private write(): void {
    for (const target of this.attached(this.drawn)) this.writes(target);
  }

  private writes(target: object): void {
    if (this.readFirst.has(target)) this.found = "samples a target before it draws it";
    this.written.add(target);
  }

  private attached(framebuffer: object | null): readonly object[] {
    if (!framebuffer) return [this.canvas];
    let known = this.attachments.get(framebuffer);
    if (known) return known;
    known = [];
    const point = framebuffer === this.drawn ? DRAW_FRAMEBUFFER : READ_FRAMEBUFFER;
    const query = this.context.getFramebufferAttachmentParameter as Method;
    for (const attachment of this.points) {
      if (!query.call(this.context, point, attachment, ATTACHMENT_OBJECT_TYPE)) continue;
      const object = query.call(this.context, point, attachment, ATTACHMENT_OBJECT_NAME) as object | null;
      if (object) known.push(object);
    }
    this.attachments.set(framebuffer, known);
    return known;
  }

  /** The textures the drawing program samples; every one bound where the Engine did not bind the program itself. */
  private sampled(): (object | null)[] {
    const effect = this.engine._currentEffect, program = effect?._pipelineContext?.program;
    if (!effect || !program || program !== this.engine._currentProgram) return this.units;
    return effect._samplerList.map((name) => this.units[effect._samplers[name] ?? -1] ?? null);
  }
}

/** The one view following each context, whose prototype it has swapped: another waits for its turn. */
const following = new WeakMap<object, RepeatedFrames>();

export class RepeatedFrames {
  private readonly context: Context;
  private readonly engine: RepeatedFramesEngine;
  /** The context's own prototype, and the one that stands before it while frames are followed. */
  private readonly native: Context;
  private readonly follower: Context;
  private phase: Phase = "off";
  private inFrame = false;
  /**
   * The recorded frame's calls, the first `count` of `frame`, and the bytes they upload, the first `bytes` of `store`.
   * Both are written over by the next recording: a moving game records a frame every few seconds for as long as it
   * runs, and copies made anew each time (megabytes) pile up until the browser collects them, which WebKit puts off for
   * hundreds of megabytes on a large page.
   */
  private readonly frame: Call[] = [];
  private count = 0;
  private store = new Uint8Array(0);
  /** The context's own functions that a follower stands before, as they were: Babylon gives it an extension's. */
  private readonly own = new Map<string, { original: Method; follower: Method }>();
  private cursor = 0;
  private bytes = 0;
  private equal = 0;
  private feedback: FeedbackCheck | null = null;
  private retryAt = 0;
  private retryMs = RETRY_MIN_MS;
  private now = 0;
  private repeated = 0;
  private recorded = 0;
  private watched = 0;
  /** The place in the frame of the call that ended the last attempt, which the next one watches; -1 for none. */
  private changedAt = -1;
  /** The watched call came out the same: the next frame is recorded. */
  private recordNext = false;
  private ended: string | null = null;
  /** Debug (`holdframes off`): no frame is followed, and nothing stands before the context's calls. */
  private enabled = true;
  /** While a call is made on the context: what stands before it only passes on what that call makes. */
  private making = false;

  constructor(context: object, engine: RepeatedFramesEngine) {
    this.context = context as Context;
    this.engine = engine;
    this.native = following.get(context)?.native ?? Object.getPrototypeOf(context) as Context;
    // The context's prototype is swapped, not its methods (and what it has of its own put back, `stand`): every holder of
    // the context is followed, and a context no longer followed is as it was, with nothing in front of its calls.
    this.follower = Object.create(this.native) as Context;
    const names = new Set<string>();
    for (let level: object | null = this.native; level && level !== Object.prototype; level = Object.getPrototypeOf(level) as object | null)
      for (const name of Object.getOwnPropertyNames(level)) {
        if (name === "constructor") continue;
        const descriptor = Object.getOwnPropertyDescriptor(level, name);
        if (typeof descriptor?.value === "function") names.add(name);
      }
    for (const name of names) this.follower[name] = this.followed(name);
  }

  /**
   * A frame begins at `now`. `eligible` false: it must reach the GPU as it is (a load, a capture, a measurement), so
   * nothing is followed.
   */
  begin(now: number, eligible: boolean): void {
    this.now = now;
    if (!this.enabled) return;
    if (!eligible) {
      if (this.phase !== "off") this.stop(false, "a frame the GPU must have");
      this.retryAt = Math.max(this.retryAt, now + RETRY_MIN_MS);
      return;
    }
    if (this.phase === "off") {
      if (now < this.retryAt || following.has(this.context)) return;
      this.stand();
      following.set(this.context, this);
      if (this.changedAt >= 0) {
        this.phase = "watch";
        this.watched += 1;
      } else this.record();
    }
    this.cursor = 0;
    this.inFrame = true;
    // The second frame that repeats is read for feedback; a game in motion never gets there.
    this.feedback = this.phase === "verify" && this.equal === 1 ? new FeedbackCheck(this.nativeCalls(), this.engine) : null;
  }

  private record(): void {
    this.phase = "record";
    this.recorded += 1;
  }

  /** The frame's calls have ended. True when it repeated the last submitted frame and nothing of it was submitted. */
  end(): boolean {
    if (!this.inFrame) return false;
    this.inFrame = false;
    if (this.phase === "off") return false;
    const cursor = this.cursor;
    this.cursor = 0;
    if (this.phase === "watch") {
      // The call came out the same, or the frame was too short to reach it (another picture): record the next.
      if (this.recordNext || cursor <= this.changedAt) {
        this.recordNext = false;
        this.clearFrame();
        this.record();
      }
      return false;
    }
    if (this.phase === "record") {
      this.phase = "verify";
      return false;
    }
    if (cursor !== this.count) {
      // It ended before the recorded one did: what it held back is all of it.
      if (this.phase === "hold") this.replay(cursor);
      this.stop(this.phase !== "hold", "fewer calls");
      return false;
    }
    if (this.phase === "hold") {
      this.repeated += 1;
      return true;
    }
    if (this.feedback?.found) {
      this.stop(true, `reads the last frame: ${this.feedback.found}`);
      return false;
    }
    if (++this.equal >= EQUAL_FRAMES) {
      this.phase = "hold";
      this.retryMs = RETRY_MIN_MS;
    }
    return false;
  }

  /** Stops following the context (a lost context, the view's disposal); a held frame is made first. */
  release(): void {
    if (this.phase === "hold" && this.inFrame) this.replay(this.cursor);
    // A canvas that two views of different sizes share is resized at every frame: looked for ever more rarely.
    if (this.phase !== "off") this.stop(this.phase !== "hold", "released");
    this.inFrame = false;
  }

  /** Debug (`holdframes`): off lets the context go at once, a held frame made first, and keeps it so until on again. */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) return;
    this.release();
    this.ended = "turned off";
  }

  stats(): RepeatedFrameStats {
    return { repeated: this.repeated, recorded: this.recorded, watched: this.watched, holding: this.phase === "hold", ended: this.ended };
  }

  /** The context's own calls, for the feedback check's questions, whatever stands before them. */
  private nativeCalls(): Context {
    return new Proxy({}, { get: (_target, name: string) => (...args: unknown[]) => this.make(name, args) }) as Context;
  }

  /**
   * Makes a call on the context itself, whatever stands before it: a function of its own, `original`, or its prototype's,
   * which is looked up at each call, as a measurement may replace it meanwhile. A wrapper that a tool put on the context
   * while it was followed took a follower for the context's function, so a follower asked from inside a call makes it.
   */
  private make(name: string, args: unknown[], original = this.own.get(name)?.original): unknown {
    const nested = this.making;
    this.making = true;
    try {
      return (original ?? this.native[name] as Method).apply(this.context, args);
    } finally {
      this.making = nested;
    }
  }

  /** Puts the followers before the context's calls: before its prototype's, and before the functions it has of its own. */
  private stand(): void {
    const { context } = this;
    for (const name of Object.keys(context)) {
      const original = context[name];
      if (typeof original !== "function") continue;
      const follower = this.followed(name, original as Method);
      this.own.set(name, { original: original as Method, follower });
      context[name] = follower;
    }
    Object.setPrototypeOf(context, this.follower);
  }

  private stepAside(): void {
    const { context } = this;
    // One replaced meanwhile (a measurement) stays as it is.
    for (const [name, { original, follower }] of this.own) if (context[name] === follower) context[name] = original;
    this.own.clear();
    Object.setPrototypeOf(context, this.native);
  }

  /** Ends the attempt; `changedAt` is the place of the call that changed, for the next one to watch. */
  private stop(moving: boolean, reason: string, changedAt = -1): void {
    this.phase = "off";
    this.changedAt = changedAt;
    this.recordNext = false;
    this.ended = reason;
    this.stepAside();
    following.delete(this.context);
    this.clearFrame();
    this.equal = this.cursor = 0;
    this.feedback = null;
    this.retryAt = this.now + (moving ? this.retryMs : RETRY_MIN_MS) - (changedAt >= 0 ? WATCH_LEAD_MS : 0);
    if (moving) this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs * 2);
  }

  private clearFrame(): void {
    // The records stay for the next recording; the GPU objects they name do not.
    for (let index = 0; index < this.count; index++) {
      const call = this.frame[index]!;
      call.args.length = 0;
      call.answer = undefined;
    }
    this.count = this.bytes = 0;
  }

  /** Makes the first `count` calls of the recorded frame: the ones held back, which were the same. */
  private replay(count: number): void {
    const { frame } = this;
    for (let index = 0; index < count; index++) {
      const { name, args } = frame[index]!;
      this.make(name, args);
    }
  }

  /** What stands before the call `name`: the context's prototype's, or a function of its own, `original`. */
  private followed(name: string, original?: Method): Method {
    const answers = !NEUTRAL.has(name) && ANSWERS.test(name), builds = BUILDS.test(name), neutral = NEUTRAL.has(name);
    const follow = (args: unknown[]): boolean => this.follow(name, args, answers, builds);
    // A follower may outlive the attempt, in the hands of who took it for the context's: it knows its call.
    const make = (args: unknown[]) => this.make(name, args, original ?? this.native[name] as Method);
    if (ASKS.test(name)) return (...args) => (this.making ? make(args) : this.ask(name, args, make));
    return neutral
      ? (...args) => make(args)
      : (...args) => (!this.making && follow(args) ? undefined : make(args));
  }

  /** A question about the context's state: a held frame answers it as the recorded one was answered at the same place. */
  private ask(name: string, args: unknown[], make: (args: unknown[]) => unknown): unknown {
    const asked = () => make(args);
    if (this.phase === "off" || !this.inFrame) return asked();
    if (this.phase === "watch") {
      this.watch(name, args);
      return asked();
    }
    if (this.phase === "record") {
      const answer = asked();
      const call = this.keep(name, args);
      if (call) call.answer = copied(answer);
      return answer;
    }
    const expected = this.recordedCall();
    if (!expected || !this.same(expected, name, args)) {
      this.differ(name);
      return asked();
    }
    if (this.phase === "hold") {
      this.cursor += 1;
      return copied(expected.answer);
    }
    const answer = asked();
    if (sameValue(expected.answer, answer)) this.cursor += 1;
    else this.differ(name);
    return answer;
  }

  /** Follows one call; true when it is held back. */
  private follow(name: string, args: unknown[], answers: boolean, builds: boolean): boolean {
    if (this.phase === "off") return false;
    if (!this.inFrame) {
      // A fence or a query between frames says nothing about the picture.
      if (!answers) this.stop(this.phase !== "hold", `${name} between frames`);
      return false;
    }
    if (answers || builds) {
      this.differ(name);
      return false;
    }
    if (this.phase === "watch") {
      this.watch(name, args);
      return false;
    }
    if (this.phase === "record") {
      this.keep(name, args);
      return false;
    }
    const expected = this.recordedCall();
    if (!expected || !this.same(expected, name, args)) {
      this.differ(name);
      return false;
    }
    this.cursor += 1;
    this.feedback?.call(name, args);
    return this.phase === "hold";
  }

  /** The frame turned out not to repeat: what it held back is made, and the rest goes straight to the context. */
  private differ(name: string): void {
    const held = this.phase === "hold";
    if (held) this.replay(this.cursor);
    this.stop(!held, `${name} in ${held ? "a held" : "a followed"} frame`, this.phase === "verify" ? this.cursor : -1);
    this.inFrame = false;
  }

  /** Watches a call: keeps the one that last changed, and at the next frame ends the attempt or, unchanged, records. */
  private watch(name: string, args: unknown[]): void {
    const at = this.cursor++;
    if (at !== this.changedAt) return;
    if (this.count === 0) {
      this.keep(name, args);
      return;
    }
    if (!this.same(this.frame[0]!, name, args)) {
      this.stop(true, `${name} changes at every look`, at);
      this.inFrame = false;
      return;
    }
    // The rest of this frame goes unrecorded: the next one is recorded from its first call.
    this.clearFrame();
    this.recordNext = true;
  }

  private same(expected: Call, name: string, args: readonly unknown[]): boolean {
    if (expected.name !== name || expected.args.length !== args.length) return false;
    for (let i = 0; i < args.length; i++) if (!sameValue(expected.args[i], args[i])) return false;
    return true;
  }

  /** The recorded call at the cursor; undefined past the last. */
  private recordedCall(): Call | undefined {
    return this.cursor < this.count ? this.frame[this.cursor] : undefined;
  }

  /** Records a call; null when it ended the attempt. */
  private keep(name: string, args: readonly unknown[]): Call | null {
    const call = this.frame[this.count] ??= { name, args: [] };
    this.count += 1;
    call.name = name;
    for (const value of args) {
      if (typeof value !== "object" || value === null) call.args.push(value);
      else if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const kept = this.keepBytes(value);
        if (!kept) {
          this.stop(true, "too much uploaded");
          this.inFrame = false;
          return null;
        }
        call.args.push(kept);
      } else if (Array.isArray(value)) call.args.push(copied(value));
      // An image, a canvas or a video: its pixels may change with the object the same. A buffer without a view likewise.
      else if (value instanceof ArrayBuffer || value instanceof DataView || /Image|Canvas|Video|Bitmap|Frame$|^SharedArrayBuffer$/.test(value.constructor?.name ?? "")) {
        this.stop(true, `${name} from an image`);
        this.inFrame = false;
        return null;
      } else call.args.push(value);
    }
    return call;
  }

  /** A copy of `view` in the store, as the same kind of array; null past what one frame may upload. */
  private keepBytes(view: ArrayBufferView): ArrayBufferView | null {
    // Every kind of array starts at a multiple of its element's size, 8 bytes at most.
    const start = (this.bytes + 7) & ~7, end = start + view.byteLength;
    if (end > MAX_RECORDED_BYTES) return null;
    // A store that grows leaves the views before in the old one, which goes with them at the next recording.
    if (end > this.store.length) this.store = new Uint8Array(Math.max(end, Math.min(MAX_RECORDED_BYTES, this.store.length * 2)));
    this.store.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), start);
    this.bytes = end;
    const Kind = view.constructor as new (buffer: ArrayBufferLike, offset: number, length: number) => ArrayBufferView;
    return new Kind(this.store.buffer, start, (view as unknown as { length: number }).length);
  }
}
