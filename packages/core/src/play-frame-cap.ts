import { isMobileGpuDevice, type UserAgentFacts } from "./game-environment";

/** Play Frame Cap value that leaves the cap to the device the game runs on (`resolvePlayFrameCap`). */
export const PLAY_FRAME_CAP_AUTOMATIC = "automatic";
/** Play Frame Cap value that follows the display: logic and rendering run once per display refresh. */
export const PLAY_FRAME_CAP_DISPLAY = 0;
/** What Automatic runs at on a phone or tablet, in frames per second: at the display's 60 they overheat within minutes. */
export const HANDHELD_PLAY_FRAME_CAP = 30;

/** The project's Play Frame Cap: `PLAY_FRAME_CAP_AUTOMATIC`, `PLAY_FRAME_CAP_DISPLAY` (0) or a cap above 0 in fps. */
export type PlayFrameCap = typeof PLAY_FRAME_CAP_AUTOMATIC | number;
export const DEFAULT_PLAY_FRAME_CAP: PlayFrameCap = PLAY_FRAME_CAP_AUTOMATIC;

/** A session's starting frame cap, as the engine and the `load` message take it. */
export interface SessionFrameCap {
  /** Frames per second; 0 follows the display's refresh rate. */
  frameCap: number;
  /** The project left the cap to the device. */
  frameCapAutomatic: boolean;
}

/** A frame cap of a running session in fps; anything but a positive finite number follows the display (0). */
export function normalizeFrameCap(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : PLAY_FRAME_CAP_DISPLAY;
}

/** The Play Frame Cap setting from untrusted input: anything but 0 or a positive finite number is Automatic. */
export function normalizePlayFrameCap(value: unknown): PlayFrameCap {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : DEFAULT_PLAY_FRAME_CAP;
}

/**
 * The frame cap `setting` starts a session with on this device: Automatic is `HANDHELD_PLAY_FRAME_CAP` on a phone or
 * tablet (`isMobileGpuDevice`) and the display's refresh rate elsewhere; an explicit value is itself everywhere. Ask it
 * on the page: a worker's navigator has no touch points, which tell an iPad from a Mac.
 */
export function resolvePlayFrameCap(setting: unknown, nav: Partial<UserAgentFacts> | undefined = globalThis.navigator): SessionFrameCap {
  const cap = normalizePlayFrameCap(setting);
  if (cap !== PLAY_FRAME_CAP_AUTOMATIC) return { frameCap: cap, frameCapAutomatic: false };
  return { frameCap: isMobileGpuDevice(nav) ? HANDHELD_PLAY_FRAME_CAP : PLAY_FRAME_CAP_DISPLAY, frameCapAutomatic: true };
}
