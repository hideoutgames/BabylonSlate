import { describe, expect, it } from "vitest";
import {
  headerContrastColor,
  nodeKind,
  nodeVisualRole,
  pinCssVar,
  type NodeKind,
  type NodeKindInput,
} from "./node-theme";

describe("pinCssVar", () => {
  it("uses the element type for arrays and the value type for maps", () => {
    expect(pinCssVar({ kind: "array", element: { kind: "float" } })).toBe(
      "var(--pin-float)",
    );
    expect(
      pinCssVar({
        kind: "map",
        key: { kind: "string" },
        value: { kind: "bool" },
      }),
    ).toBe("var(--pin-bool)");
  });

  it("draws an extension pin type in its declared colour, and falls back to the kind's colour without one", () => {
    expect(pinCssVar({ kind: "extension", id: "line", color: "#d97706" })).toBe("#d97706");
    expect(pinCssVar({ kind: "array", element: { kind: "extension", id: "line", color: "#0ea5e9" } })).toBe("#0ea5e9");
    expect(pinCssVar({ kind: "extension", id: "line" })).toBe("var(--pin-wildcard)");
  });
});

describe("nodeVisualRole", () => {
  it("heads a Global Event's event node as an event and its call as a function call", () => {
    expect([
      nodeVisualRole({ nodeType: "globalEvent.event", title: "Global Score Changed", category: "globalEvents", pure: true }),
      nodeVisualRole({ nodeType: "globalEvent.call", title: "Call Global Score Changed", category: "globalEvents" }),
    ]).toEqual(["event", "function"]);
  });

  it("heads a Material's Global Parameter in the colour of its own parameters", () => {
    expect([
      nodeVisualRole({ nodeType: "param.float", category: "Parameter", material: true }),
      nodeVisualRole({ nodeType: "global.parameter", category: "Parameter", material: true }),
    ]).toEqual(["variable", "variable"]);
  });

  it("treats flow.event nodes and Event titles as events even when marked pure", () => {
    expect(
      nodeVisualRole({
        nodeType: "flow.event.beginPlay",
        category: "flow",
        pure: true,
      }),
    ).toBe("event");
    expect(
      nodeVisualRole({ title: "Event Tick", category: "flow", pure: true }),
    ).toBe("event");
    expect(
      nodeVisualRole({
        nodeType: "anim.event.initialize",
        category: "animation",
        pure: true,
      }),
    ).toBe("event");
    expect(
      nodeVisualRole({
        nodeType: "anim.rule.exitState",
        title: "Exit State",
        category: "animation",
        pure: true,
      }),
    ).toBe("event");
  });

  it("colours Call Custom Event as a function call, not an event", () => {
    expect(
      nodeVisualRole({
        nodeType: "flow.event.call",
        title: "Call On Hit",
        category: "flow",
      }),
    ).toBe("function");
  });

  it("maps Call Parent Event to a distinct brown role", () => {
    expect(
      nodeVisualRole({
        nodeType: "flow.event.callParent",
        title: "Call Begin Play Parent",
        category: "flow",
      }),
    ).toBe("call-parent");
    expect(
      nodeVisualRole({
        nodeType: "flow.event.callParent",
        title: "Event Call Begin Play Parent",
        category: "flow",
      }),
    ).toBe("call-parent");
  });

  it("maps latent and timer nodes", () => {
    expect(nodeVisualRole({ latent: true, category: "debug" })).toBe("latent");
    expect(nodeVisualRole({ category: "timers" })).toBe("latent");
  });

  it("maps debug, flow, and variable roles", () => {
    expect(nodeVisualRole({ category: "debug" })).toBe("debug");
    expect(nodeVisualRole({ category: "flow", nodeType: "flow.branch" })).toBe(
      "flow",
    );
    expect(
      nodeVisualRole({ category: "variables", nodeType: "variables.get" }),
    ).toBe("variable");
    // Set nodes share the Get colour.
    expect(
      nodeVisualRole({ category: "variables", nodeType: "variables.set", title: "Set Health" }),
    ).toBe("variable");
    expect(
      nodeVisualRole({
        category: "variables",
        nodeType: "variables.getValidated",
        title: "Validated Get Target",
      }),
    ).toBe("variable");
  });

  it("maps pure nodes to the pure role and defaults to function", () => {
    expect(nodeVisualRole({ category: "math", pure: true })).toBe("pure");
    expect(nodeVisualRole({ category: "physics" })).toBe("function");
  });

  it("colours Particle Graph headers by their stage", () => {
    const graphHeader = (nodeType: string, title: string, category: string, particleRole: string) =>
      nodeVisualRole({ nodeType, title, category, particleRole });
    // Generic rules would call every one of these a function node.
    expect(graphHeader("particle.output", "Emitter Output", "Emitter", "output")).toBe("event");
    expect(graphHeader("create.particle", "Create Particle", "Emitter", "create")).toBe("function");
    expect(graphHeader("shape.sphere", "Sphere Shape", "Shape", "shape")).toBe("latent");
    expect(graphHeader("update.color", "Update Color", "Update", "update")).toBe("pure");
  });

  it("colours Behaviour Tree and state machine Add Node rows like their canvas nodes", () => {
    expect(nodeVisualRole({ nodeType: "bt.node", btKind: "task" })).toBe("bt-task");
    expect(nodeVisualRole({ nodeType: "bt.node", btKind: "selector" })).toBe("bt-composite");
    expect(nodeVisualRole({ nodeType: "anim.state", category: "Animation" })).toBe("anim-pose");
    expect(nodeVisualRole({ nodeType: "anim.alias", category: "Animation" })).toBe("anim-pose");
  });

  it("ignores a Particle Graph role that is not a stage", () => {
    expect(nodeVisualRole({ category: "math", pure: true, particleRole: "toString" })).toBe("pure");
    expect(nodeVisualRole({ category: "physics", particleRole: "constructor" })).toBe("function");
  });

  it("takes a role the host chose over the derived one, and ignores a value that names no role", () => {
    // Derived, these would be latent, event and function.
    expect(nodeVisualRole({ category: "Lines", latent: true, role: "flow" })).toBe("flow");
    expect(nodeVisualRole({ title: "Event Start", role: "variable" })).toBe("variable");
    expect(nodeVisualRole({ category: "Flow", role: "event" })).toBe("event");
    expect(nodeVisualRole({ category: "physics", role: "toString" })).toBe("function");
    expect(nodeVisualRole({ category: "physics", role: 3 })).toBe("function");
    // The kind icon follows the chosen role too.
    expect(nodeKind({ category: "Lines", latent: true, role: "event" })).toBe("event");
  });
});

describe("nodeKind", () => {
  const cases: Array<[string, NodeKindInput, NodeKind]> = [
    ["engine event", { nodeType: "flow.event.beginPlay", title: "Event Begin Play", category: "flow" }, "event"],
    ["custom event", { nodeType: "flow.event.custom", title: "Event On Hit", category: "flow", pure: true }, "event"],
    ["transition rule entry", { nodeType: "anim.rule.enterState", title: "Event Enter State" }, "event"],
    ["input action event", { nodeType: "input.actionEvent", category: "input" }, "input-event"],
    ["gamepad event", { nodeType: "input.onGamepadConnected", category: "input" }, "input-event"],
    ["touch event", { nodeType: "input.onTouchBegan", category: "input" }, "input-event"],
    ["function call", { nodeType: "functions.call", category: "functions" }, "function"],
    ["engine call", { nodeType: "actor.spawn", category: "actor" }, "function"],
    ["debug call", { nodeType: "debug.log", category: "debug" }, "function"],
    ["pure function call", { nodeType: "functions.call", category: "functions", pure: true }, "pure"],
    ["pure math", { nodeType: "math.add", category: "math", pure: true }, "pure"],
    ["latent call", { nodeType: "functions.call", category: "functions", latent: true }, "latent"],
    ["timer", { nodeType: "timers.delay", category: "timers" }, "latent"],
    ["interface call", { nodeType: "interface.call", category: "interface" }, "interface"],
    ["interface implementation entry", { nodeType: "flow.function.input", category: "flow", pure: true, interface: true }, "interface"],
    ["function entry", { nodeType: "flow.function.input", category: "flow", pure: true }, "function"],
    ["function return", { nodeType: "flow.function.output", category: "flow" }, "function"],
    ["dispatcher bind", { nodeType: "flow.dispatcher.bind", category: "eventDispatchers" }, "dispatcher"],
    ["dispatcher call", { nodeType: "flow.dispatcher.call", category: "eventDispatchers" }, "dispatcher"],
    ["create event", { nodeType: "flow.delegate.create", category: "eventDispatchers", pure: true }, "dispatcher"],
    ["global event", { nodeType: "globalEvent.event", title: "Global Score Changed", category: "globalEvents", pure: true }, "global-event"],
    ["call global event", { nodeType: "globalEvent.call", title: "Call Global Score Changed", category: "globalEvents" }, "global-event"],
    ["call custom event", { nodeType: "flow.event.call", title: "Call Jump", category: "flow" }, "call-event"],
    ["call parent", { nodeType: "flow.event.callParent", title: "Call Begin Play Parent", category: "flow" }, "call-parent"],
    ["branch", { nodeType: "flow.branch", category: "flow" }, "flow"],
    ["for each loop", { nodeType: "flow.forEach", category: "flow" }, "loop"],
    ["for loop", { nodeType: "flow.forLoop", category: "flow" }, "loop"],
    ["while loop", { nodeType: "flow.whileLoop", category: "flow" }, "loop"],
    ["variable get", { nodeType: "variables.get", category: "variables" }, "variable"],
    ["variable set", { nodeType: "variables.set", title: "Set Health", category: "variables" }, "variable"],
    ["material output", { nodeType: "output.surface", category: "output", material: true }, "material-output"],
    ["material constant", { nodeType: "const.float", category: "const", material: true }, "constant"],
    ["material parameter", { nodeType: "param.scalar", category: "param", material: true }, "parameter"],
    ["material global parameter", { nodeType: "global.parameter", category: "global", material: true }, "parameter"],
    ["material input", { nodeType: "input.uv", category: "input", material: true }, "input"],
    ["material texture", { nodeType: "texture.sample", category: "texture", material: true }, "texture"],
    ["material custom code", { nodeType: "custom.glsl", category: "custom", material: true }, "custom-code"],
    ["material function", { nodeType: "function.call", category: "function", material: true }, "function"],
    ["material operation", { nodeType: "math.multiply", category: "math", material: true }, "operation"],
    ["particle output", { nodeType: "particle.output", particleRole: "output" }, "emitter-output"],
    ["particle create", { nodeType: "particle.create", particleRole: "create" }, "create"],
    ["particle shape", { nodeType: "shape.sphere", particleRole: "shape" }, "shape"],
    ["particle update", { nodeType: "update.noise", particleRole: "update" }, "update"],
    ["particle parameter", { nodeType: "input.parameter", particleRole: "input" }, "parameter"],
    ["particle value", { nodeType: "math.add", particleRole: "value" }, "operation"],
    ["particle role that is not a stage", { nodeType: "math.add", category: "math", pure: true, particleRole: "toString" }, "pure"],
    ["sequence player", { nodeType: "anim.pose.sequencePlayer" }, "player"],
    ["sequence evaluator", { nodeType: "anim.pose.sequenceEvaluator" }, "player"],
    ["sprite blend space player", { nodeType: "anim.frame.spriteBlendSpacePlayer" }, "player"],
    ["blend by bool", { nodeType: "anim.pose.blendByBool" }, "blend"],
    ["select by int", { nodeType: "anim.frame.selectByInt" }, "select"],
    ["rest pose", { nodeType: "anim.pose.restPose" }, "rest-pose"],
    ["flip", { nodeType: "anim.frame.flip" }, "flip"],
    ["skeletal control", { nodeType: "anim.control.lookAt" }, "skeletal-control"],
    ["state alias", { nodeType: "anim.alias" }, "state-alias"],
    ["behaviour tree sequence", { nodeType: "bt.node", btKind: "sequence" }, "bt-sequence"],
    ["behaviour tree parallel", { nodeType: "bt.node", btKind: "parallel" }, "bt-parallel"],
    ["behaviour tree task", { nodeType: "bt.node", btKind: "task" }, "bt-task"],
    ["class graph reroute", { nodeType: "flow.reroute", category: "flow", pure: true, reroute: true }, "reroute"],
    ["particle reroute", { nodeType: "particle.reroute", particleRole: "value", reroute: true }, "reroute"],
    ["material named reroute", { nodeType: "reroute.declaration", category: "Reroute", material: true }, "namedReroute"],
    ["material named reroute usage", { nodeType: "reroute.usage", category: "Reroute", material: true }, "namedReroute"],
  ];

  it.each(cases)("classifies a %s", (_name, input, expected) => {
    expect(nodeKind(input)).toBe(expected);
  });
});

describe("headerContrastColor", () => {
  it.each([
    ["#ffffff", "#000000"],
    ["#fe8", "#000000"],
    ["#1e3a8a", "#ffffff"],
    ["rgb(20, 30, 90)", "#ffffff"],
    ["rgb(240 200 40 / 50%)", "#000000"],
    ["rgba(100%, 100%, 100%, 1)", "#000000"],
    // Greys either side of the crossover at relative luminance 0.179.
    ["#767676", "#000000"],
    ["#757575", "#ffffff"],
  ])("puts %s titles in %s", (background, expected) => {
    expect(headerContrastColor(background)).toBe(expected);
  });

  it("keeps the theme colour for colours it cannot read", () => {
    expect(headerContrastColor("var(--node-event)")).toBeUndefined();
    expect(headerContrastColor("oklch(0.7 0.1 200)")).toBeUndefined();
    expect(headerContrastColor("#12")).toBeUndefined();
  });
});
