import {
  AUDIO_REVERB_ALLPASS_COUNT,
  AUDIO_REVERB_COMB_COUNT,
} from "@haptic/assets";

/** Fixed Schroeder delay taps (seconds). Lengths are the P16 comb / all-pass counts. */
const PARAMETRIC_REVERB_COMB_DELAYS = [0.0297, 0.0371, 0.0411, 0.0437];
const PARAMETRIC_REVERB_ALLPASS_DELAYS = [0.005, 0.0017];

/** Time constant (seconds) of a change between two profiles, which a listener makes in one step at a room's door. */
const PROFILE_GLIDE_SECONDS = 0.08;

export type ParametricReverbGraph = {
  setProfile: (profile: {
    wet: number;
    decay: number;
    damping: number;
  }) => void;
  dispose: () => void;
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Comb feedback from baked decay (0..1). */
function reverbCombFeedbackFromDecay(decay: number): number {
  return 0.35 + clamp01(decay) * 0.55;
}

/**
 * The combs' low-pass Q in dB: 1 / sqrt(2), the flattest response, which never lifts a frequency. Web Audio's default
 * (1 dB) lifts the ones below the cutoff by a quarter, so a long decay fed back more than it took in and grew without end.
 */
const REVERB_LOWPASS_Q_DB = -3.02;

/** Low-pass Hz from baked damping (0..1, higher = duller). */
function reverbLowpassFromDamping(damping: number): number {
  return 200 + (1 - clamp01(damping)) * 9800;
}

export function parametricReverbTopology(): {
  combDelays: number[];
  allpassDelays: number[];
} {
  return {
    combDelays: PARAMETRIC_REVERB_COMB_DELAYS.slice(0, AUDIO_REVERB_COMB_COUNT),
    allpassDelays: PARAMETRIC_REVERB_ALLPASS_DELAYS.slice(
      0,
      AUDIO_REVERB_ALLPASS_COUNT,
    ),
  };
}

function schroederAllpass(
  context: BaseAudioContext,
  input: AudioNode,
  delayTime: number,
  nodes: AudioNode[],
): AudioNode {
  const delay = context.createDelay(1);
  delay.delayTime.value = delayTime;
  const feedback = context.createGain();
  feedback.gain.value = 0.5;
  const feedforward = context.createGain();
  feedforward.gain.value = -0.5;
  const output = context.createGain();
  output.gain.value = 1;
  input.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(output);
  input.connect(feedforward);
  feedforward.connect(output);
  nodes.push(delay, feedback, feedforward, output);
  return output;
}

/**
 * One shared delay/comb/all-pass wet branch, added as a send only: the host already routes the send bus to the main
 * mix (Babylon AudioV2). `input` is the reverb-send bus output; `output` is the main mix.
 */
export function connectParametricReverb(
  context: BaseAudioContext,
  input: AudioNode,
  output: AudioNode,
): ParametricReverbGraph {
  const { combDelays, allpassDelays } = parametricReverbTopology();
  const nodes: AudioNode[] = [];
  const wet = context.createGain();
  wet.gain.value = 0;
  input.connect(wet);
  nodes.push(wet);

  const combOut = context.createGain();
  combOut.gain.value = 1 / Math.max(1, combDelays.length);
  nodes.push(combOut);
  const combFeedbacks: GainNode[] = [];
  const combFilters: BiquadFilterNode[] = [];
  for (const delayTime of combDelays) {
    const delay = context.createDelay(1);
    delay.delayTime.value = delayTime;
    const feedback = context.createGain();
    feedback.gain.value = 0.7;
    const damping = context.createBiquadFilter();
    damping.type = "lowpass";
    damping.frequency.value = 3000;
    damping.Q.value = REVERB_LOWPASS_Q_DB;
    wet.connect(delay);
    delay.connect(damping);
    damping.connect(feedback);
    feedback.connect(delay);
    damping.connect(combOut);
    combFeedbacks.push(feedback);
    combFilters.push(damping);
    nodes.push(delay, feedback, damping);
  }

  let stage: AudioNode = combOut;
  for (const delayTime of allpassDelays) {
    stage = schroederAllpass(context, stage, delayTime, nodes);
  }
  stage.connect(output);

  let audible = false;
  return {
    setProfile: (profile) => {
      const wetGain = clamp01(profile.wet);
      // At once from and to silence: `wet` feeds the combs, so a short sound would be over before a glide had opened it.
      const glides = audible && wetGain > 0;
      audible = wetGain > 0;
      const glide = (param: AudioParam, value: number) => {
        if (glides) param.setTargetAtTime(value, context.currentTime, PROFILE_GLIDE_SECONDS);
        else param.setValueAtTime(value, context.currentTime);
      };
      glide(wet.gain, wetGain);
      const feedbackGain = reverbCombFeedbackFromDecay(profile.decay);
      const frequency = reverbLowpassFromDamping(profile.damping);
      for (const node of combFeedbacks) glide(node.gain, feedbackGain);
      for (const node of combFilters) glide(node.frequency, frequency);
    },
    dispose: () => {
      // Remove only this graph's edge from the send bus (`node.disconnect()` cannot); its other routes stay.
      try { input.disconnect(wet); } catch { /* Already disconnected. */ }
      for (const node of nodes) node.disconnect();
    },
  };
}
