import { describe, expect, it } from "vitest";
import { colliderAffectsNavigation, navBodyMotion, parseColliderAffectsNavigation } from "./navigation-colliders";

type Actor = { id: string; parentId?: string | null; components: Array<{ classId: string; properties?: Record<string, unknown> }> };
const collider = (properties: Record<string, unknown> = {}) => ({ classId: "ColliderComponent", properties: { shape: { kind: "box2d" }, ...properties } });
const rigid = (motionType: string) => ({ classId: "RigidBodyComponent", properties: { motionType } });
const actor = (id: string, components: Actor["components"], parentId: string | null = null): Actor => ({ id, parentId, components });

describe("colliderAffectsNavigation", () => {
  it.each([
    ["a static Rigid Body", [rigid("static")], true],
    ["no body (an authored fixed shape)", [], true],
    ["a Tilemap's implicit static body", [{ classId: "TilemapComponent" }], true],
    ["a dynamic Rigid Body", [rigid("dynamic")], false],
    ["a kinematic Rigid Body", [rigid("kinematic")], false],
    ["Movement", [{ classId: "MovementComponent" }], false],
    ["Movement beside a static Rigid Body", [rigid("static"), { classId: "MovementComponent" }], false],
  ] as const)("Auto walls a Collider on an actor with %s: %s", (_, components, expected) => {
    const shape = collider();
    expect(colliderAffectsNavigation(actor("a", [...components, shape]), shape)).toBe(expected);
  });

  it("skips a trigger and a Light Only Collider whatever the setting", () => {
    for (const affectsNavigation of ["auto", "always", "never"]) {
      for (const extra of [{ isTrigger: true }, { blocks: "light" }]) {
        const shape = collider({ ...extra, affectsNavigation });
        expect(colliderAffectsNavigation(actor("a", [rigid("static"), shape]), shape)).toBe(false);
      }
    }
  });

  it("Always walls a moving Collider; Never walls nothing", () => {
    const always = collider({ affectsNavigation: "always" });
    expect(colliderAffectsNavigation(actor("a", [rigid("dynamic"), always]), always)).toBe(true);
    const never = collider({ affectsNavigation: "never" });
    expect(colliderAffectsNavigation(actor("a", [rigid("static"), never]), never)).toBe(false);
  });

  it("skips a static Collider that a moving ancestor carries, through static parents", () => {
    const shape = collider();
    const child = actor("child", [rigid("static"), shape], "middle");
    const byId = new Map<string, Actor>([
      ["root", actor("root", [rigid("dynamic")])],
      ["middle", actor("middle", [rigid("static")], "root")],
    ]);
    expect(colliderAffectsNavigation(child, shape, byId)).toBe(false);
    byId.set("root", actor("root", [rigid("static")]));
    expect(colliderAffectsNavigation(child, shape, byId)).toBe(true);
    // A parent cycle ends the walk.
    byId.set("root", actor("root", [], "middle"));
    expect(colliderAffectsNavigation(child, shape, byId)).toBe(true);
  });

  it("reads an unknown setting as Auto and classifies bodies", () => {
    expect(parseColliderAffectsNavigation("sometimes")).toBe("auto");
    expect(navBodyMotion(actor("a", [{ classId: "BlockingVolumeComponent" }]))).toBe("static");
    expect(navBodyMotion(actor("a", []))).toBe("none");
  });
});
