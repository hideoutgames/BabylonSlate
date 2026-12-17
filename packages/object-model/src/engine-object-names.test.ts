import { describe, expect, it } from "vitest";
import * as objectModel from "./index";
import { EngineObject } from "./objects";
import { isEngineObjectMemberName, sampleEngineObjects } from "./engine-object-names";

describe("engine object member names", () => {
  it("reads an object of every engine object class the package exports, so a new class's fields are reserved too", () => {
    const classes = (Object.values(objectModel) as unknown[]).filter((value): value is abstract new (...args: never[]) => EngineObject =>
      typeof value === "function" && (value === EngineObject || (value as { prototype?: unknown }).prototype instanceof EngineObject));
    const sampled = new Set(sampleEngineObjects().map((object) => object.constructor));
    // The abstract Subsystem is sampled through its subclasses.
    expect(classes.filter((cls) => cls !== objectModel.Subsystem && !sampled.has(cls)).map((cls) => cls.name)).toEqual([]);
  });

  it("reserves own properties, prototype members of any class and duck-typed names, and nothing a game would name", () => {
    const reserved = ["guid", "classId", "variables", "getVariable", "destroyed", "owner", "world", "components", "transform",
      "spawnOrder", "tickEnabled", "then", "toJSON", "constructor", "valueOf", "toString", "hasOwnProperty"];
    expect(reserved.filter((name) => !isEngineObjectMemberName(name))).toEqual([]);
    expect(["health", "hurt", "openBy", "isOpen", "score"].filter(isEngineObjectMemberName)).toEqual([]);
  });
});
