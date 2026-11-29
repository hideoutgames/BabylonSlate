import { describe, expect, it } from "vitest";
import { codeTemplateMembers, codeTemplateSource } from "./code-template";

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

  it("gives a Game Instance init, tick and end, its other events left to completion", () => {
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

  it("gives a Function Library an empty class", () => {
    expect(codeTemplateSource("MathTools", "FunctionLibrary")).toBe("export default class MathTools extends FunctionLibrary {\n}\n");
  });

  it("gives a Behaviour Tree task its events, returning the parent's status", () => {
    expect(codeTemplateSource("Patrol", "BTTask")).toBe(`export default class Patrol extends BTTask {
  activate(): "success" | "failure" | "running" {
    return super.activate();
  }

  tick(deltaSeconds: number): "success" | "failure" | "running" {
    return super.tick(deltaSeconds);
  }

  abort() {
    super.abort();
  }
}
`);
  });

  it("gives a Behaviour Tree decorator its condition", () => {
    expect(codeTemplateSource("HasTarget", "BTDecorator")).toBe(`export default class HasTarget extends BTDecorator {
  evaluate(): boolean {
    return super.evaluate();
  }
}
`);
  });

  it("gives a Custom Easing Curve its Evaluate, from Alpha to Value", () => {
    expect(codeTemplateSource("Bounce", "CustomEasingCurve")).toBe(`export default class Bounce extends CustomEasingCurve {
  evaluate(alpha: number): number {
    return super.evaluate(alpha);
  }
}
`);
  });

  it("gives a Debug Command its run, whose parameters are the command's arguments", () => {
    expect(codeTemplateSource("Heal", "DebugCommand")).toBe(`export default class Heal extends DebugCommand {
  run() {
    super.run();
  }
}
`);
  });

  it("gives a Rich Text 2D Decorator Get Tag and Decorate", () => {
    expect(codeTemplateSource("Item", "RichText2DDecorator")).toBe(`export default class Item extends RichText2DDecorator {
  getTag(): string {
    return super.getTag();
  }

  decorate(value: string, content: string, component: ActorComponent): string {
    return super.decorate(value, content, component);
  }
}
`);
  });

  it("extends a Code parent by its class name with the template of its root engine base", () => {
    const parentOf = (id: string) => (id === "Door" ? "Actor" : id === "Score" ? "GameInstance" : id === "Wander" ? "BTTask" : null);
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
    expect(codeTemplateMembers("Score", parentOf).map((member) => member.name)).toEqual(["init", "tick", "end"]);
    expect(codeTemplateMembers("Wander", parentOf).map((member) => member.name)).toEqual(["activate", "tick", "abort"]);
  });

  it("gives a plain Object only init, and a subsystem init, tick and end", () => {
    expect(codeTemplateMembers("Object").map((member) => member.name)).toEqual(["init"]);
    expect(codeTemplateMembers("SceneSubsystem").map((member) => member.name)).toEqual(["init", "tick", "end"]);
  });
});
