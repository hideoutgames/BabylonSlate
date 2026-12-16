import { describe, expect, it } from "vitest";
import {
  applyRootScaleToComponents,
  normalizeRootScale,
  resolveRootScale,
  rootScaledTransform,
  rootUnscaledTransform,
} from "./prefab-root-scale";
import { normalizePrefab, prefabTemplateComponents, type SerializedComponent, type SerializedTransform } from "./scene";

const HALF = Math.SQRT1_2;
/** A quarter turn about Z: the row's X axis points along world Y. */
const QUARTER_TURN_Z: [number, number, number, number] = [0, 0, HALF, HALF];
/** An eighth turn about Z: oblique to every world axis in the XY plane. */
const EIGHTH_TURN_Z: [number, number, number, number] = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];

function row(id: string, transform: SerializedTransform, extra: Partial<SerializedComponent> = {}): SerializedComponent {
  return { id, classId: "MeshComponent", properties: {}, parentId: null, transform, ...extra };
}

function expectTransform(actual: SerializedTransform, expected: SerializedTransform): void {
  actual.position.forEach((value, index) => expect(value).toBeCloseTo(expected.position[index]!, 9));
  actual.scale.forEach((value, index) => expect(value).toBeCloseTo(expected.scale[index]!, 9));
  // q and -q are the same rotation.
  const sign = Math.sign(actual.rotation.reduce((sum, value, index) => sum + value * expected.rotation[index]!, 0)) || 1;
  actual.rotation.forEach((value, index) => expect(value * sign).toBeCloseTo(expected.rotation[index]!, 9));
}

describe("Root Scale values", () => {
  it("keeps three finite non-zero axes, 1, 1, 1 included, and refuses anything else", () => {
    expect(normalizeRootScale([2, -1, 0.5])).toEqual([2, -1, 0.5]);
    expect(normalizeRootScale([1, 1, 1])).toEqual([1, 1, 1]);
    expect(normalizeRootScale([0, 1, 1])).toBeUndefined();
    expect(normalizeRootScale([Number.NaN, 1, 1])).toBeUndefined();
    expect(normalizeRootScale([Infinity, 1, 1])).toBeUndefined();
    expect(normalizeRootScale(["2", 1, 1])).toBeUndefined();
    expect(normalizeRootScale([2, 2])).toBeUndefined();
    expect(normalizeRootScale(2)).toBeUndefined();
  });

  it("resolves the nearest Class that sets one, without multiplying the chain", () => {
    expect(resolveRootScale([undefined, { rootScale: [2, 2, 2] }, { rootScale: [3, 3, 3] }])).toEqual([2, 2, 2]);
    // A child storing 1, 1, 1 overrides its parent's.
    expect(resolveRootScale([{ rootScale: [1, 1, 1] }, { rootScale: [3, 3, 3] }])).toEqual([1, 1, 1]);
    // An invalid value is unset, so the parent's applies.
    expect(resolveRootScale([{ rootScale: [0, 1, 1] as [number, number, number] }, { rootScale: [3, 1, 1] }])).toEqual([3, 1, 1]);
    expect(resolveRootScale([undefined, {}])).toEqual([1, 1, 1]);
  });
});

describe("rootScaledTransform", () => {
  it("scales a uniformly scaled row's position and size and keeps any rotation", () => {
    expectTransform(
      rootScaledTransform({ position: [1, 2, 3], rotation: EIGHTH_TURN_Z, scale: [1, 2, 1] }, [2, 2, 2]),
      { position: [2, 4, 6], rotation: EIGHTH_TURN_Z, scale: [2, 4, 2] },
    );
  });

  it("scales an unrotated row per axis", () => {
    expectTransform(
      rootScaledTransform({ position: [1, 1, -1], rotation: [0, 0, 0, 1], scale: [1, 2, 1] }, [2, 3, 4]),
      { position: [2, 3, -4], rotation: [0, 0, 0, 1], scale: [2, 6, 4] },
    );
  });

  it("moves non-uniform scale onto the axes of a quarter-turned row exactly", () => {
    // The row's X axis lies along world Y (scaled 3), its Y axis along world X (scaled 2).
    expectTransform(
      rootScaledTransform({ position: [1, 0, 0], rotation: QUARTER_TURN_Z, scale: [1, 1, 1] }, [2, 3, 1]),
      { position: [2, 0, 0], rotation: QUARTER_TURN_Z, scale: [3, 2, 1] },
    );
  });

  it("keeps an obliquely turned row's exact position and each axis's world length under non-uniform scale", () => {
    const scaled = rootScaledTransform({ position: [1, 1, 0], rotation: EIGHTH_TURN_Z, scale: [1, 1, 1] }, [2, 1, 1]);
    expect(scaled.position).toEqual([2, 1, 0]);
    // Each in-plane axis (cos 45°, ±sin 45°) stretched by 2 along X: sqrt(2 + 0.5).
    expect(scaled.scale[0]).toBeCloseTo(Math.sqrt(2.5), 9);
    expect(scaled.scale[1]).toBeCloseTo(Math.sqrt(2.5), 9);
    expect(scaled.scale[2]).toBeCloseTo(1, 9);
  });

  it("mirrors with a negative axis", () => {
    expectTransform(
      rootScaledTransform({ position: [1, 1, 1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, [-1, 1, 1]),
      { position: [-1, 1, 1], rotation: [0, 0, 0, 1], scale: [-1, 1, 1] },
    );
  });

  it("is undone by rootUnscaledTransform wherever it is exact", () => {
    const cases: Array<[SerializedTransform, [number, number, number]]> = [
      [{ position: [1, 2, 3], rotation: EIGHTH_TURN_Z, scale: [1, 2, 1] }, [2, 2, 2]],
      [{ position: [1, -2, 3], rotation: [0, 0, 0, 1], scale: [0.5, 2, 1] }, [2, 3, 4]],
      [{ position: [1, 0, 2], rotation: QUARTER_TURN_Z, scale: [1, 2, 3] }, [2, 3, 0.5]],
    ];
    for (const [authored, scale] of cases) expectTransform(rootUnscaledTransform(rootScaledTransform(authored, scale), scale), authored);
  });
});

describe("applyRootScaleToComponents", () => {
  const top = row("top", { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  const child = row("child", { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, { parentId: "top" });
  const movement: SerializedComponent = { id: "move", classId: "MovementComponent", properties: {}, parentId: null };

  it("returns the rows themselves for no Root Scale or 1, 1, 1", () => {
    const rows = [top, child];
    expect(applyRootScaleToComponents(rows, undefined)).toBe(rows);
    expect(applyRootScaleToComponents(rows, [1, 1, 1])).toBe(rows);
  });

  it("scales top-level rows only: children follow their parents, transformless components are left alone", () => {
    const [scaledTop, scaledChild, scaledMovement] = applyRootScaleToComponents([top, child, movement], [2, 2, 2]);
    expect(scaledTop!.transform).toEqual({ position: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] });
    expect(scaledChild).toBe(child);
    expect(scaledMovement).toBe(movement);
    // The input is never written.
    expect(top.transform!.scale).toEqual([1, 1, 1]);
  });

  it("scales a top-level row stored without a transform from the identity", () => {
    const bare: SerializedComponent = { id: "bare", classId: "MeshComponent", properties: {}, parentId: null };
    expect(applyRootScaleToComponents([bare], [1, 2, 3])[0]!.transform)
      .toEqual({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 2, 3] });
  });
});

describe("Prefab Root Scale", () => {
  it("normalizes with the Prefab and is baked into its template", () => {
    const payload = { components: [top()], rootScale: [2, 1, 1] };
    expect(normalizePrefab(payload).rootScale).toEqual([2, 1, 1]);
    expect(normalizePrefab(JSON.parse(JSON.stringify(normalizePrefab(payload)))).rootScale).toEqual([2, 1, 1]);
    expect(prefabTemplateComponents(payload)[0]!.transform).toEqual({ position: [2, 1, 1], rotation: [0, 0, 0, 1], scale: [2, 1, 1] });
  });

  it("drops 1, 1, 1 and invalid values: a Prefab inherits nothing", () => {
    expect("rootScale" in normalizePrefab({ components: [], rootScale: [1, 1, 1] })).toBe(false);
    expect("rootScale" in normalizePrefab({ components: [], rootScale: [0, 1, 1] })).toBe(false);
    expect(prefabTemplateComponents({ components: [top()] })[0]!.transform!.position).toEqual([1, 1, 1]);
  });

  function top(): SerializedComponent {
    return row("box", { position: [1, 1, 1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  }
});
