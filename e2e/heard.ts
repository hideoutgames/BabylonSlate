import type { Page } from "@playwright/test";

/** A sine at half the full scale, `length` samples long (a second): 16 bit, mono, 48 kHz. */
export function sine(hz: number, length = 48_000): Uint8Array {
  const rate = 48_000, bytes = new Uint8Array(44 + length * 2), view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + length * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) view.setInt16(44 + i * 2, Math.round(16_383 * Math.sin((2 * Math.PI * hz * i) / rate)), true);
  return bytes;
}

/**
 * Listens in on what the pages that load from here on, frames included, send to the speakers: `__heard(hz)` is how loud a
 * frequency is on the left and the right, 1 as a `sine` file has it, each in the older and the newer half of the last 0.17
 * seconds, and `__audioTime()` the audio clock.
 */
export async function listenIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // Listens in on everything that is connected to the speakers.
    const taps: { context: BaseAudioContext; sides: AnalyserNode[] }[] = [], heard = new WeakSet<AudioNode>(), connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: unknown[]) {
      const result = connect.call(this, to, ...rest);
      if (to instanceof AudioDestinationNode && !heard.has(this)) {
        heard.add(this);
        const stereo = this.context.createGain(), split = this.context.createChannelSplitter(2), sides = [0, 1].map(() => this.context.createAnalyser());
        stereo.channelCount = 2; stereo.channelCountMode = "explicit";
        connect.call(this, stereo); connect.call(stereo, split);
        sides.forEach((side, at) => { side.fftSize = 8192; connect.call(split, side, at); });
        taps.push({ context: this.context, sides });
      }
      return result;
    } as typeof AudioNode.prototype.connect;
    (window as unknown as { __audioTime: unknown }).__audioTime = () => taps[0]!.context.currentTime;
    (window as unknown as { __heard: unknown }).__heard = (hz: number) => [0, 1].map((side) => [0, 4096].map((from) => taps.reduce((sum, { context, sides }) => {
      const data = new Float32Array(8192);
      sides[side]!.getFloatTimeDomainData(data);
      let re = 0, im = 0, total = 0;
      for (let i = 0; i < 4096; i++) {
        const share = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 4096), turn = (2 * Math.PI * hz * i) / context.sampleRate;
        re += data[from + i]! * share * Math.cos(turn); im += data[from + i]! * share * Math.sin(turn); total += share;
      }
      return sum + (2 * Math.hypot(re, im)) / total / 0.5;
    }, 0)));
  });
}
