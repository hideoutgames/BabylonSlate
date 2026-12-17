import { describe, expect, it } from "vitest";
import { ENGINE_BASE_CLASSES } from "@haptic/object-model";
import { codeConstructorStub, codeTemplateMembers, codeTemplateSource } from "./code-template";

describe("codeTemplateSource", () => {
  it("writes the Actor lifecycle, each method calling its parent's", () => {
    expect(codeTemplateSource("Door", "Actor")).toBe(`export default class Door extends Actor {
  constructor() {
    super();
    this.tickEnabled = true;
  }

  override beginPlay() {
    super.beginPlay();
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  override destroyed() {
    super.destroyed();
  }
}
`);
  });

  it("gives an Actor Component the same lifecycle as an Actor", () => {
    expect(codeTemplateSource("Spinner", "ActorComponent")).toBe(`export default class Spinner extends ActorComponent {
  constructor() {
    super();
    this.tickEnabled = true;
  }

  override beginPlay() {
    super.beginPlay();
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  override destroyed() {
    super.destroyed();
  }
}
`);
  });

  it("gives a Game Instance init, tick and end, its other events left to completion", () => {
    expect(codeTemplateSource("Match", "GameInstance")).toBe(`export default class Match extends GameInstance {
  constructor() {
    super();
    this.tickEnabled = true;
  }

  override init() {
    super.init();
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  override end() {
    super.end();
  }
}
`);
  });

  it("gives a Function Library only its constructor", () => {
    expect(codeTemplateSource("MathTools", "FunctionLibrary")).toBe("export default class MathTools extends FunctionLibrary {\n  constructor() {\n    super();\n  }\n}\n");
  });

  it("gives a Behaviour Tree task its events, returning the parent's status", () => {
    expect(codeTemplateSource("Patrol", "BTTask")).toBe(`export default class Patrol extends BTTask {
  constructor() {
    super();
  }

  override activate(): "success" | "failure" | "running" {
    return super.activate();
  }

  override tick(deltaSeconds: number): "success" | "failure" | "running" {
    return super.tick(deltaSeconds);
  }

  override abort() {
    super.abort();
  }
}
`);
  });

  it("gives a Behaviour Tree decorator its condition", () => {
    expect(codeTemplateSource("HasTarget", "BTDecorator")).toBe(`export default class HasTarget extends BTDecorator {
  constructor() {
    super();
  }

  override evaluate(): boolean {
    return super.evaluate();
  }
}
`);
  });

  it("gives a Custom Easing Curve its Evaluate, from Alpha to Value", () => {
    expect(codeTemplateSource("Bounce", "CustomEasingCurve")).toBe(`export default class Bounce extends CustomEasingCurve {
  constructor() {
    super();
  }

  override evaluate(alpha: number): number {
    return super.evaluate(alpha);
  }
}
`);
  });

  it("gives a Debug Command its run, whose parameters are the command's arguments", () => {
    expect(codeTemplateSource("Heal", "DebugCommand")).toBe(`export default class Heal extends DebugCommand {
  constructor() {
    super();
  }

  override run() {
    super.run();
  }
}
`);
  });

  it("gives a Rich Text 2D Decorator Get Tag and Decorate", () => {
    expect(codeTemplateSource("Item", "RichText2DDecorator")).toBe(`export default class Item extends RichText2DDecorator {
  constructor() {
    super();
  }

  override getTag(): string {
    return super.getTag();
  }

  override decorate(value: string, content: string, component: ActorComponent): string {
    return super.decorate(value, content, component);
  }
}
`);
  });

  it("extends a Code parent by its class name with the template of its root engine base", () => {
    const parentOf = (id: string) => (id === "Door" ? "Actor" : id === "Score" ? "GameInstance" : id === "Wander" ? "BTTask" : null);
    expect(codeTemplateSource("SlidingDoor", "Door", parentOf)).toBe(`export default class SlidingDoor extends Door {
  constructor() {
    super();
    this.tickEnabled = true;
  }

  override beginPlay() {
    super.beginPlay();
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
  }

  override destroyed() {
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

  it("starts every class with its constructor, setting tickEnabled only where the base ticks, never tickInterval", () => {
    expect(codeConstructorStub("Actor")).toBe("  constructor() {\n    super();\n    this.tickEnabled = true;\n  }");
    expect(codeConstructorStub("BTTask")).toBe("  constructor() {\n    super();\n  }");
    const parentOf = (id: string) => (id === "Door" ? "Actor" : null);
    expect(codeConstructorStub("Door", parentOf)).toContain("this.tickEnabled = true;");
    expect(codeTemplateSource("Hub", "Door", parentOf, "DoorClass")).toMatch(/^export default class Hub extends DoorClass \{\n {2}constructor\(\) \{/);
    expect(codeTemplateSource("Game", "GameInstance")).not.toContain("tickInterval");
  });

  it("never writes physicsTick or a component event, which completion offers instead", () => {
    for (const base of ["Actor", "ActorComponent", "SceneLayerActor"]) {
      const source = codeTemplateSource("Made", base);
      for (const name of ["physicsTick", "beginOverlap", "hit", "click", "textChanged", "uiValueChanged"]) expect(source, base).not.toContain(name);
    }
  });

  it("marks every member of every base's template override, and never the constructor", () => {
    for (const base of ENGINE_BASE_CLASSES) {
      const source = codeTemplateSource("Made", base);
      const members = codeTemplateMembers(base).map((member) => member.name);
      for (const name of members) expect(source, base).toMatch(new RegExp(`\\n  override ${name}\\(`));
      expect(source.match(/\n {2}override /g)?.length ?? 0, base).toBe(members.length);
      expect(source, base).toContain("\n  constructor() {");
    }
  });
});
