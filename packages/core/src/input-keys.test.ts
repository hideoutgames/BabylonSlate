import { describe, expect, it } from "vitest";
import { inputControlFromKey, INPUT_KEYS, inputKeyFromControl } from "./input-keys";

describe("native Key controls", () => {
  it.each([
    ["KeyW", "key", "KeyW"],
    ["F24", "key", "F24"],
    ["IntlYen", "key", "IntlYen"],
    ["MouseBack", "mouseButton", "3"],
    ["Gamepad4Button16", "gamepadButton", "3:16"],
    ["Gamepad2Axis3", "gamepadAxis", "1:3"],
    ["Gamepad1Axis4", "gamepadAxis", "0:4"],
  ] as const)(
    "maps %s without confusing device or gamepad identity",
    (key, device, code) => {
      expect(inputControlFromKey(key)).toEqual({ device, code });
      expect(inputKeyFromControl(device, code)).toBe(key);
    },
  );

  it("names every gamepad control by itself, a trigger's axis apart from its button", () => {
    const labels = INPUT_KEYS.filter((entry) => entry.device.startsWith("gamepad")).map((entry) => entry.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("leaves unbound and unknown enum values inactive", () => {
    expect(inputControlFromKey("None")).toBeNull();
    expect(inputControlFromKey("Gamepad1Button999")).toBeNull();
    expect(inputControlFromKey({ key: "Space" })).toBeNull();
    expect(inputKeyFromControl("key", "")).toBeNull();
  });
});
