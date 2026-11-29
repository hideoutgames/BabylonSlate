import { describe, expect, it } from "vitest";
import { codeLifecycleFor, codeTemplateSource } from "./code-template";

describe("codeTemplateSource", () => {
  it("writes the Actor lifecycle, each method calling its parent's", () => {
    expect(codeTemplateSource("Door", "Actor")).toBe(`export default class Door extends Actor {
  beginPlay() {
    super.beginPlay();
  }

  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  destroyed() {
    super.destroyed();
  }
}
`);
  });

  it("gives an Actor Component the same lifecycle as an Actor", () => {
    expect(codeTemplateSource("Spinner", "ActorComponent")).toBe(`export default class Spinner extends ActorComponent {
  beginPlay() {
    super.beginPlay();
  }

  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  destroyed() {
    super.destroyed();
  }
}
`);
  });

  it("gives a Game Instance init, tick and end", () => {
    expect(codeTemplateSource("Match", "GameInstance")).toBe(`export default class Match extends GameInstance {
  init() {
    super.init();
  }

  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  end() {
    super.end();
  }
}
`);
  });

  it("extends a Code parent by its class name with the lifecycle of its root engine base", () => {
    const parentOf = (id: string) => (id === "Door" ? "Actor" : id === "Score" ? "GameInstance" : null);
    expect(codeTemplateSource("SlidingDoor", "Door", parentOf)).toBe(`export default class SlidingDoor extends Door {
  beginPlay() {
    super.beginPlay();
  }

  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  destroyed() {
    super.destroyed();
  }
}
`);
    expect(codeLifecycleFor("Score", parentOf).map((row) => row.method)).toEqual(["init", "tick", "end"]);
  });

  it("gives a plain Object only init, and a subsystem init and end with tick", () => {
    expect(codeLifecycleFor("Object").map((row) => row.method)).toEqual(["init"]);
    expect(codeLifecycleFor("SceneSubsystem").map((row) => row.method)).toEqual(["init", "tick", "end"]);
  });
});
