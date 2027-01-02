import { describe, expect, it } from "vitest";
import {
  compileGraph,
  validateGraphs,
  type GraphEdge,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return { id, typeId, position: { x: 0, y: 0 }, pins: def.pins(properties), properties };
}

function edge(source: string, sourcePin: string, target: string, targetPin: string): GraphEdge {
  return {
    id: `${source}.${sourcePin}->${target}.${targetPin}`,
    sourceNodeId: source,
    sourcePinId: sourcePin,
    targetNodeId: target,
    targetPinId: targetPin,
  };
}

/** Nodes whose optional Actor pin reads the actor running the graph when left unwired. */
const CASES = [
  { typeId: "actor.destroy", title: "Destroy Actor", pin: "target", label: "Target", method: "destroyActor", pure: false },
  { typeId: "actor.attachToBone", title: "Attach to Bone", pin: "actor", label: "Actor", method: "attachToBone", pure: false },
  { typeId: "component.get", title: "Get Component", pin: "actor", label: "Target", method: "getComponent", pure: true },
  { typeId: "component.has", title: "Has Component", pin: "actor", label: "Target", method: "getComponent", pure: true },
  // With a Class picked: Add Component with none adds nothing.
  { typeId: "component.add", title: "Add Component", pin: "actor", label: "Target", method: "addComponent", pure: false, properties: { "default:classId": "MeshComponent" } },
  { typeId: "transform.setLocation", title: "Set Actor Location", pin: "target", label: "Target", method: "setActorLocation", pure: false },
  { typeId: "physics.addImpulse", title: "Add Impulse", pin: "target", label: "Target", method: "addImpulse", pure: false },
  { typeId: "navigation.moveTo", title: "Move to", pin: "target", label: "Target", method: "moveTo", pure: false },
  { typeId: "actor.getOwner", title: "Get Owner", pin: "target", label: "Target", method: "getOwner", pure: true },
  // A wired None is the request itself (back to the Layer Camera), so this node is never skipped for it.
  { typeId: "camera.possess", title: "Possess Camera", pin: "target", label: "Target", method: "possessCamera", pure: false, noneIsInput: true },
] as const;

/** Begin Play into the node, or into Print when the node is a pure value. */
function graphFor(
  registry: NodeRegistry,
  testCase: (typeof CASES)[number],
  wired: boolean,
): LogicGraph {
  const subject = node(registry, "subject", testCase.typeId, { title: testCase.title, ...("properties" in testCase ? testCase.properties : {}) });
  const nodes = [node(registry, "begin", "flow.event.beginPlay"), subject];
  const edges: GraphEdge[] = [];
  if (testCase.pure) {
    nodes.push(node(registry, "print", "debug.print"));
    edges.push(edge("begin", "execOut", "print", "execIn"), edge("subject", "out", "print", "value"));
  } else {
    edges.push(edge("begin", "execOut", "subject", "execIn"));
  }
  if (testCase.typeId === "actor.attachToBone") {
    // The bone's actor is a subject too: give it a live actor so only the Actor pin is under test.
    nodes.push(node(registry, "anchor", "actor.getSelf"));
    edges.push(edge("anchor", "out", "subject", "target"));
  }
  if (wired) {
    // Get Actor of Class reads null in the test context: a wired reference that is empty.
    nodes.push(node(registry, "source", "actor.getOfClass"));
    edges.push(edge("source", "out", "subject", testCase.pin));
  }
  return { id: "g", kind: "event", nodes, edges };
}

function runBeginPlay(registry: NodeRegistry, testCase: (typeof CASES)[number], wired: boolean) {
  const compiled = compileGraph(graphFor(registry, testCase, wired), { assetGuid: "a", registry, className: "Hero" });
  const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  const onBeginPlay = new Function(`${body}\nreturn { onBeginPlay };`)().onBeginPlay as (ctx: unknown) => void;
  const calls: unknown[][] = [];
  const logged: string[] = [];
  const printed: unknown[] = [];
  const self = { guid: "self" };
  onBeginPlay({
    self,
    getActorOfClass: () => null,
    nullAccess: (_location: unknown, message: string) => logged.push(message),
    formatValue: (value: unknown) => value,
    print: (value: unknown) => printed.push(value),
    [testCase.method]: (...args: unknown[]) => {
      calls.push(args);
      return null;
    },
  });
  return { calls, logged, printed, self };
}

describe("optional Actor pins that read Self", () => {
  const registry = createDefaultNodeRegistry();

  it.each(CASES)("$typeId passes Self when its Actor pin is unwired and reports nothing missing", (testCase) => {
    // The graph shows a Self field only when the catalog pin says it reads Self.
    expect(registry.get(testCase.typeId)?.pins({}).find((entry) => entry.id === testCase.pin)).toMatchObject({
      optional: true,
      selfWhenUnwired: true,
    });
    const { calls, logged, self } = runBeginPlay(registry, testCase, false);
    expect(calls.map((call) => call[0])).toEqual([self]);
    expect(logged).toEqual([]);
    const missing = validateGraphs([graphFor(registry, testCase, false)], { assetGuid: "a" }, { registry })
      .filter((d) => d.code === "pin.missing_input" && d.nodeId === "subject" && d.pinId === testCase.pin);
    expect(missing).toEqual([]);
  });

  it.each(CASES.filter((testCase) => !("noneIsInput" in testCase)))("$typeId reaches no actor and reports the null access when its wired reference is empty", (testCase) => {
    const { calls, logged, printed } = runBeginPlay(registry, testCase, true);
    // A wired empty reference never becomes Self: the node is skipped, or hands on the empty one it copes with.
    expect(calls.map((call) => call[0])).toEqual(registry.get(testCase.typeId)?.runsWithoutSubject ? [null] : []);
    expect(logged).toEqual([`Hero: "${testCase.label}" on ${testCase.title} is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.`]);
    // A pure node still yields its output default.
    if (testCase.pure) expect(printed).toEqual([testCase.typeId === "component.has" ? false : null]);
  });

  describe("in a graph whose Self is not an Actor", () => {
    const parents: Record<string, string> = {
      Actor: "Object", GameInstance: "Object", Hero: "Actor", Gadget: "Object", MyGame: "GameInstance",
    };
    const hierarchy = {
      isSubclassOf(child: string, parent: string): boolean {
        for (let current: string | undefined = child; current; current = parents[current]) if (current === parent) return true;
        return false;
      },
    };
    const selfErrors = (testCase: (typeof CASES)[number], classId: string, wired = false) =>
      validateGraphs([graphFor(registry, testCase, wired)], { assetGuid: "a", classId, hierarchy }, { registry })
        .filter((d) => d.code === "pin.self_not_target")
        .map(({ severity, message, nodeId, pinId }) => ({ severity, message, nodeId, pinId }));

    it.each(CASES)("$typeId with its $label pin unwired is a compile error in an Object or Game Instance class", (testCase) => {
      for (const classId of ["Gadget", "MyGame"]) {
        expect(selfErrors(testCase, classId)).toEqual([{
          severity: "error",
          message: `"${testCase.label}" on ${testCase.title} reads Self while unwired, but Self here is not an Actor. Wire an Actor into it.`,
          nodeId: "subject",
          pinId: testCase.pin,
        }]);
      }
    });

    it.each(CASES)("$typeId reads Self without a report in an Actor class, and needs none once wired elsewhere", (testCase) => {
      expect(selfErrors(testCase, "Hero")).toEqual([]);
      expect(selfErrors(testCase, "Gadget", true)).toEqual([]);
      // A class whose ancestry is not known is not judged.
      expect(selfErrors(testCase, "Unknown")).toEqual([]);
    });
  });

  it("Possess Camera passes a wired None on without a null access, so the view returns to the Layer Camera", () => {
    const testCase = CASES.find((entry) => entry.typeId === "camera.possess")!;
    const { calls, logged } = runBeginPlay(registry, testCase, true);
    expect(calls).toEqual([[null]]);
    expect(logged).toEqual([]);
  });
});
