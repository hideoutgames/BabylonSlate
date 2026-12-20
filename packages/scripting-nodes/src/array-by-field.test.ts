import { describe, expect, it } from "vitest";
import {
  NODE_API_HANDWRITTEN,
  arrayOf,
  structRef,
  validateGraphs,
  type CodegenContext,
  type GraphNode,
  type GraphPin,
  type LogicGraph,
  type PinType,
  type StructField,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

const registry = createDefaultNodeRegistry();

/** A Structure's fields as a node copies them: ids that differ from the names the game reads. */
const FIELDS: StructField[] = [
  { id: "f-name", name: "Name", typeId: "string" },
  { id: "f-score", name: "Score", typeId: "int" },
  { id: "f-speed", name: "Speed", typeId: "float" },
  { id: "f-alive", name: "Alive", typeId: "bool" },
  { id: "f-rank", name: "Rank", typeId: "enum", typeClassId: "rank" },
  { id: "f-tag", name: "Team", typeId: "tag" },
  { id: "f-spot", name: "Spot", typeId: "vec3" },
  { id: "f-inner", name: "Inner", typeId: "struct", typeClassId: "inner" },
  { id: "f-owner", name: "Owner", typeId: "object", typeClassId: "Actor" },
  { id: "f-list", name: "List", typeId: "int", container: "array" },
  { id: "f-map", name: "Lookup", typeId: "int", container: "map", keyTypeId: "string" },
];
/** The Rank Enum's members in member order, which is not their names' order. */
const RANK_MEMBERS = ["Gold", "Bronze", "Silver"];

const properties = (fieldId: string, extra: Record<string, unknown> = {}) =>
  ({ structGuid: "player", fields: FIELDS, fieldId, enumMembers: RANK_MEMBERS, ...extra });

/** Runs one node's generated code with literal inputs; `variable` is what its Target Array reference holds. */
function run(typeId: string, props: Record<string, unknown>, inputs: Record<string, unknown>, variable?: { value: unknown[] }) {
  const def = registry.get(typeId)!;
  const pins = def.pins(props).map((entry): GraphPin =>
    entry.id === "item" ? { ...entry, type: structRef("player") } : entry);
  const hoisted = new Set<string>();
  const emits: string[] = [];
  const ctx = {
    graph: { id: "g", kind: "event", nodes: [], edges: [] },
    node: { id: "n", typeId, position: { x: 0, y: 0 }, pins, properties: props },
    indent: "",
    // Inputs are the very values given, so a test can tell identity from equal values.
    input: (pinId: string) => `ctx.inputs[${JSON.stringify(pinId)}]`,
    reference: () => "ctx.variable",
    isWired: () => true,
    output: (pinId: string) => `out_${pinId}`,
    emit: (line: string) => emits.push(line),
    hoist: (line: string) => hoisted.add(line),
    requestAsync: () => {},
  } as unknown as CodegenContext;
  const pure = def.codegen(ctx) as Record<string, string> | undefined;
  const outs = pins.filter((entry) => entry.direction === "out" && entry.type.kind !== "exec").map((entry) => entry.id);
  const body = [...hoisted, ...outs.map((out) => `let out_${out};`), ...emits,
    `return { ${outs.map((out) => `${out}: ${pure?.[out] ?? `out_${out}`}`).join(", ")} };`].join("\n");
  const reference = variable && { get: () => variable.value, set: (value: unknown[]) => { variable.value = value; } };
  return (new Function("ctx", body) as (ctx: unknown) => Record<string, unknown>)({ variable: reference, inputs });
}

/** Sorts `items` by the field `fieldId` names; the variable's array afterwards. */
function sortBy(fieldId: string, items: unknown[], descending = false, extra: Record<string, unknown> = {}): unknown[] {
  const variable = { value: items };
  run("array.sortByField", properties(fieldId, extra), { descending }, variable);
  return variable.value;
}

const names = (items: unknown[]) => items.map((item) => (item as { Name: string }).Name);

describe("Sort Array By Field", () => {
  it.each([
    ["f-score", [{ Name: "a", Score: 3 }, { Name: "b", Score: -1 }, { Name: "c", Score: 2 }], ["b", "c", "a"]],
    ["f-speed", [{ Name: "a", Speed: 0.5 }, { Name: "b", Speed: 0.25 }, { Name: "c", Speed: 1.5 }], ["b", "a", "c"]],
    // Text compares as Sort Array compares it: by code unit, so capitals come first.
    ["f-name", [{ Name: "b" }, { Name: "C" }, { Name: "a" }], ["C", "a", "b"]],
    ["f-alive", [{ Name: "a", Alive: true }, { Name: "b", Alive: false }], ["b", "a"]],
    // Enum values go by member order (Gold, Bronze, Silver), not by name; a value no member has goes first.
    ["f-rank", [{ Name: "a", Rank: "Silver" }, { Name: "b", Rank: "Gold" }, { Name: "c", Rank: "Bronze" }, { Name: "d", Rank: "Gone" }], ["d", "b", "c", "a"]],
    ["f-tag", [{ Name: "a", Team: "t2" }, { Name: "b", Team: "t1" }], ["b", "a"]],
    // An item without the field (made before the field was added) reads its type's default.
    ["f-score", [{ Name: "a", Score: 1 }, { Name: "b" }, { Name: "c", Score: -2 }], ["c", "b", "a"]],
  ] as const)("orders by %s", (fieldId, items, expected) => {
    expect(names(sortBy(fieldId, [...items]))).toEqual(expected);
  });

  it("orders Descending the other way and keeps equal items in their order either way", () => {
    const items = [{ Name: "a", Score: 2 }, { Name: "b", Score: 1 }, { Name: "c", Score: 2 }, { Name: "d", Score: 1 }];
    expect(names(sortBy("f-score", [...items]))).toEqual(["b", "d", "a", "c"]);
    expect(names(sortBy("f-score", [...items], true))).toEqual(["a", "c", "b", "d"]);
  });

  it("leaves an empty array empty, and the array whose field it cannot order, picked none of or lost, in its order", () => {
    expect(sortBy("f-score", [])).toEqual([]);
    const items = [{ Name: "b", Spot: { x: 2, y: 0, z: 0 } }, { Name: "a", Spot: { x: 1, y: 0, z: 0 } }];
    expect(names(sortBy("f-spot", [...items]))).toEqual(["b", "a"]);
    expect(names(sortBy("", [...items]))).toEqual(["b", "a"]);
    expect(names(sortBy("f-deleted", [...items]))).toEqual(["b", "a"]);
  });

  it("reads the field by the name it has now: a renamed field keeps its id", () => {
    const renamed = FIELDS.map((field) => field.id === "f-score" ? { ...field, name: "Points" } : field);
    const items = [{ Name: "a", Points: 2 }, { Name: "b", Points: 1 }];
    expect(names(sortBy("f-score", items, false, { fields: renamed }))).toEqual(["b", "a"]);
  });

  it("copies the variable's array first when something else holds it, so that keeps its order", () => {
    const items = [{ Name: "b", Score: 2 }, { Name: "a", Score: 1 }];
    const variable = { value: items };
    run("array.sortByField", properties("f-score"), { descending: false }, variable);
    expect(names(variable.value)).toEqual(["a", "b"]);
    expect(names(items)).toEqual(["b", "a"]);
  });
});

describe("Find Array Item By Field", () => {
  const players = [
    { Name: "a", Score: 3, Alive: true, Rank: "Gold", Spot: { x: 1, y: 2, z: 3 }, Inner: { Hp: 5 }, Owner: null },
    { Name: "b", Score: 7, Alive: false, Rank: "Silver", Spot: { x: 0, y: 0, z: 0 }, Inner: { Hp: 9 }, Owner: null },
    { Name: "c", Score: 7, Alive: true, Rank: "Bronze", Spot: { x: 4, y: 4, z: 4 }, Inner: { Hp: 1 }, Owner: null },
  ];
  const find = (fieldId: string, value: unknown, array: unknown[] = players) =>
    run("array.findByField", properties(fieldId), { array, value });

  it.each([
    ["f-name", "c", 2],
    ["f-score", 7, 1],
    ["f-alive", false, 1],
    ["f-rank", "Bronze", 2],
    // Vectors and Structures equal by value, as Find Array Item compares them.
    ["f-spot", { x: 4, y: 4, z: 4 }, 2],
    ["f-inner", { Hp: 9 }, 1],
  ] as const)("finds the first item whose %s is %j", (fieldId, value, index) => {
    expect(find(fieldId, value)).toEqual({ item: players[index], index, found: true });
  });

  it("finds an object reference by identity, not an equal-looking object", () => {
    const owner = { name: "hero" };
    const array = [{ Name: "a", Owner: { name: "hero" } }, { Name: "b", Owner: owner }];
    const result = find("f-owner", owner, array);
    expect(result.index).toBe(1);
    expect(result.item).toBe(array[1]);
    expect(find("f-owner", { name: "nobody" }, array).found).toBe(false);
  });

  it("finds nothing in an empty array, for a value no item has, and with no field it can compare", () => {
    // Item reads its Structure's empty value, as Get Array Item past the end does.
    const none = { item: {}, index: -1, found: false };
    expect(find("f-score", 7, [])).toEqual(none);
    expect(find("f-score", 100)).toEqual(none);
    expect(find("f-spot", { x: 9, y: 9, z: 9 })).toEqual(none);
    expect(find("", 7)).toEqual(none);
    expect(find("f-deleted", 7)).toEqual(none);
    expect(find("f-list", [1])).toEqual(none);
  });

  it("types Value as the picked field and follows its type; an unpicked or lost field types it with nothing", () => {
    const value = (props: Record<string, unknown>) => registry.get("array.findByField")!.pins(props).find((entry) => entry.id === "value")!.type;
    expect(value(properties("f-score"))).toEqual({ kind: "int" });
    expect(value(properties("f-rank"))).toEqual({ kind: "enumRef", guid: "rank" });
    const retyped = FIELDS.map((field) => field.id === "f-score" ? { ...field, typeId: "string" } : field);
    expect(value(properties("f-score", { fields: retyped }))).toEqual({ kind: "string" });
    expect(value(properties("")).kind).toBe("resolvingWildcard");
    expect(value(properties("f-deleted")).kind).toBe("resolvingWildcard");
  });
});

describe("field node diagnostics", () => {
  const source = (type: PinType): GraphNode => ({
    id: "source", typeId: "test.source", position: { x: 0, y: 0 },
    pins: [{ id: "out", name: "Out", kind: "data", direction: "out", type }],
    properties: {},
  });
  const node = (id: string, typeId: string, props: Record<string, unknown>): GraphNode =>
    ({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(props), properties: props });
  const structs = {
    player: { name: "Player Stats", fields: FIELDS },
    other: { name: "Other", fields: [] },
  };
  /** Each field node diagnostic (code, severity, message) for `typeId` reading an Array of `item` with `props`. */
  const diagnostics = (typeId: string, item: PinType | undefined, props: Record<string, unknown>) => {
    const arrayPin = typeId === "array.sortByField" ? "target" : "array";
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        { id: "entry", typeId: "flow.entry", position: { x: 0, y: 0 }, pins: registry.get("flow.entry")!.pins({}), properties: {} },
        ...(item ? [source(arrayOf(item))] : []),
        node("use", typeId, { title: registry.get(typeId)!.title, ...props }),
        node("print", "debug.print", {}),
      ],
      edges: [
        // Sort runs from the entry; Find, a pure node, runs as Print reads its Index.
        ...(typeId === "array.sortByField"
          ? [{ id: "e0", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "use", targetPinId: "execIn" }]
          : [
            { id: "e0", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "print", targetPinId: "execIn" },
            { id: "e2", sourceNodeId: "use", sourcePinId: "index", targetNodeId: "print", targetPinId: "value" },
          ]),
        ...(item ? [{ id: "e1", sourceNodeId: "source", sourcePinId: "out", targetNodeId: "use", targetPinId: arrayPin }] : []),
      ],
    };
    return validateGraphs([graph], { assetGuid: "a", structs }, { registry })
      .filter((entry) => entry.code.startsWith("array.field_"))
      .map((entry) => [entry.code, entry.severity, entry.message]);
  };
  const player = structRef("player");

  it.each([
    ["array.sortByField", "Sort Array By Field"],
    ["array.findByField", "Find Array Item By Field"],
  ])("%s reports an Array of no Structure, no field, and a deleted field as errors", (typeId, title) => {
    const arrayName = typeId === "array.sortByField" ? "Target Array" : "Array";
    expect(diagnostics(typeId, { kind: "int" }, {})).toEqual([["array.field_not_structure", "error",
      `${title} needs an Array of a Structure, but ${arrayName} holds Int items. Connect an Array of a Structure, then pick one of its fields on the node.`]]);
    expect(diagnostics(typeId, player, properties(""))).toEqual([["array.field_not_picked", "error",
      `${title} has no field picked. Pick a field of Player Stats on the node.`]]);
    expect(diagnostics(typeId, player, properties("f-deleted"))).toEqual([["array.field_missing", "error",
      `${title}'s field is no longer in Player Stats. Pick another field on the node.`]]);
    expect(diagnostics(typeId, player, properties("f-score"))).toEqual([]);
    // Unwired, the Array's own missing input speaks for it.
    expect(diagnostics(typeId, undefined, properties(""))).toEqual([]);
  });

  it.each(["f-spot", "f-inner", "f-owner", "f-list", "f-map"])("Sort Array By Field cannot order by %s", (fieldId) => {
    const found = diagnostics("array.sortByField", player, properties(fieldId));
    expect(found).toHaveLength(1);
    expect(found[0]!.slice(0, 2)).toEqual(["array.field_not_sortable", "error"]);
    expect(found[0]![2]).toMatch(/^Sort Array By Field cannot order Player Stats items by .+\. Pick an Int, Float, String, Bool, Enum or Tag field\.$/);
  });

  it("names the field and its type when Sort Array By Field cannot order by it", () => {
    expect(diagnostics("array.sortByField", player, properties("f-spot"))[0]![2])
      .toBe("Sort Array By Field cannot order Player Stats items by Spot (Vector3). Pick an Int, Float, String, Bool, Enum or Tag field.");
  });

  it.each(["f-name", "f-score", "f-speed", "f-alive", "f-rank", "f-tag"])("Sort Array By Field orders by %s", (fieldId) => {
    expect(diagnostics("array.sortByField", player, properties(fieldId))).toEqual([]);
  });

  it("Find Array Item By Field compares every single value, but no Array or Map field", () => {
    for (const fieldId of ["f-name", "f-score", "f-alive", "f-rank", "f-tag", "f-spot", "f-inner", "f-owner"]) {
      expect(diagnostics("array.findByField", player, properties(fieldId))).toEqual([]);
    }
    expect(diagnostics("array.findByField", player, properties("f-list"))).toEqual([["array.field_not_comparable", "error",
      "Find Array Item By Field cannot compare Player Stats items by List (Int Array): an Array or a Map field is no single value. Pick another field."]]);
    expect(diagnostics("array.findByField", player, properties("f-map")).map(([code]) => code)).toEqual(["array.field_not_comparable"]);
  });
});

describe("findArrayItemByField in Code", () => {
  const fn = NODE_API_HANDWRITTEN.find((entry) => entry.name === "findArrayItemByField")!;
  const call = new Function(`return ${fn.source};`)() as (ctx: unknown, array: unknown, field: string, value: unknown) => Record<string, unknown>;
  const owner = { classId: "Hero", variables: new Map() };
  const players = [
    { Name: "a", Score: 3, Spot: { x: 1, y: 2, z: 3 }, Inner: { Hp: 5, Bag: [1, 2] }, Owner: { classId: "Hero", variables: new Map() } },
    { Name: "b", Score: 7, Spot: { x: 4, y: 4, z: 4 }, Inner: { Hp: 9, Bag: [3] }, Owner: owner },
    { Name: "c", Score: 7, Spot: { x: 4, y: 4, z: 4 }, Inner: { Hp: 9, Bag: [3] }, Owner: null },
  ];

  it.each([
    ["Name", "c", 2],
    ["Score", 7, 1],
    // Vectors and Structures (an Array inside one included) by value, object references by identity: as the node finds them.
    ["Spot", { x: 4, y: 4, z: 4 }, 1],
    ["Inner", { Hp: 9, Bag: [3] }, 1],
    ["Owner", owner, 1],
  ] as const)("finds the first item whose field named %s equals %j, as the node does", (field, value, index) => {
    expect(call({}, players, field, value)).toEqual({ item: players[index], index, found: true });
    const fieldId = { Name: "f-name", Score: "f-score", Spot: "f-spot", Inner: "f-inner", Owner: "f-owner" }[field];
    expect(run("array.findByField", properties(fieldId), { array: players, value }).index).toBe(index);
  });

  it("finds nothing, with a null item, for no match, an equal-looking object reference, an empty array or no array", () => {
    const none = { item: null, index: -1, found: false };
    expect(call({}, players, "Score", 100)).toEqual(none);
    expect(call({}, players, "Owner", { classId: "Hero", variables: new Map() })).toEqual(none);
    expect(call({}, [], "Score", 7)).toEqual(none);
    expect(call({}, null, "Score", 7)).toEqual(none);
  });
});
