import { describe, expect, it } from "vitest";
import {
  AUDIO_REVERB_ALLPASS_COUNT,
  AUDIO_REVERB_COMB_COUNT,
} from "@haptic/assets";
import {
  connectParametricReverb,
  parametricReverbTopology,
} from "./parametric-reverb";

/** A parameter holding what it was last told to reach, and whether it glides there. */
type MockParam = { value: number; glides: boolean; setValueAtTime: (value: number, at: number) => void; setTargetAtTime: (value: number, at: number, glide: number) => void };
const mockParam = (): MockParam => ({
  value: 0, glides: false,
  setValueAtTime(value) { this.value = value; this.glides = false; },
  setTargetAtTime(value, _at, glide) { this.value = value; this.glides = glide > 0; },
});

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
  context: BaseAudioContext;
  input: AudioNode;
  output: AudioNode;
  nodes: MockNode[];
} {
  const nodes: MockNode[] = [];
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
      gain: mockParam(),
      delayTime: { value: 0 },
      type: "",
      frequency: mockParam(),
      // Web Audio's default.
      Q: { value: 1 },
    };
    nodes.push(node);
    return node;
  };
  return {
    context: {
      currentTime: 12,
      createGain: () => create("gain"),
      createDelay: () => create("delay"),
      createBiquadFilter: () => create("filter"),
    } as unknown as BaseAudioContext,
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
    const { context, input, output, nodes } = mockAudioGraph();
    const reverb = connectParametricReverb(context, input, output);
    const wet = (input as unknown as MockNode).connections[0]!;
    const steps = [0.5, 0.2, 0, 0.5].map((gain) => {
      reverb.setProfile({ wet: gain, decay: gain, damping: gain });
      const params = [wet.gain, ...nodes.filter((node) => node.kind === "filter").map((node) => node.frequency)];
      return [wet.gain.value, ...new Set(params.map((param) => param.glides))];
    });
    expect(steps).toEqual([[0.5, false], [0.2, true], [0, false], [0.5, false]]);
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
