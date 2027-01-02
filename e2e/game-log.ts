import type { Page } from "@playwright/test";
import type { GameHost } from "./four-hosts";

/** What the game's worker sent in one frame, as the page that shows it received it. */
export interface GameFrame {
  prints: string[];
  /** Each animated actor's state and its clips, by render slot, as they are after the frame. */
  poses: Record<number, { state: string; clips: Array<{ clip: string; time: number; weight: number }> }>;
}

/** One frame of game time, in seconds: what `useExactFrames` gives every frame. */
export const FRAME = 1 / 60;

/**
 * Every frame of the game is exactly 1/60 s long, whatever the machine does: the page tells the game's worker how long a
 * frame was, and this gives it the same number each time. A frame that stands for no time (the first, or one after a
 * pause) stays so. It also keeps what the worker answers, frame by frame, for `gameFrames`. Call it before the page opens.
 */
export async function useExactFrames(page: Page): Promise<void> {
  await page.addInitScript((seconds) => {
    type Pose = { state: string; clips: Array<{ clip: string; time: number; weight: number }> };
    type Command = { type: string; message?: string; slotId?: number; stateId?: string;
      layers?: Array<{ clipName: string; normalisedTime: number; weight: number }>; data?: Float32Array };
    const heard = new WeakSet<Worker>(), host = window as unknown as { __gameFrames?: unknown[] };
    const listen = (worker: Worker) => {
      heard.add(worker);
      const frames: unknown[] = host.__gameFrames = [], poses: Record<number, Pose> = {};
      let prints: string[] = [];
      const take = (command: Command) => {
        if (command.type === "print") prints.push(command.message!);
        else if (command.type === "animState") {
          poses[command.slotId!] = { state: command.stateId!, clips: (command.layers ?? []).map((layer) => ({ clip: layer.clipName, time: layer.normalisedTime, weight: layer.weight })) };
        } else if (command.type === "animClocks") {
          // `[slotId, state time, layer count, time, weight, ...]` for each actor whose clips stayed the same.
          const data = command.data!;
          for (let at = 0; at + 2 < data.length;) {
            const pose = poses[data[at]!]!, count = data[at + 2]!;
            for (let layer = 0; layer < count; layer++) Object.assign(pose.clips[layer]!, { time: data[at + 3 + layer * 2]!, weight: data[at + 4 + layer * 2]! });
            at += 3 + count * 2;
          }
        }
      };
      worker.addEventListener("message", ({ data }) => {
        if (data?.channel === "command") take(data.payload);
        else if (data?.channel === "commands") for (const command of data.payload) take(command);
        else if (data?.channel === "frameDone") { frames.push({ prints, poses: structuredClone(poses) }); prints = []; }
      });
    };
    const send = Worker.prototype.postMessage as (this: Worker, message: unknown, transfer?: unknown) => void;
    Worker.prototype.postMessage = function (this: Worker, message: { channel?: string; deltaSeconds?: number }, transfer?: unknown) {
      if (message?.channel && !heard.has(this)) listen(this);
      send.call(this, message?.channel === "frame" && message.deltaSeconds! > 0 ? { ...message, deltaSeconds: seconds } : message, transfer);
    } as never;
  }, FRAME);
}

/** The frames of the game that runs now, from its first. */
export function gameFrames(host: GameHost): Promise<GameFrame[]> {
  return host.evaluate(() => (window as unknown as { __gameFrames: GameFrame[] }).__gameFrames, null);
}
