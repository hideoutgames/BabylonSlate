import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import type { ResolvedInputTick } from "@haptic/input";
import { createWorldInputProvider } from "./runtime-host-input";

function provider() {
  const commands: CommandMessage[] = [];
  const input = createWorldInputProvider({
    resolved: () => ({}) as ResolvedInputTick,
    connections: { current: [] },
    frameId: () => 7,
    emit: (command) => commands.push(command),
    requestDeviceMotion: () => {},
    calibrateTilt: () => {},
    isKeyDown: () => false,
  });
  return { input, commands };
}

describe("createWorldInputProvider", () => {
  it("sends gamepad rumble to the host with a bounded intensity and duration", () => {
    const { input, commands } = provider();
    input.setGamepadRumble?.(1, 0.75, 250);
    input.setGamepadRumble?.(0, 4, -10);
    input.setGamepadRumble?.(0, Number.NaN, Number.POSITIVE_INFINITY);
    // A browser plays none of an effect past 5 s.
    input.setGamepadRumble?.(0, 1, 60_000);
    expect(commands).toEqual([
      { type: "setGamepadRumble", gamepadIndex: 1, intensity: 0.75, durationMs: 250, frameId: 7 },
      { type: "setGamepadRumble", gamepadIndex: 0, intensity: 1, durationMs: 0, frameId: 7 },
      { type: "setGamepadRumble", gamepadIndex: 0, intensity: 0, durationMs: 0, frameId: 7 },
      { type: "setGamepadRumble", gamepadIndex: 0, intensity: 1, durationMs: 5_000, frameId: 7 },
    ]);
  });

  it("sends device vibration to the host with a duration from 0 to 10 seconds", () => {
    const { input, commands } = provider();
    input.vibrateDevice?.(80);
    input.vibrateDevice?.(60_000);
    input.vibrateDevice?.(-5);
    input.vibrateDevice?.(Number.NaN);
    expect(commands.map((command) => command.type === "vibrateDevice" && command.durationMs)).toEqual([80, 10_000, 0, 0]);
  });

  it("sends no rumble for an index no pad can have", () => {
    const { input, commands } = provider();
    input.setGamepadRumble?.(-1, 1, 100);
    input.setGamepadRumble?.(0.5, 1, 100);
    expect(commands).toEqual([]);
  });
});
