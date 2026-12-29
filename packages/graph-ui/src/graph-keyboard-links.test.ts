import { describe, expect, it, vi } from "vitest";
import { pinsAreCompatible } from "./graph-connect";
import {
  connectTargets,
  filterByWords,
  linkCountText,
  nodeLinkGroups,
  nodeLinks,
  nodeNames,
  onlyFreePin,
  pinChoices,
  readingOrder,
  type LinkEdge,
  type LinkNode,
  type ProposedConnection,
} from "./graph-keyboard-links";
import type { SerializedPin } from "./graph-types";

const pin = (id: string, kind: "exec" | "data", direction: "in" | "out", type = kind === "exec" ? "exec" : "float"): SerializedPin =>
  ({ id, name: id, kind, direction, type: { kind: type } });
const shown = (entry: SerializedPin, name: string, type: string) => ({ pin: entry, name, type });
const box = (id: string, x: number, y: number, height = 100) => ({ id, position: { x, y }, height });

/** Begin Play runs Print String, which reads Get Name; a second Print String and a Delay stand unwired. */
const beginPlay: LinkNode = {
  ...box("begin", 0, 0), title: "Event Begin Play",
  pins: [shown(pin("then", "exec", "out"), "Then", "Exec")],
};
const print: LinkNode = {
  ...box("print", 400, 0, 140), title: "Print String",
  pins: [
    shown(pin("exec", "exec", "in"), "Exec", "Exec"),
    shown(pin("text", "data", "in", "string"), "In String", "String"),
    shown(pin("duration", "data", "in"), "Duration", "Float"),
    shown(pin("then", "exec", "out"), "Then", "Exec"),
  ],
};
const getName: LinkNode = {
  ...box("name", 0, 300), title: "Get Name",
  pins: [shown(pin("value", "data", "out", "string"), "Return Value", "String"), shown(pin("length", "data", "out"), "Length", "Float")],
};
const printAgain: LinkNode = { ...print, ...box("print-2", 800, 20, 140) };
const delay: LinkNode = {
  ...box("delay", 400, 300), title: "Delay",
  pins: [
    shown(pin("exec", "exec", "in"), "Exec", "Exec"),
    shown(pin("seconds", "data", "in"), "Duration", "Float"),
    shown(pin("done", "exec", "out"), "Completed", "Exec"),
  ],
};
const nodes = [delay, printAgain, getName, print, beginPlay];
const edges: LinkEdge[] = [
  { id: "run", source: "begin", sourceHandle: "then", target: "print", targetHandle: "exec" },
  { id: "say", source: "name", sourceHandle: "value", target: "print", targetHandle: "text" },
  { id: "say-again", source: "name", sourceHandle: "value", target: "print-2", targetHandle: "text" },
];

describe("reading order", () => {
  it.each([
    ["rows from the top, each from the left", [box("c", 0, 300), box("b", 400, 0), box("a", 0, 0)], ["a", "b", "c"]],
    // b starts 30 below a, above a's middle: one row, so the left node is not read after the one right of it.
    ["a node that starts above the middle of its row's first node stays in that row", [box("b", 0, 30), box("a", 400, 0), box("c", 0, 60)], ["b", "a", "c"]],
    ["a tall node takes the short nodes beside it into its row", [box("tall", 0, 0, 500), box("low", 400, 200), box("high", 400, 0), box("next", 0, 260)], ["tall", "high", "low", "next"]],
    ["nodes at one place keep one order whatever order they are given in", [box("b", 0, 0), box("a", 0, 0)], ["a", "b"]],
  ])("reads %s", (_name, boxes, expected) => {
    expect(readingOrder(boxes).map((entry) => entry.id)).toEqual(expected);
    expect(readingOrder([...boxes].reverse()).map((entry) => entry.id)).toEqual(expected);
  });

  it("names nodes that share a title by their place in that order", () => {
    expect([...nodeNames(readingOrder(nodes))]).toEqual([
      ["begin", "Event Begin Play"],
      ["print", "Print String"],
      ["print-2", "Print String (2)"],
      ["name", "Get Name"],
      ["delay", "Delay"],
    ]);
  });
});

describe("the pins Connect to lists for a node", () => {
  it("lists execution pins, then outputs, then inputs, each with its type and its links", () => {
    expect(pinChoices(print, edges)).toEqual([
      { pinId: "then", direction: "out", section: "execution", name: "Then", type: "Exec", links: 0 },
      { pinId: "exec", direction: "in", section: "execution", name: "Exec", type: "Exec", links: 1 },
      { pinId: "text", direction: "in", section: "inputs", name: "In String", type: "String", links: 1 },
      { pinId: "duration", direction: "in", section: "inputs", name: "Duration", type: "Float", links: 0 },
    ]);
    expect(pinChoices(getName, edges).map((choice) => [choice.section, choice.name, choice.links])).toEqual([
      ["outputs", "Return Value", 2],
      ["outputs", "Length", 0],
    ]);
  });

  it("counts a link only on the side it is wired to when an input and an output share an id", () => {
    const knot: LinkNode = { ...box("knot", 0, 0), title: "Reroute", pins: [shown(pin("value", "data", "in"), "In", "Float"), shown(pin("value", "data", "out"), "Out", "Float")] };
    const wired: LinkEdge[] = [{ id: "e", source: "knot", sourceHandle: "value", target: "delay", targetHandle: "seconds" }];
    expect(pinChoices(knot, wired).map((choice) => [choice.direction, choice.links])).toEqual([["out", 1], ["in", 0]]);
  });

  it.each([
    ["one pin is unlinked", pinChoices(getName, edges), "length"],
    ["two are unlinked", pinChoices(print, edges), null],
    ["none is unlinked", pinChoices(beginPlay, edges), null],
  ])("skips the pin list only when exactly one pin is free: %s", (_name, choices, expected) => {
    expect(onlyFreePin(choices)?.pinId ?? null).toBe(expected);
  });

  it.each([[0, "no links"], [1, "1 link"], [2, "2 links"]])("writes %i as %s", (count, text) => {
    expect(linkCountText(count)).toBe(text);
  });
});

describe("the pins Connect to offers for a chosen pin", () => {
  it("asks the connection rule about every other pin and lists exactly those it accepts, by node in reading order", () => {
    const accepted = new Set(["print.exec", "print-2.exec", "delay.exec", "name.length"]);
    const accepts = vi.fn((connection: ProposedConnection) => accepted.has(`${connection.target}.${connection.targetHandle}`));
    const targets = connectTargets({ nodes, edges, from: { nodeId: "begin", pinId: "then", direction: "out" }, accepts });
    expect(targets.map((target) => [target.nodeId, target.node, target.name, target.type, target.links])).toEqual([
      ["print", "Print String", "Exec", "Exec", 1],
      ["print-2", "Print String (2)", "Exec", "Exec", 0],
      ["name", "Get Name", "Length", "Float", 0],
      ["delay", "Delay", "Exec", "Exec", 0],
    ]);
    // Thirteen pins besides the chosen one, each asked once with the chosen pin as the wire's start.
    expect(accepts).toHaveBeenCalledTimes(13);
    expect(accepts.mock.calls.every(([connection]) => connection.source === "begin" && connection.sourceHandle === "then")).toBe(true);
    expect(new Set(accepts.mock.calls.map(([connection]) => `${connection.target}.${connection.targetHandle}`)).size).toBe(13);
  });

  it("never offers the chosen pin itself, and leaves its node's other pins to the rule", () => {
    const accepts = vi.fn(() => true);
    const targets = connectTargets({ nodes: [print], edges: [], from: { nodeId: "print", pinId: "then", direction: "out" }, accepts });
    expect(targets.map((target) => target.pinId)).toEqual(["exec", "text", "duration"]);
  });

  it("lists the pins of the chosen pin's own node after every other node's", () => {
    const targets = connectTargets({
      nodes,
      edges,
      from: { nodeId: "print", pinId: "then", direction: "out" },
      accepts: ({ targetHandle }) => targetHandle === "exec",
    });
    expect(targets.map((target) => target.node)).toEqual(["Print String (2)", "Delay", "Print String"]);
  });

  it("agrees with the pin rule a dragged wire follows, and marks a pin reached through a conversion node", () => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const pinOf = (nodeId: string, pinId: string, direction: "in" | "out") =>
      byId.get(nodeId)!.pins.find((entry) => entry.pin.id === pinId && entry.pin.direction === direction)!.pin;
    // A Float into a String goes through a converter, as the host of a Class graph answers.
    const converts = (target: string, targetHandle: string) => pinOf(target, targetHandle, "in").type.kind === "string";
    const targets = connectTargets({
      nodes,
      edges,
      from: { nodeId: "name", pinId: "length", direction: "out" },
      accepts: ({ source, sourceHandle, target, targetHandle }) => {
        const to = byId.get(target)!.pins.find((entry) => entry.pin.id === targetHandle && entry.pin.direction === "in")?.pin;
        return to !== undefined && (pinsAreCompatible(pinOf(source, sourceHandle, "out"), to) || to.type.kind === "string");
      },
      conversionLabel: (_from, to) => (converts(to.nodeId, to.pinId) ? "Convert to String" : null),
    });
    expect(targets.map((target) => [target.node, target.name, target.conversion, target.links])).toEqual([
      ["Print String", "In String", "Convert to String", 1],
      ["Print String", "Duration", null, 0],
      ["Print String (2)", "In String", "Convert to String", 1],
      ["Print String (2)", "Duration", null, 0],
      ["Delay", "Duration", null, 0],
    ]);
  });
});

describe("the links Disconnect lists for a node", () => {
  it("names each link by this node's pin and the pin at its other end, in the order of the pin list", () => {
    expect(nodeLinks(print, nodes, edges)).toEqual([
      { edgeId: "run", pinId: "exec", direction: "in", pin: "Exec", section: "execution", name: "Exec from Event Begin Play › Then", type: "Exec" },
      { edgeId: "say", pinId: "text", direction: "in", pin: "In String", section: "inputs", name: "In String from Get Name › Return Value", type: "String" },
    ]);
    expect(nodeLinks(getName, nodes, edges).map((link) => link.name)).toEqual([
      "Return Value to Print String › In String",
      "Return Value to Print String (2) › In String",
    ]);
  });

  it("names a link to a node that is gone by what is left of it", () => {
    const dangling: LinkEdge[] = [{ id: "lost", source: "begin", sourceHandle: "then", target: "gone", targetHandle: "exec" }];
    expect(nodeLinks(beginPlay, nodes, dangling).map((link) => link.name)).toEqual(["Then to gone"]);
  });

  it("offers every link of the node, and of a pin, only where there are several", () => {
    const looped: LinkEdge[] = [...edges, { id: "loop", source: "delay", sourceHandle: "done", target: "print", targetHandle: "exec" }];
    expect(nodeLinkGroups(nodeLinks(print, nodes, looped))).toEqual([
      { pinId: null, direction: null, name: "All Links", edgeIds: ["run", "loop", "say"] },
      { pinId: "exec", direction: "in", name: "All Links of Exec", edgeIds: ["run", "loop"] },
    ]);
    // One pin holds both links, so a row for the pin would only repeat the node's.
    expect(nodeLinkGroups(nodeLinks(getName, nodes, edges))).toEqual([
      { pinId: null, direction: null, name: "All Links", edgeIds: ["say", "say-again"] },
    ]);
    expect(nodeLinkGroups(nodeLinks(beginPlay, nodes, edges))).toEqual([]);
  });
});

describe("typing in a list", () => {
  const rows = ["Print String Exec", "Print String (2) In String String", "Delay Duration Float"];
  it.each([
    ["", rows],
    ["  ", rows],
    ["string print", ["Print String Exec", "Print String (2) In String String"]],
    ["IN (2)", ["Print String (2) In String String"]],
    ["wire", []],
  ])("filters %j by every typed word, in any order and case", (query, expected) => {
    expect(filterByWords(rows, query, (row) => row)).toEqual(expected);
  });
});
