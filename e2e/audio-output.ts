import type { Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index";

/** A second of a sine of each frequency, each at half the full scale: 16 bit, mono, 48 kHz. */
export function sine(...hz: number[]): Uint8Array {
  const rate = 48_000, bytes = new Uint8Array(44 + rate * 2), view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + rate * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, rate * 2, true);
  for (let i = 0; i < rate; i++) view.setInt16(44 + i * 2, Math.round(16_383 * hz.reduce((sum, each) => sum + Math.sin((2 * Math.PI * each * i) / rate), 0)), true);
  return bytes;
}

/** A Game Instance that runs, in its next tick, the code a test asks for. */
export const script: SerializedGraph = {
  nodes: [
    { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
    { id: "run", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: false, body:
      `globalThis.__audioTest ??= { state: {}, jobs: [] }; for (const job of globalThis.__audioTest.jobs.splice(0)) try { job.done({ value: new Function("ctx", "state", job.code)(ctx, globalThis.__audioTest.state) }); } catch (error) { job.done({ failed: String(error) }); }` } },
  ],
  edges: [{ id: "edge", source: "tick", sourceHandle: "execOut", target: "run", targetHandle: "execIn" }],
} as unknown as SerializedGraph;

/** Runs code in the game's next tick and answers with what it returns, as the game's Execute Script node does. */
export async function inGame(page: Page, code: string): Promise<unknown> {
  for (const worker of page.workers())
    if (await worker.evaluate(() => "__audioTest" in globalThis).catch(() => false)) {
      const { value, failed } = await worker.evaluate((code) => new Promise<{ value?: unknown; failed?: string }>((done) => { (globalThis as unknown as { __audioTest: { jobs: object[] } }).__audioTest.jobs.push({ code, done }); }), code);
      if (failed) throw new Error(`${failed} in ${code}`);
      return value;
    }
  return undefined;
}

/** Listens in on everything that is connected to the speakers, in every frame: `window.__heard(hz)` tells how loud `hz` is on each side. */
export const listen = (page: Page) => page.addInitScript(() => {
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
