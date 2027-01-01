import { describe, expect, it } from "vitest";
import { EVENT_DELEGATE_BRAND, formatValue } from "./format-value";

/** An instance with the fields every engine object has. */
class EngineObject {
  readonly variables = new Map([["hp", 3]]);
  constructor(readonly guid: string, readonly classId: string) {}
}

describe("formatValue", () => {
  it("formats primitives", () => {
    expect(formatValue(null)).toBe("null");
    expect(formatValue(undefined)).toBe("undefined");
    expect(formatValue(true)).toBe("true");
    expect(formatValue(42)).toBe("42");
    expect(formatValue("hi")).toBe("hi");
  });

  it("formats arrays and maps deterministically", () => {
    expect(formatValue([1, "a", false])).toBe("[1, a, false]");
    expect(formatValue(new Map([["b", 2], ["a", 1]]))).toBe("{b: 2, a: 1}");
  });

  it("names an engine object by its class and guid, and its plain copy only when asked, as the Play Inspector does", () => {
    expect(formatValue(new EngineObject("g1", "Player"))).toBe("Player(g1)");
    expect(formatValue([{ guid: "g1", classId: "Player" }], { plainReferences: true })).toBe("[Player(g1)]");
    expect(formatValue({ guid: "g1", classId: "Player", count: 2 }, { plainReferences: true })).toBe("{classId: Player, count: 2, guid: g1}");
  });

  it("formats structs with sorted keys", () => {
    expect(formatValue({ z: 1, a: 2 })).toBe("{a: 2, z: 1}");
  });

  it("formats an event delegate by its member and target, not its fields", () => {
    const delegate = {
      [EVENT_DELEGATE_BRAND]: true,
      object: { guid: "g3", classId: "Health_Bar", variables: { hp: 3 } },
      name: "Enemy_Damaged",
      kind: "event",
      params: ["Damage"],
    };
    expect(formatValue(delegate)).toBe("Delegate(Enemy_Damaged on Health_Bar(g3))");
  });

  it.each<[string, number, string]>([
    ["a whole number", 42, "42"],
    ["a large whole number in full", 1234567890, "1234567890"],
    ["a negative whole number", -7, "-7"],
    ["negative zero", -0, "0"],
    ["float residue from 0.1 + 0.2", 0.1 + 0.2, "0.3"],
    ["float residue just under a whole number", 89.99999999999999, "90"],
    ["a short decimal", 1.5, "1.5"],
    ["six significant digits", 3.14159265, "3.14159"],
    ["a negative decimal", -0.1 - 0.2, "-0.3"],
    ["a small decimal", 0.000123456789, "0.000123457"],
    ["a large decimal to the nearest whole number", 1234567.891, "1234568"],
    ["a decimal with six whole digits", 123456.7, "123457"],
    ["a tiny value as written in JavaScript after rounding", 1.23456789e-7, "1.23457e-7"],
    ["float noise below 1e-9", 5.551115123125783e-17, "0"],
    ["negative float noise", -1e-10, "0"],
    ["a huge whole number as JavaScript writes it", 1e21, "1e+21"],
    ["NaN", Number.NaN, "NaN"],
    ["Infinity", Number.POSITIVE_INFINITY, "Infinity"],
    ["-Infinity", Number.NEGATIVE_INFINITY, "-Infinity"],
  ])("rounds %s for display", (_case, value, text) => {
    expect(formatValue(value)).toBe(text);
  });

  it("rounds every number inside vectors, rotators, colors, structures, arrays and maps", () => {
    expect(formatValue({ x: 0.1 + 0.2, y: 89.99999999999999, z: -0 })).toBe("{x: 0.3, y: 90, z: 0}");
    expect(formatValue({ pitch: 1e-12, yaw: 45.00000000000001, roll: 2 })).toBe("{pitch: 0, roll: 2, yaw: 45}");
    expect(formatValue({ x: 0.30000000000000004, y: 0.7, z: 1, w: 1 })).toBe("{w: 1, x: 0.3, y: 0.7, z: 1}");
    expect(formatValue({ score: 0.1 + 0.2, nested: { speed: 2.0000000000000004 } })).toBe("{nested: {speed: 2}, score: 0.3}");
    expect(formatValue([0.1 + 0.2, 1234567890])).toBe("[0.3, 1234567890]");
    expect(formatValue(new Map([[0.1 + 0.2, 89.99999999999999]]))).toBe("{0.3: 90}");
  });

  it("writes numbers exactly when asked, as a failed Assert Equal does", () => {
    expect(formatValue(0.1 + 0.2, { exactNumbers: true })).toBe("0.30000000000000004");
    expect(formatValue({ x: 89.99999999999999 }, { exactNumbers: true })).toBe("{x: 89.99999999999999}");
    expect(formatValue(-0, { exactNumbers: true })).toBe("0");
  });

  it.each([
    ["guid", { guid: "sword", count: 3 }, "{count: 3, guid: sword}"],
    ["guid and className", { guid: "sword", className: "Weapon", count: 3 }, "{className: Weapon, count: 3, guid: sword}"],
    ["only guid", { guid: "sword" }, "{guid: sword}"],
    ["only guid and classId", { guid: "sword", classId: "Weapon" }, "{classId: Weapon, guid: sword}"],
    ["only guid and className", { guid: "sword", className: "Weapon" }, "{className: Weapon, guid: sword}"],
    ["tag and value", { tag: "fire", value: 3 }, "{tag: fire, value: 3}"],
  ])("writes every field of a Structure with the fields %s", (_fields, value, text) => {
    expect(formatValue(value)).toBe(text);
    expect(formatValue([value])).toBe(`[${text}]`);
  });

  it("golden: nested containers", () => {
    expect(
      formatValue({
        items: [new EngineObject("a", "Actor"), 1],
        meta: { b: true, a: "x" },
      }),
    ).toBe("{items: [Actor(a), 1], meta: {a: x, b: true}}");
  });
});
