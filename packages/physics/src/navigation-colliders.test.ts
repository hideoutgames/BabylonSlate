import { describe, expect, it } from "vitest";
import { colliderAffectsNavigation, meshAffectsNavigation, navBodyMotion, parseColliderAffectsNavigation } from "./navigation-colliders";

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
    ["a Nav Agent", [{ classId: "NavAgentComponent" }], false],
    ["a Nav Agent beside a static Rigid Body", [rigid("static"), { classId: "NavAgentComponent" }], false],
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

  it("takes a Sprite Collision Collider whatever Blocks an earlier shape left on it", () => {
    const shape = collider({ shape: { kind: "sprite" }, blocks: "light" });
    expect(colliderAffectsNavigation(actor("a", [rigid("static"), shape]), shape)).toBe(true);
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
    // A Nav Agent ancestor carries it too.
    byId.set("root", actor("root", [{ classId: "NavAgentComponent" }]));
    expect(colliderAffectsNavigation(child, shape, byId)).toBe(false);
    byId.set("root", actor("root", [rigid("static")]));
    expect(colliderAffectsNavigation(child, shape, byId)).toBe(true);
    // A parent cycle ends the walk.
    byId.set("root", actor("root", [], "middle"));
    expect(colliderAffectsNavigation(child, shape, byId)).toBe(true);
  });

  it.each([
    ["Auto on a static body", { affectsNavigation: "auto" }, [rigid("static")], false],
    ["Auto with no body", {}, [], false],
    ["Never", { affectsNavigation: "never" }, [rigid("static")], false],
    ["Always on a static body", { affectsNavigation: "always" }, [rigid("static")], true],
    ["Always on a dynamic body", { affectsNavigation: "always" }, [rigid("dynamic")], true],
    ["Always on a Movement actor", { affectsNavigation: "always" }, [{ classId: "MovementComponent" }], true],
    ["an Always trigger", { affectsNavigation: "always", isTrigger: true }, [], false],
  ] as const)("in 3D carves with %s: %s", (_, properties, components, expected) => {
    const shape = { classId: "ColliderComponent", properties: { shape: { kind: "box" }, ...properties } };
    expect(colliderAffectsNavigation(actor("a", [...components, shape]), shape, undefined, "3d")).toBe(expected);
  });

  it.each([
    ["Auto with no body", {}, [], true],
    ["Auto on a static body", {}, [rigid("static")], true],
    ["Auto on a dynamic body", {}, [rigid("dynamic")], false],
    ["Auto on a kinematic body", {}, [rigid("kinematic")], false],
    ["Auto on a Movement actor", {}, [{ classId: "MovementComponent" }], false],
    ["Auto on a Nav Agent", {}, [{ classId: "NavAgentComponent" }], false],
    ["Always on a Nav Agent", { affectsNavigation: "always" }, [{ classId: "NavAgentComponent" }], true],
    ["Never with no body", { affectsNavigation: "never" }, [], false],
  ] as const)("a 3D Mesh carves with %s: %s", (_, properties, components, expected) => {
    const mesh = { classId: "MeshComponent", properties: { meshKind: "box", ...properties } };
    expect(meshAffectsNavigation(actor("a", [...components, mesh]), mesh)).toBe(expected);
  });

  it("leaves out a Mesh a moving ancestor or a Nav Agent ancestor carries", () => {
    const mesh = { classId: "MeshComponent", properties: {} };
    const child = actor("child", [mesh], "root");
    expect(meshAffectsNavigation(child, mesh, new Map([["root", actor("root", [rigid("dynamic")])]]))).toBe(false);
    expect(meshAffectsNavigation(child, mesh, new Map([["root", actor("root", [{ classId: "NavAgentComponent" }])]]))).toBe(false);
    expect(meshAffectsNavigation(child, mesh, new Map([["root", actor("root", [rigid("static")])]]))).toBe(true);
  });

  it("reads an unknown setting as Auto and classifies bodies", () => {
    expect(parseColliderAffectsNavigation("sometimes")).toBe("auto");
    expect(navBodyMotion(actor("a", [{ classId: "BlockingVolumeComponent" }]))).toBe("static");
    expect(navBodyMotion(actor("a", []))).toBe("none");
  });
});
