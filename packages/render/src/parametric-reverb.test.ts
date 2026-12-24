import { describe, expect, it } from "vitest";
import {
  AUDIO_REVERB_ALLPASS_COUNT,
  AUDIO_REVERB_COMB_COUNT,
  encodeAudioReverbChunk,
  normalizeAudioPayload,
} from "@haptic/assets";
import { FakeAudioPlaybackBackend } from "./audio-playback-backend";
import { AudioService } from "./audio-service";
import {
  connectParametricReverb,
  parametricReverbTopology,
} from "./parametric-reverb";

/** A parameter: `value` is what it was last told to reach, `now` where it is on its way there. */
class MockParam {
  now = 0;
  private target = 0;
  private glide = 0;
  private later: { value: number; at: number } | null = null;
  /** What this moment's changes started from: Web Audio's cancel at a time takes back what was set at that very time. */
  private before: { at: number; now: number; target: number; glide: number } | null = null;
  constructor(private readonly clock: { currentTime: number }) {}
  get value(): number { return this.target; }
  set value(value: number) { this.target = this.now = value; this.glide = 0; }
  get glides(): boolean { return this.glide > 0; }
  setValueAtTime(value: number, at: number): void {
    if (at > this.clock.currentTime) this.later = { value, at };
    else {
      this.keep();
      this.value = value;
    }
  }
  setTargetAtTime(value: number, ...[, glide]: [at: number, glide: number]): void { this.keep(); this.target = value; this.glide = glide; }
  cancelScheduledValues(at: number): void {
    if (this.later && this.later.at >= at) this.later = null;
    if (!this.before || this.before.at < at) return;
    const { now, target, glide } = this.before;
    Object.assign(this, { now, target, glide });
    this.before = null;
  }
  private keep(): void {
    const at = this.clock.currentTime;
    if (this.before?.at !== at) this.before = { at, now: this.now, target: this.target, glide: this.glide };
  }
  /** Moves on by `seconds`, as Web Audio's exponential approach. */
  step(seconds: number): number {
    if (this.later && this.later.at <= this.clock.currentTime) {
      this.value = this.later.value;
      this.later = null;
    }
    if (this.glide > 0) this.now += (this.target - this.now) * (1 - Math.exp(-seconds / this.glide));
    return this.now;
  }
}

type MockNode = {
  kind: string;
  connections: MockNode[];
  connect: (dest: MockNode) => MockNode;
  disconnect: (dest?: MockNode) => void;
  gain: MockParam;
  delayTime: { value: number };
  type: string;
  frequency: MockParam;
  Q: { value: number };
};

function mockAudioGraph(): {
  context: BaseAudioContext & { currentTime: number };
  input: AudioNode;
  output: AudioNode;
  nodes: MockNode[];
} {
  const nodes: MockNode[] = [];
  const clock = { currentTime: 12 };
  const create = (kind: string): MockNode => {
    const node: MockNode = {
      kind,
      connections: [],
      connect(dest) {
        this.connections.push(dest);
        return dest;
      },
      disconnect(dest) {
        this.connections = dest ? this.connections.filter((node) => node !== dest) : [];
      },
      gain: new MockParam(clock),
      delayTime: { value: 0 },
      type: "",
      frequency: new MockParam(clock),
      // Web Audio's default.
      Q: { value: 1 },
    };
    nodes.push(node);
    return node;
  };
  return {
    context: Object.assign(clock, {
      createGain: () => create("gain"),
      createDelay: () => create("delay"),
      createBiquadFilter: () => create("filter"),
    }) as unknown as BaseAudioContext & { currentTime: number },
    input: create("input") as unknown as AudioNode,
    output: create("output") as unknown as AudioNode,
    nodes,
  };
}

/** The highest gain a Web Audio low-pass gives any frequency (its biquad, whose Q is in dB). */
function lowpassPeak(frequency: number, qDb: number, sampleRate = 48_000): number {
  const w0 = 2 * Math.PI * frequency / sampleRate, alpha = Math.sin(w0) / (2 * 10 ** (qDb / 20)), cos = Math.cos(w0);
  const b0 = (1 - cos) / 2, b1 = 1 - cos, a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  let peak = 0;
  for (let step = 0; step <= 4000; step++) {
    const w = Math.PI * step / 4000;
    const above = Math.hypot(b0 + b1 * Math.cos(w) + b0 * Math.cos(2 * w), b1 * Math.sin(w) + b0 * Math.sin(2 * w));
    peak = Math.max(peak, above / Math.hypot(a0 + a1 * Math.cos(w) + a2 * Math.cos(2 * w), a1 * Math.sin(w) + a2 * Math.sin(2 * w)));
  }
  return peak;
}

const SAMPLE_RATE = 24_000;

/**
 * Runs a mock graph sample by sample, on from where the last call left it: what reaches the output in `seconds` while
 * `signal` (by the time since the call) enters it. Low-passes follow Web Audio's biquad, whose Q is in dB.
 */
function player(graph: ReturnType<typeof mockAudioGraph>): (seconds: number, signal: (time: number) => number) => Float64Array {
  const inputs = new Map<MockNode, MockNode[]>(graph.nodes.map((node) => [node, []]));
  for (const node of graph.nodes) for (const next of node.connections) inputs.get(next)!.push(node);
  const state = new Map(graph.nodes.map((node) => [node, { out: 0, at: 0, line: new Float64Array(SAMPLE_RATE / 10), x1: 0, x2: 0, y1: 0, y2: 0 }]));
  // Every node after the ones that feed it; a delay's output is known before its input, which closes the loops.
  const order: MockNode[] = [];
  const visit = (node: MockNode) => {
    if (order.includes(node)) return;
    if (node.kind !== "delay") for (const input of inputs.get(node)!) if (input.kind !== "delay") visit(input);
    order.push(node);
  };
  const delays = graph.nodes.filter((node) => node.kind === "delay");
  for (const node of graph.nodes) if (node.kind !== "delay") visit(node);
  const entering = (node: MockNode) => inputs.get(node)!.reduce((sum, input) => sum + state.get(input)!.out, 0);
  const input = graph.input as unknown as MockNode, output = graph.output as unknown as MockNode;
  return (seconds, signal) => {
    const heard = new Float64Array(Math.round(seconds * SAMPLE_RATE));
    for (let sample = 0; sample < heard.length; sample += 1) {
      for (const node of delays) {
        const held = state.get(node)!;
        held.out = held.line[(held.at - Math.round(node.delayTime.value * SAMPLE_RATE) + held.line.length) % held.line.length]!;
      }
      for (const node of order) {
        const held = state.get(node)!, x = node === input ? signal(sample / SAMPLE_RATE) : entering(node);
        if (node.kind === "gain") held.out = x * node.gain.step(1 / SAMPLE_RATE);
        else if (node.kind === "filter") {
          const w0 = 2 * Math.PI * node.frequency.step(1 / SAMPLE_RATE) / SAMPLE_RATE, cos = Math.cos(w0);
          const alpha = Math.sin(w0) / (2 * 10 ** (node.Q.value / 20)), b = (1 - cos) / 2;
          held.out = (b * x + 2 * b * held.x1 + b * held.x2 + 2 * cos * held.y1 - (1 - alpha) * held.y2) / (1 + alpha);
          held.x2 = held.x1; held.x1 = x; held.y2 = held.y1; held.y1 = held.out;
        } else held.out = x;
      }
      for (const node of delays) {
        const held = state.get(node)!;
        held.line[held.at] = entering(node);
        held.at = (held.at + 1) % held.line.length;
      }
      heard[sample] = state.get(output)!.out;
      graph.context.currentTime += 1 / SAMPLE_RATE;
    }
    return heard;
  };
}

/** How loud `heard` is from `from` to `to` seconds. */
function loudness(heard: Float64Array, from: number, to: number): number {
  const part = heard.subarray(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE));
  return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length);
}

const silence = () => 0;
/** A tenth of a second of a low tone, which starts and ends softly. */
const tone = (time: number) => time < 0.1 ? Math.sin(2 * Math.PI * 220 * time) * Math.sin(Math.PI * time / 0.1) : 0;

describe("the tail of the reverb", () => {
  /** A closed room at x = 0 and the open at x = 1000, as a listener standing there hears them. */
  const ROOM = { x: 0, wet: 0.5, decay: 0.7, damping: 0.7 }, OPEN = { x: 1000, wet: 0.2, decay: 0.3, damping: 0.4 };

  /** A service whose reverb profile drives a graph, with the listener in the room and "echo" playing into the reverb. */
  async function session(maxVoices?: number) {
    const graph = mockAudioGraph();
    const reverb = connectParametricReverb(graph.context, graph.input, graph.output);
    const backend = new class extends FakeAudioPlaybackBackend {
      profiles = 0;
      override setReverbProfile(profile: { wet: number; decay: number; damping: number }): boolean {
        this.profiles += 1;
        reverb.setProfile(profile);
        return super.setReverbProfile(profile);
      }
    }();
    const service = new AudioService({ backend, ...(maxVoices ? { maxVoices } : {}) });
    const audio = (audioChannelGuid: string | null) => normalizeAudioPayload({ volume: 1, audioChannelGuid });
    service.setLibrary({
      mixerGuid: null,
      mixers: new Map(),
      channels: new Map([["echoes", { parentChannelGuid: null, effects: [{ kind: "environmentReverb", enabled: true }] }]]),
      audio: new Map([["echo", audio("echoes")], ["dry", audio(null)]]),
      attenuations: new Map(),
    });
    for (const guid of ["echo", "dry"]) service.setSourceBytes(guid, new Uint8Array([1]));
    service.setReverbField(encodeAudioReverbChunk({
      dryFallback: false, geometryHash: "rooms", probes: [ROOM, OPEN].map((place) => ({ y: 0, z: 0, volume: 1, openness: 0, ...place })),
    }));
    service.syncListener({ x: ROOM.x, y: 0, z: 0 });
    await service.unlockAsync();
    const start = async (assetGuid: string, voiceId: string) => {
      service.handleCommand({ type: "playSound", assetGuid, voiceId, volume: 1, frameId: 1 });
      await service.flush();
    };
    await start("echo", "first");
    return { graph, backend, service, start, play: player(graph) };
  }
  type Session = Awaited<ReturnType<typeof session>>;

  /** The reverb after 0.12 s of the tone, had the sound gone on in silence. */
  const undisturbed = async () => {
    const { play } = await session();
    play(0.12, tone);
    return play(0.8, silence);
  };

  const endings: [string, (session: Session) => void | Promise<void>][] = [
    ["ends", ({ backend }) => backend.onVoiceEnded?.("first")],
    ["is stopped", async ({ service }) => { service.handleCommand({ type: "stopSound", voiceId: "first" }); await service.flush(); }],
    ["gives way to a sound without reverb at the voice limit", ({ start }) => start("dry", "second")],
  ];
  it.each(endings)("dies away as in the room the last sound %s in, wherever the listener goes", async (_, end) => {
    const last = await session(1);
    last.play(0.12, tone);
    await end(last);
    const sent = last.backend.profiles;
    const tail = [last.play(0.1, silence)];
    for (const x of [100, 500, OPEN.x]) {
      last.service.syncListener({ x, y: 0, z: 0 });
      tail.push(last.play(0.2, silence));
    }
    const whole = Float64Array.from(tail.flatMap((part) => [...part]));
    // The room's combs keep 0.35 + 0.7 × 0.55 = 0.735 of what they hold each 30 to 44 ms, about 28 dB in 0.4 s.
    const fall = 20 * Math.log10(loudness(whole, 0, 0.1) / loudness(whole, 0.4, 0.5));
    expect(fall).toBeGreaterThan(24);
    expect(fall).toBeLessThan(34);
    const expected = await undisturbed();
    for (const from of [0, 0.2, 0.4, 0.6]) {
      expect(loudness(whole, from, from + 0.1) / loudness(expected, from, from + 0.1)).toBeCloseTo(1, 2);
    }
    // Nothing is left to do for a closed reverb, however far the listener walks.
    expect(last.backend.profiles).toBe(sent);
    last.service.dispose();
  });

  /** The first sound ends, and another starts once the listener is in the open: what is heard from then on. */
  async function another(first: (time: number) => number, second: (time: number) => number) {
    const both = await session();
    both.play(0.12, first);
    both.backend.onVoiceEnded?.("first");
    const before = both.play(0.05, silence);
    both.service.syncListener({ x: OPEN.x, y: 0, z: 0 });
    await both.start("echo", "second");
    return { before, after: both.play(0.6, second) };
  }

  it("takes nothing in after the last sound, though the listener had only just changed places", () => {
    const graph = mockAudioGraph();
    const reverb = connectParametricReverb(graph.context, graph.input, graph.output);
    const play = player(graph);
    reverb.setProfile(ROOM);
    const open = loudness(play(0.2, tone), 0.05, 0.2);
    reverb.setProfile(OPEN);
    play(0.05, silence);
    reverb.setProfile({ wet: 0, decay: 0, damping: 0 });
    play(1.5, silence);
    expect(loudness(play(0.2, tone), 0.05, 0.2) / open).toBeLessThan(1e-3);
  });

  it("carries on without a click when a new sound starts in another place", async () => {
    const { before, after } = await another(tone, silence);
    // How sharply the wave bends: a step in it stands far above the tone.
    const bend = (heard: Float64Array) => heard.reduce((most, value, at) => at < 2 ? most : Math.max(most, Math.abs(value - 2 * heard[at - 1]! + heard[at - 2]!)), 0);
    expect(loudness(after, 0, 0.05)).toBeGreaterThan(0);
    expect(bend(Float64Array.from([...before, ...after])) / bend(before)).toBeLessThan(1.05);
  });

  it("gives a new sound the reverb of its own place from its first echo on", async () => {
    const { after } = await another(silence, tone);
    const graph = mockAudioGraph();
    connectParametricReverb(graph.context, graph.input, graph.output).setProfile(OPEN);
    const alone = player(graph);
    alone(0.2, silence);
    const expected = alone(0.6, tone);
    const loudest = expected.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
    expect(loudest).toBeGreaterThan(0.01);
    expect(after.reduce((most, value, at) => Math.max(most, Math.abs(value - expected[at]!)), 0) / loudest).toBeLessThan(0.01);
  });
});

describe("parametric reverb topology", () => {
  it("dies away at every decay and damping a profile can hold", () => {
    const { context, input, output, nodes } = mockAudioGraph();
    const reverb = connectParametricReverb(context, input, output);
    // Each comb: a delay through its low-pass into a gain that feeds the delay again.
    const combs = nodes.filter((node) => node.kind === "filter")
      .map((filter) => ({ filter, feedback: filter.connections.find((node) => node.connections.some((next) => next.connections.includes(filter)))! }));
    expect(combs).toHaveLength(AUDIO_REVERB_COMB_COUNT);
    for (const decay of [0, 0.5, 0.8, 1, 2]) for (const damping of [0, 0.5, 1]) {
      reverb.setProfile({ wet: 1, decay, damping });
      for (const { filter, feedback } of combs)
        expect(feedback.gain.value * lowpassPeak(filter.frequency.value, filter.Q.value)).toBeLessThan(0.95);
    }
  });

  it("locks one shared bus to four combs and two all-passes", () => {
    const topology = parametricReverbTopology();
    expect(topology.combDelays).toHaveLength(AUDIO_REVERB_COMB_COUNT);
    expect(topology.allpassDelays).toHaveLength(AUDIO_REVERB_ALLPASS_COUNT);
    expect(topology.combDelays.every((delay) => delay > 0 && delay < 0.1)).toBe(
      true,
    );
    expect(topology.allpassDelays.every((delay) => delay > 0 && delay < 0.02)).toBe(
      true,
    );
  });

  it("wires Schroeder comb feedback and all-pass feedforward", () => {
    const graph = mockAudioGraph();
    const input = graph.nodes.find((node) => node.kind === "input")!;
    const output = graph.nodes.find((node) => node.kind === "output")!;
    // The host's own bus route must survive the reverb graph's disposal.
    input.connect(output);
    const connected = connectParametricReverb(
      graph.context,
      graph.input,
      graph.output,
    );
    expect(graph.nodes.filter((node) => node.kind === "delay")).toHaveLength(
      AUDIO_REVERB_COMB_COUNT + AUDIO_REVERB_ALLPASS_COUNT,
    );
    const feedforward = graph.nodes.filter(
      (node) => node.kind === "gain" && node.gain.value < 0,
    );
    expect(feedforward).toHaveLength(AUDIO_REVERB_ALLPASS_COUNT);
    connected.setProfile({ wet: 0.4, decay: 0, damping: 0 });
    const wet = graph.nodes.find(
      (node) => node.kind === "gain" && node.gain.value === 0.4,
    );
    expect(wet).toBeDefined();
    connected.setProfile({ wet: 0.2, decay: 1, damping: 1 });
    expect(wet?.gain.value).toBe(0.2);
    const feedback = graph.nodes.filter(
      (node) => node.kind === "gain" && node.gain.value > 0.8,
    );
    expect(feedback.length).toBeGreaterThan(0);
    const filters = graph.nodes.filter((node) => node.kind === "filter");
    expect(filters.every((node) => node.frequency.value < 3000)).toBe(true);
    connected.dispose();
    expect(input.connections).toEqual([output]);
  });

  it("glides between two profiles, but opens and closes at once, so a short sound has its reverb", () => {
    const { context, input, output } = mockAudioGraph();
    const reverb = connectParametricReverb(context, input, output);
    const wet = (input as unknown as MockNode).connections[0]!;
    const steps = [0.5, 0.2, 0, 0.5].map((gain) => {
      context.currentTime += 1;
      reverb.setProfile({ wet: gain, decay: gain, damping: gain });
      return [wet.gain.value, wet.gain.glides];
    });
    expect(steps).toEqual([[0.5, false], [0.2, true], [0, false], [0.5, false]]);
  });

  it("gives a sound its whole reverb when the listener moves in the same step of the audio clock", () => {
    const { context, input, output } = mockAudioGraph();
    const reverb = connectParametricReverb(context, input, output);
    const wet = (input as unknown as MockNode).connections[0]!;
    for (const gain of [0.5, 0.48, 0.45]) reverb.setProfile({ wet: gain, decay: gain, damping: gain });
    expect([wet.gain.now, wet.gain.glides]).toEqual([0.45, false]);
    // From the next step on, moving glides.
    context.currentTime += 0.01;
    reverb.setProfile({ wet: 0.3, decay: 0.3, damping: 0.3 });
    expect([wet.gain.now, wet.gain.value, wet.gain.glides]).toEqual([0.45, 0.3, true]);
  });

  it("adds no dry path, as the host already routes the send bus to the main mix", () => {
    const graph = mockAudioGraph();
    connectParametricReverb(graph.context, graph.input, graph.output);
    const input = graph.nodes.find((node) => node.kind === "input");
    const output = graph.nodes.find((node) => node.kind === "output");
    const duplicateDry = input?.connections.find(
      (dest) =>
        dest.kind === "gain" &&
        dest.gain.value === 1 &&
        output !== undefined &&
        dest.connections.includes(output),
    );
    expect(duplicateDry).toBeUndefined();
  });
});
