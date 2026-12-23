import { describe, expect, it } from "vitest";
import { classKindBase, reparentRefusal, tryReparentUserClass } from "./reparent-class";
import { reparentParentOptions } from "./reparent-class-options";
import { classParentLookup } from "./class-asset-lookup";

function classAsset(
  path: string,
  parentClass: string,
): {
  path: string;
  header: { type: string; name: string; parentClass: string };
} {
  return {
    path,
    header: { type: "Class", name: path, parentClass },
  };
}

describe("tryReparentUserClass", () => {
  const hero = classAsset("assets/Hero.class.hasset", "Actor");
  const pawn = classAsset("assets/Pawn.class.hasset", "Actor");
  const child = classAsset("assets/Child.class.hasset", "Hero");

  it("updates parentClass and leaves callers to keep graph payload", () => {
    const result = tryReparentUserClass({
      classId: "Child",
      newParentId: "Pawn",
      assets: [hero, pawn, child],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.newParentId).toBe("Pawn");
      expect(result.value.previousParentId).toBe("Hero");
    }
  });

  it("rejects a cycle and does not invent a write", () => {
    const result = tryReparentUserClass({
      classId: "Hero",
      newParentId: "Child",
      assets: [hero, child],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects leaving Actor ancestry", () => {
    const result = tryReparentUserClass({
      classId: "Hero",
      newParentId: "Object",
      assets: [hero],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects an unknown class", () => {
    const result = tryReparentUserClass({
      classId: "Missing",
      newParentId: "Actor",
      assets: [hero],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects reparenting a class onto itself", () => {
    const result = tryReparentUserClass({
      classId: "Hero",
      newParentId: "Hero",
      assets: [hero],
    });
    expect(result.ok).toBe(false);
  });

  describe("keeps a Class's kind", () => {
    const assets = [
      hero,
      classAsset("assets/MyGame.class.hasset", "GameInstance"),
      classAsset("assets/BaseGame.class.hasset", "GameInstance"),
      classAsset("assets/Score.class.hasset", "GameSubsystem"),
      classAsset("assets/Waves.class.hasset", "SceneSubsystem"),
      classAsset("assets/MathLib.class.hasset", "FunctionLibrary"),
      classAsset("assets/ToolLib.class.hasset", "EditorFunctionLibrary"),
      classAsset("assets/Item.class.hasset", "Object"),
    ];

    it.each([
      ["MyGame", "BaseGame", true],
      ["MyGame", "GameInstance", true],
      ["MyGame", "Actor", false],
      ["MyGame", "Hero", false],
      ["Hero", "SceneLayerActor", true],
      ["Hero", "GameInstance", false],
      ["Score", "SceneSubsystem", false],
      ["Score", "GameSubsystem", true],
      ["Waves", "GameSubsystem", false],
      ["MathLib", "EditorFunctionLibrary", false],
      ["ToolLib", "FunctionLibrary", false],
      ["Item", "Actor", false],
      ["Item", "Object", true],
    ])("%s under %s: allowed %s", (classId, newParentId, allowed) => {
      const result = tryReparentUserClass({ classId, newParentId, assets });
      expect(result.ok).toBe(allowed);
    });

    it("says why a Game Instance Class cannot take an Actor parent", () => {
      const result = tryReparentUserClass({ classId: "MyGame", newParentId: "Actor", assets });
      expect(result.ok ? null : result.error).toBe(
        "MyGame is a Game Instance Class, so its parent must be Game Instance or a Class under it, not Actor. Create a new Class to make another kind.",
      );
    });

    it("offers the Inspector only parents of the same kind, never the Class itself", () => {
      const parentOf = classParentLookup(assets);
      expect(reparentParentOptions("MyGame", assets, parentOf).map((option) => option.id)).toEqual([
        "GameInstance",
        "BaseGame",
      ]);
      expect(reparentParentOptions("Score", assets, parentOf).map((option) => option.id)).toEqual(["GameSubsystem"]);
    });
  });

  describe("with a parent that cannot be found", () => {
    // Orphan's parent asset is gone; Lost is a project Class under Orphan; Hero is an Actor Class.
    const parents: Record<string, string> = { Orphan: "Missing", Lost: "Orphan", Hero: "Actor", MyGame: "GameInstance", Actor: "Object", GameInstance: "Object" };
    const parentOf = (id: string) => parents[id] ?? null;

    it.each([
      ["Orphan", "Actor", true],
      ["Orphan", "Hero", true],
      ["Lost", "Hero", true],
      ["Orphan", "GameInstance", "Orphan's parent class Missing cannot be found, so its kind is unknown and only an Actor parent is allowed."],
      ["Orphan", "Lost", "Orphan cannot be its own parent or the child of one of its subclasses."],
      ["Orphan", "Missing", "Missing's parent class Missing cannot be found, so it cannot be a parent until that is fixed."],
    ])("reparents %s under %s: %s", (classId, newParentId, expected) => {
      const assets = [classAsset("assets/Lost.class.hasset", "Orphan"), classAsset("assets/Orphan.class.hasset", "Missing"), hero];
      const result = tryReparentUserClass({ classId, newParentId, assets });
      expect(result.ok || result.error).toBe(expected);
    });

    it("knows no kind for it rather than calling it an Object", () => {
      expect(classKindBase("Orphan", parentOf)).toBeNull();
      expect(classKindBase("Lost", parentOf)).toBeNull();
      expect(classKindBase("Hero", parentOf)).toBe("Actor");
    });

    it.each([
      // An unknown Class may take an Actor parent, as the editor always allowed, and nothing else.
      ["Orphan", "Hero", null],
      ["Orphan", "Actor", null],
      ["Orphan", "MyGame", "Orphan's parent class Missing cannot be found, so its kind is unknown and only an Actor parent is allowed."],
      // A parent whose own kind is unknown is never taken.
      ["Hero", "Lost", "Lost's parent class Missing cannot be found, so it cannot be a parent until that is fixed."],
      ["MyGame", "Orphan", "Orphan's parent class Missing cannot be found, so it cannot be a parent until that is fixed."],
    ])("%s under %s: %s", (classId, newParentId, refusal) => {
      expect(reparentRefusal(classId, newParentId, parentOf)).toBe(refusal);
    });
  });
});
