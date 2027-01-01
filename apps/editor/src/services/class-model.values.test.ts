import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  actorPropertyReferences, classHeaderMeta, createActor, createDefaultScene, normalizeScene, variableOverrideKey,
  type GraphClassMember, type SerializedActor, type SerializedComponent,
} from "@haptic/core";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { createInProcessRuntime } from "@haptic/runtime";
import { declaredClassMemberIds, remapClassMemberIds } from "@haptic/assets";
import { patchClassMember } from "../lib/class-members";
import { countMemberReferences } from "../lib/member-references";
import { classVariableValueRows, lineageVariables, valueTypeMismatchMessage } from "../lib/class-variable-value-rows";
import { classDefaultsDiagnostics, classVariableValueDiagnostics } from "../lib/class-variable-value-diagnostics";
import { savedCodeHeader } from "../testing/saved-code-header";
import { assetHeaderDependencyMetadata } from "../lib/asset-header-dependencies";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { pasteSceneActors } from "../lib/scene-actor-clipboard";
import { syncActorComponentsFromPrefab } from "../lib/prefab-instance-sync";
import {
  beginPlay, callFn, chain, compileDocs, fnGraph, fnMember, getVar, link, node, play, runLogs, say, sayIn, setVar, wire, type ClassDoc,
} from "../testing/class-model-kit";

const FLOAT = { kind: "float" } as const;
const EDITORS: Parameters<typeof classVariableValueRows>[0]["editors"] = {
  schemas: { enums: {}, structs: {} }, enumMembers: {}, assetEntries: [], classEntries: [], onPick: () => undefined,
};
const HEALTH: GraphClassMember = { id: "var-health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 };

/** Base declares Health (100); its Begin Play logs Health. */
function base(members: GraphClassMember[] = [HEALTH]): ClassDoc {
  const begin = beginPlay("b-begin");
  const get = getVar("b-get", members[0]!, "Base");
  const show = say("b-show", "health", [["v", FLOAT]]);
  return { name: "Base", parent: "Actor", graph: {
    nodes: [begin, get, show], edges: [...chain(begin, show), link(get, members[0]!.name, show, sayIn("v"))], members,
  } };
}
/** Child : Base: only `classDefaults` when given (which compile to a script of their own), else a Tick of its own. */
const child = (classDefaults?: Record<string, unknown>): ClassDoc =>
  ({ name: "Child", parent: "Base", graph: { nodes: classDefaults ? [] : [node("c-tick", "flow.event.tick")], edges: [], ...(classDefaults ? { classDefaults } : {}) } });
const renamed = (doc: ClassDoc, name: string): ClassDoc =>
  ({ ...doc, graph: patchClassMember(doc.graph, HEALTH.id, { name }, doc.name) });

/** Plays the Classes with `actors` placed, returning the Kit lines. */
async function logs(docs: readonly ClassDoc[], actors: SerializedActor[]): Promise<string[]> {
  const session = await play(compileDocs(docs), actors);
  try {
    await session.tick(1);
    return session.logs();
  } finally {
    session.stop();
  }
}

describe("a Class without events of its own", () => {
  const LOOT: GraphClassMember = { id: "var-loot", kind: "variable", name: "Loot", typeId: "string", defaultValue: "gold" };
  const bare = (name: string, parent: string, members?: GraphClassMember[]): ClassDoc => ({ name, parent, graph: { nodes: [], edges: [], ...(members ? { members } : {}) } });

  it("runs its parent's events, placed and spawned, and holds its own variables", async () => {
    const begin = beginPlay("begin"), show = node("show", "debug.executeScript", { inputs: [], outputs: [], body: `
      const loot = (object) => object ? object.classId + " " + object.getVariable("$Loot") : "none";
      const placed = [...ctx.self.world.getActors()].filter((actor) => actor !== ctx.self).map(loot);
      ctx.log("log", "Kit", [...placed, loot(ctx.spawnActor("Goblin", { x: 0, y: 0, z: 0 })), loot(ctx.createObject("Potion"))].join(", "));` });
    const docs = [
      base(), bare("Marker", "Base"), bare("Goblin", "Base", [LOOT]), bare("Item", "Object", [LOOT]), bare("Potion", "Item"),
      { name: "Reader", parent: "Actor", graph: { nodes: [begin, show], edges: chain(begin, show) } },
    ];
    expect(await logs(docs, [
      createActor("a0", "Marker", { classId: "Marker" }), createActor("a1", "Goblin", { classId: "Goblin", variables: { [LOOT.id]: "gems" } }),
      createActor("a2", "Reader", { classId: "Reader" }),
    ])).toEqual(["health=[100]", "health=[100]", "health=[100]", "Marker undefined, Goblin gems, Goblin gold, Potion gold"]);
  });
});

describe("Class variable values by member id", () => {
  it("rename a parent variable: a value on a placed child actor survives", async () => {
    const placed = createActor("a0", "Hero 1", { classId: "Child", variables: { [HEALTH.id]: 50 } });
    expect(await logs([base(), child()], [placed])).toEqual(["health=[50]"]);
    expect(await logs([renamed(base(), "Vitality"), child()], [placed])).toEqual(["health=[50]"]);
  });

  it("a child Class default of an inherited variable is used and survives a rename; a placed value wins over it", async () => {
    const plain = createActor("a0", "Hero 1", { classId: "Child" });
    expect(await logs([base(), child({ [HEALTH.id]: 75 })], [plain])).toEqual(["health=[75]"]);
    expect(await logs([renamed(base(), "Vitality"), child({ [HEALTH.id]: 75 })], [plain])).toEqual(["health=[75]"]);
    const own = createActor("a0", "Hero 1", { classId: "Child", variables: { [HEALTH.id]: 5 } });
    expect(await logs([base(), child({ [HEALTH.id]: 75 })], [own])).toEqual(["health=[5]"]);
  });

  it("a value its variable's type no longer takes leaves the default, and Details flags it", async () => {
    const placed = createActor("a0", "Hero 1", { classId: "Base", variables: { [HEALTH.id]: "lots" } });
    expect(await logs([base()], [placed])).toEqual(["health=[100]"]);
    const rows = classVariableValueRows({
      idPrefix: "a0", ownerLabel: "Hero 1", className: "Base",
      variables: lineageVariables("Base", { Base: base().graph }, () => null),
      stored: placed.variables, showAll: false, update: () => undefined, editors: EDITORS,
    });
    expect(rows.map((row) => [row.label, row.error])).toEqual([
      ["Health", 'Hero 1\'s Health value "lots" is not a Float any more, so the game uses the variable\'s default. Set the value again.'],
    ]);
  });

  it.each([
    [{ typeId: "int" }, 2.5, "Actor 2's Score value 2.5 is not an Int any more"],
    [{ typeId: "bool" }, "yes", 'Actor 2\'s Score value "yes" is not a Bool any more'],
    [{ typeId: "float", container: "array" }, 4, "Actor 2's Score value 4 is not a Float Array any more"],
    [{ typeId: "enum", typeClassId: "mood" }, 1, "Actor 2's Score value 1 is not an Enum any more"],
    [{ typeId: "enum", typeClassId: "mood", schemas: { enums: { mood: { name: "Mood", members: [] } }, structs: {} } }, 1, "Actor 2's Score value 1 is not a Mood any more"],
  ] as const)("names a mismatched value's type as the editor does: %o", (type, value, start) => {
    const { schemas, ...variable } = type as typeof type & { schemas?: Parameters<typeof valueTypeMismatchMessage>[3] };
    expect(valueTypeMismatchMessage("Actor 2", { name: "Score", ...variable }, value, schemas))
      .toBe(`${start}, so the game uses the variable's default. Set the value again.`);
  });

  it("names a mismatched Enum value's Enum in the Inspector's rows when the schemas are given", () => {
    const mood = { id: "var-mood", name: "Mood", typeId: "enum", typeClassId: "mood-guid", classId: "Base" } as const;
    const rows = (schemas = EDITORS.schemas) => classVariableValueRows({
      idPrefix: "a0", ownerLabel: "Hero 1", className: "Base", variables: [mood], stored: { "var-mood": 3 }, showAll: false,
      update: () => undefined, editors: { ...EDITORS, schemas },
    }).map((row) => row.error);
    expect(rows({ enums: { "mood-guid": { name: "Feeling", members: [] } }, structs: {} }))
      .toEqual(["Hero 1's Mood value 3 is not a Feeling any more, so the game uses the variable's default. Set the value again."]);
    expect(rows()).toEqual(["Hero 1's Mood value 3 is not an Enum any more, so the game uses the variable's default. Set the value again."]);
  });

  it("a placed actor's Array, Map and Object values reach Play, an Object value as the actor it names", async () => {
    const members: GraphClassMember[] = [
      { id: "var-scores", kind: "variable", name: "Scores", typeId: "int", container: "array", defaultValue: [1] },
      { id: "var-ammo", kind: "variable", name: "Ammo", typeId: "int", container: "map", keyTypeId: "string", defaultValue: [] },
      { id: "var-target", kind: "variable", name: "Target", typeId: "object", typeClassId: "Actor" },
    ];
    const begin = beginPlay("b-begin");
    const gets = members.map((member) => getVar(`get-${member.id}`, member, "Holder"));
    const show = node("b-show", "debug.executeScript", {
      inputs: [
        { name: "scores", type: { kind: "array", element: { kind: "int" } } },
        { name: "ammo", type: { kind: "map", key: { kind: "string" }, value: { kind: "int" } } },
        { name: "target", type: { kind: "objectRef", classId: "Actor" } },
      ],
      outputs: [],
      body: 'ctx.log("log", "Kit", JSON.stringify([scores, [...ammo], target ? target.getVariable("name") : null]));',
    });
    const holder: ClassDoc = { name: "Holder", parent: "Actor", graph: {
      nodes: [begin, ...gets, show], members,
      edges: [...chain(begin, show), ...["scores", "ammo", "target"].map((input, index) => link(gets[index]!, members[index]!.name, show, sayIn(input)))],
    } };
    const placed = createActor("a0", "Hero 1", { classId: "Holder", variables: {
      "var-scores": [4, 5], "var-ammo": [{ key: "bow", value: 3 }], "var-target": { $sceneValue: "reference", actorId: "a1" },
    } });
    expect(await logs([holder], [placed, createActor("a1", "Gate", { classId: "Actor" }), createActor("a2", "Hero 2", { classId: "Holder" })]))
      .toEqual(['[[4,5],[["bow",3]],"Gate"]', "[[1],[],null]"]);
  });

  it.each([false, true])("Make Structure's unconnected Map input is the Map its field's default says (with a script in the graph: %s)", async (scripted) => {
    const fields = [
      { id: "f-bag", name: "Bag", typeId: "int", container: "map", keyTypeId: "string", defaultValue: [{ key: "a", value: 1 }] },
      { id: "f-list", name: "List", typeId: "int", container: "array", defaultValue: [2, 3] },
    ];
    const structs = { rec: { guid: "rec", name: "Rec", fields } } as never, made: GraphClassMember = { id: "v-made", kind: "variable", name: "Made", typeId: "struct", typeClassId: "rec" };
    const begin = beginPlay("b-begin"), make = node("make", "struct.make", { structGuid: "rec", fields }), set = setVar("set", made, "Holder"), script = scripted ? [say("s", "ran")] : [];
    const holder: ClassDoc = { name: "Holder", parent: "Actor", graph: { members: [made], nodes: [begin, make, set, ...script], edges: [...chain(begin, set, ...script), wire("make", "out", "set", "value")] } };
    const tick = node("tick", "flow.event.tick"), find = node("find", "actor.getOfClass", { "default:classId": "Holder" }), get = getVar("get", made, "Holder", { implicitSelf: false });
    const show = node("show", "debug.executeScript", {
      inputs: [{ name: "made", type: { kind: "structRef", guid: "rec" } }], outputs: [], body: 'ctx.log("log", "Kit", JSON.stringify([made.Bag instanceof Map && [...made.Bag], made.List]));',
    });
    const reader: ClassDoc = { name: "Reader", parent: "Actor", graph: {
      members: [], nodes: [tick, find, get, show], edges: [...chain(tick, show), wire("find", "out", "get", "target"), wire("get", "value", "show", sayIn("made"))],
    } };
    expect((await runLogs([holder, reader], ["Holder", "Reader"], 1, { structs })).filter((line) => line !== "ran")).toEqual(['[[["a",1]],[2,3]]']);
  });

  it("a value for a variable that is gone is kept on save, shown with Remove Value, and ignored by the game", async () => {
    const placed = createActor("a0", "Hero 1", { classId: "Base", variables: { "var-gone": 3, [HEALTH.id]: 40 } });
    const saved = normalizeScene(JSON.parse(JSON.stringify({ ...createDefaultScene(), actors: [placed] })));
    expect(saved.actors[0]!.variables).toEqual({ "var-gone": 3, [HEALTH.id]: 40 });
    expect(await logs([base()], [saved.actors[0]!])).toEqual(["health=[40]"]);
    const removed: Array<[string, unknown]> = [];
    const rows = classVariableValueRows({
      idPrefix: "a0", ownerLabel: "Hero 1", className: "Base",
      variables: lineageVariables("Base", { Base: base().graph }, () => null),
      stored: placed.variables, showAll: false, update: (id, value) => removed.push([id, value]), editors: EDITORS,
    });
    expect(rows.map((row) => [row.label, row.error ?? null])).toEqual([
      ["Health", null],
      ["Unknown Variable", "Base no longer has the variable this value was for. Remove the value."],
    ]);
  });

  it("delete a variable: the dialog counts placed values and Class Defaults", () => {
    const scene = { ...createDefaultScene(), actors: [
      createActor("a0", "Hero 1", { classId: "Child", variables: { [HEALTH.id]: 50 } }),
      createActor("a1", "Hero 2", { classId: "Child" }),
    ] };
    const result = countMemberReferences(
      [{ kind: "variable", classId: "Base", variableId: HEALTH.id }],
      [
        { assetGuid: "base", assetName: "Base", isThisAsset: true, selfClassId: "Base", content: base().graph },
        { assetGuid: "child", assetName: "Child", isThisAsset: false, selfClassId: "Child", content: child({ [HEALTH.id]: 75 }).graph },
        { assetGuid: "scene", assetName: "Arena", isThisAsset: false, content: scene },
      ],
      { parentOf: (id) => (id === "Child" ? "Base" : null) },
    );
    expect(result.byAsset.map((entry) => [entry.assetName, entry.count])).toEqual([["Base", 1], ["Arena", 1], ["Child", 1]]);
  });

  it("Duplicate Class: the original's placed values keep pointing at the original, the copy's instances use the copy's ids", async () => {
    const original = base();
    const ids = new Map(declaredClassMemberIds(original.graph).map((id) => [id, `copy-${id}`]));
    const copy: ClassDoc = { name: "BaseCopy", parent: "Actor", graph: remapClassMemberIds(original.graph, ids, { from: "Base", to: "BaseCopy" }) };
    expect(copy.graph.members?.[0]?.id).toBe("copy-var-health");
    const placedOriginal = createActor("a0", "Hero", { classId: "Base", variables: { [HEALTH.id]: 50 } });
    const placedCopy = createActor("a1", "Hero Copy", { classId: "BaseCopy", variables: { "copy-var-health": 60 } });
    expect(await logs([original, copy], [placedOriginal])).toEqual(["health=[50]"]);
    expect(await logs([original, copy], [placedCopy])).toEqual(["health=[60]"]);
  });

  it("Duplicate Class: the copy's own Switcher entries of itself follow its new ids; entries of other Classes keep theirs", () => {
    // A Switcher Class (Menu) whose Prefab Root lists itself (a nested menu) and Base, each started with a value.
    const menu = { nodes: [], edges: [], members: [{ id: "var-depth", kind: "variable" as const, name: "Depth", typeId: "int", defaultValue: 0 }],
      actorDefaults: { properties: { sceneLayerActors: [
        { classId: "Menu", defaults: {}, variables: { "var-depth": 1 } },
        { classId: "Base", defaults: {}, variables: { [HEALTH.id]: 5 } },
      ] } } };
    const ids = new Map(declaredClassMemberIds(menu).map((id) => [id, `copy-${id}`]));
    const copy = remapClassMemberIds(menu, ids, { from: "Menu", to: "MenuCopy" });
    expect(copy.actorDefaults.properties.sceneLayerActors).toEqual([
      { classId: "MenuCopy", defaults: {}, variables: { "copy-var-depth": 1 } },
      { classId: "Base", defaults: {}, variables: { [HEALTH.id]: 5 } },
    ]);
  });

  it("Copy and Paste of an actor between Scenes keeps its values by member id", () => {
    const placed = createActor("a0", "Hero 1", { classId: "Base", variables: { [HEALTH.id]: 50 } });
    const target = { ...createDefaultScene(), actors: [createActor("a0", "Other", { classId: "Actor" })] };
    const [pasted] = pasteSceneActors(target, [placed]);
    expect(pasted!.id).not.toBe("a0");
    expect(pasted!.variables).toEqual({ [HEALTH.id]: 50 });
  });

  it("prefab instance sync: a component's own value survives its Class's template change, the others follow it", () => {
    const row = (variables: Record<string, unknown>, extra: Partial<SerializedComponent> = {}): SerializedComponent =>
      ({ id: "comp", classId: "Gauge", properties: {}, variables, parentId: null, ...extra });
    const template = [row({ [HEALTH.id]: 2 })];
    const syncedActor = syncActorComponentsFromPrefab;
    const actorWith = (component: SerializedComponent): SerializedActor =>
      createActor("a0", "Hero", { classId: "Hero", components: [{ ...component, id: "inst", sourceId: "comp" }] });
    const overridden = syncedActor(actorWith(row({ [HEALTH.id]: 5 }, { overrideKeys: [variableOverrideKey(HEALTH.id)] })), template);
    const following = syncedActor(actorWith(row({ [HEALTH.id]: 1 })), template);
    expect(overridden[0]!.variables).toEqual({ [HEALTH.id]: 5 });
    expect(following[0]!.variables).toEqual({ [HEALTH.id]: 2 });
  });

  it("Play and export of a closed Scene read a placed asset value by member id", () => {
    const texture: GraphClassMember = { id: "var-skin", kind: "variable", name: "Skin", typeId: "asset", typeClassId: "Texture", defaultValue: null };
    const scene = { ...createDefaultScene(), actors: [createActor("a0", "Hero", { classId: "Base", variables: { "var-skin": "tex-guid" } })] };
    const references = actorPropertyReferences(scene, (classId) => (classId === "Base" ? { members: [texture] } : null));
    expect(references.assetGuids).toEqual(["tex-guid"]);
  });
});

describe("Call Parent Function: a plain Call of the same function inside its override", () => {
  it("runs the override itself again until the call stack gives out, which Play reports, and the caller goes on", async () => {
    const describeFn = fnMember("fn-describe", "Describe", [], { overridable: true });
    const root = fnGraph(describeFn, [], [], true);
    const override = fnMember("c-describe", "Describe", [], { overrides: { classId: "Base", memberId: describeFn.id } });
    const body = fnGraph(override);
    const again = callFn("c-again", describeFn, "Base");
    body.nodes.push(again);
    body.edges.push(...chain(body.input, again, body.output));
    const begin = beginPlay("b-begin");
    const call = callFn("b-call", describeFn, "Base");
    const after = say("b-after", "after");
    const docs: ClassDoc[] = [
      { name: "Base", parent: "Actor", graph: { nodes: [begin, call, after], edges: chain(begin, call, after), members: [describeFn], functionGraphs: { [describeFn.id]: { nodes: root.nodes, edges: root.edges } } } },
      { name: "Child", parent: "Base", graph: { nodes: [], edges: [], members: [override], functionGraphs: { [override.id]: { nodes: body.nodes, edges: body.edges } } } },
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playSceneGuid: "scene",
      playScene: { ...createDefaultScene(), actors: [createActor("a0", "Child", { classId: "Child" })] },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts(compileDocs(docs));
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      // The JavaScript call stack gives out; Play reports it and the caller's event goes on after the Call.
      expect(commands.flatMap((command) => command.type === "diagnostic" ? [`${command.code}: ${command.message}`] : []))
        .toEqual(["runtime.uncaught: Maximum call stack size exceeded"]);
      expect(commands.flatMap((command) => command.type === "log" && command.category === "Kit" ? [command.message] : [])).toEqual(["after"]);
    } finally {
      runtime.stop();
    }
  });
});

describe("Class variable values: Details, headers and Compiler Results", () => {
  it("a placed actor's Details lists every variable of its lineage, and a value equal to the default is not stored", () => {
    const writes: Array<[string, unknown]> = [];
    const rows = classVariableValueRows({
      idPrefix: "a0", ownerLabel: "Hero 1", className: "Child",
      variables: lineageVariables("Child", { Base: base().graph, Child: child({ [HEALTH.id]: 75 }).graph }, (id) => (id === "Child" ? "Base" : null)),
      stored: undefined, showAll: true, update: (id, value) => writes.push([id, value]), editors: EDITORS,
    });
    expect(rows.map((row) => [row.label, "value" in row ? row.value : null, "defaultValue" in row ? row.defaultValue : null])).toEqual([["Health", 75, 75]]);
    const health = rows[0]! as { onChange: (value: unknown) => void };
    health.onChange(40);
    health.onChange(75);
    expect(writes).toEqual([[HEALTH.id, 40], [HEALTH.id, undefined]]);
  });

  it("a closed Class's header carries its Class Defaults, so a grandchild's rows start at them", () => {
    const header = classGraphFromHeaderPayload(classHeaderMeta(child({ [HEALTH.id]: 75 }).graph) as unknown as Record<string, unknown>);
    expect(header.classDefaults).toEqual({ [HEALTH.id]: 75 });
    const graphs = { Base: base().graph, Child: header, Leaf: { nodes: [], edges: [] } };
    const parentOf = (id: string) => ({ Leaf: "Child", Child: "Base" } as Record<string, string>)[id] ?? null;
    expect(lineageVariables("Child", graphs, parentOf).map((variable) => [variable.name, variable.defaultValue])).toEqual([["Health", 75]]);
  });

  it.each([
    ["a graph Class", () => Promise.resolve(classHeaderMeta({ members: [
      { id: "var-speed", kind: "variable", name: "Speed", typeId: "float", defaultValue: 600 },
      { id: "var-offset", kind: "variable", name: "Offset", typeId: "vec3", defaultValue: { x: 10, y: 20, z: 30 } },
    ] })), "var-offset"],
    ["a Code class", async () => (await savedCodeHeader({ source: "export default class Base extends Actor {\n  speed = 600;\n  offset = { x: 10, y: 20, z: 30 };\n}\n" }, "Actor", [], "Base")).meta, "code:offset"],
  ] as const)("the rows of %s that is saved and closed start at its variables' defaults, and editing one axis keeps the others", async (_label, header, offsetId) => {
    const saved = classGraphFromHeaderPayload(JSON.parse(JSON.stringify(await header())) as Record<string, unknown>);
    const writes: Array<[string, unknown]> = [];
    const rows = classVariableValueRows({
      idPrefix: "a0", ownerLabel: "Hero 1", className: "Base", editors: EDITORS,
      variables: lineageVariables("Base", { Base: saved }, () => null),
      stored: undefined, showAll: true, update: (id, value) => writes.push([id, value]),
    });
    expect(rows.map((row) => [row.label, row.value])).toEqual([["Speed", 600], ["Offset", [10, 20, 30]]]);
    (rows[1] as { onChange: (value: unknown) => void }).onChange([15, 20, 30]);
    expect(writes).toEqual([[offsetId, { x: 15, y: 20, z: 30 }]]);
  });

  it("a Code field's Enum and Structure defaults show by the members and fields they name", async () => {
    const mood = { id: "m-calm", name: "Calm", value: 0 }, angry = { id: "m-angry", name: "Angry", value: 1 };
    const fields = [{ id: "f-speed", name: "Speed", typeId: "float", defaultValue: 1 }];
    const assets = [
      { path: "assets/Mood.enum.hasset", header: { type: "Enum", name: "Mood", guid: "mood", payload: { members: [mood, angry] } } },
      { path: "assets/Stats.structure.hasset", header: { type: "Structure", name: "Stats", guid: "stats", payload: { fields } } },
    ];
    const source = "export default class Base extends Actor {\n  mood: Mood = \"Angry\";\n  stats: Stats = { Speed: 9 };\n}\n";
    const { meta } = await savedCodeHeader({ source }, "Actor", assets, "Base");
    const rows = classVariableValueRows({
      idPrefix: "a0", ownerLabel: "Hero 1", className: "Base",
      editors: { ...EDITORS, enumMembers: { mood: [mood, angry] },
        schemas: { enums: { mood: { name: "Mood", members: [mood, angry] } }, structs: { stats: { name: "Stats", fields } } } },
      variables: lineageVariables("Base", { Base: classGraphFromHeaderPayload(meta as unknown as Record<string, unknown>) }, () => null),
      stored: undefined, showAll: true, update: () => undefined,
    });
    expect(rows.map((row) => [row.label, row.value, row.error])).toEqual([["Mood", "m-angry", undefined], ["Stats Speed", 9, undefined]]);
  });

  it("a Scene with an object of a closed Class depends on the Class, not on the defaults its header carries", async () => {
    const asset = (type: string, guid: string, name: string, payload: unknown) => ({
      rootId: "project", path: `assets/${name}.hasset`,
      header: { guid, type, name, parentClass: "Actor", payload, dependencies: [], requiredDependencies: [] },
    }) as never;
    const hero = classHeaderMeta({ members: [
      { id: "v-icon", kind: "variable", name: "Icon", typeId: "asset", typeClassId: "Texture", defaultValue: "tex-default" },
      { id: "v-skin", kind: "variable", name: "Skin", typeId: "asset", typeClassId: "Texture", defaultValue: "tex-spawn", exposeOnSpawn: true },
    ] });
    // A Code field's text is a plain value, whatever its annotation.
    const kit = (await savedCodeHeader({ source: "export default class Kit extends Actor {\n  icon: Texture = \"Not An Asset\";\n}\n" }, "Actor", [], "Kit")).meta;
    const scene = { actors: [
      { id: "a", name: "A", classId: "Hero", properties: {}, components: [] },
      { id: "b", name: "B", classId: "Kit", properties: {}, components: [] },
    ] };
    const { dependencies, requiredDependencies } = assetHeaderDependencyMetadata("Scene", scene, [asset("Class", "hero-guid", "Hero", hero), asset("Code", "kit-guid", "Kit", kit)]);
    expect(dependencies).toEqual(["hero-guid", "kit-guid", "tex-spawn"]);
    expect(requiredDependencies).toEqual(["hero-guid", "kit-guid", "tex-spawn"]);
  });

  it("Compiler Results warn about a placed value and a Class Default naming an entry their Data Tree no longer has", () => {
    const weapon = { id: "var-weapon", kind: "variable" as const, name: "Weapon", typeId: "struct", typeClassId: "engine:DataTreeEntry" };
    const gone = { Tree: "items", Entry: "Sword", EntryId: "gone" };
    const graphs = { Base: { nodes: [], edges: [], members: [weapon] }, Child: { nodes: [], edges: [], classDefaults: { [weapon.id]: gone } } };
    const parentOf = (id: string) => (id === "Child" ? "Base" : null);
    const schemas = mergeEngineTypeSchemas({ dataEntryPaths: { items: { name: "Items", paths: { "e-sword": "Blade" } } } });
    const anchor = { assetGuid: "assets/Arena.scene.hasset", graphId: "scene:Arena" };
    const actors = [createActor("a0", "Hero 1", { classId: "Child", variables: { [weapon.id]: gone } }),
      createActor("a1", "Hero 2", { classId: "Child", variables: { [weapon.id]: { ...gone, EntryId: "e-sword" } } })];
    expect(classVariableValueDiagnostics(actors, { graphs, parentOf, schemas }, anchor).map((d) => [d.severity, d.code, d.message, d.actorId]))
      .toEqual([["warning", "data.missing_entry", "Hero 1's Weapon: 'Items' has no entry at 'Sword'. Choose an existing entry.", "a0"]]);
    expect(classDefaultsDiagnostics(graphs.Child, "Child", "Base", { graphs, parentOf, schemas }, anchor).map((d) => d.message))
      .toEqual(["Child's Weapon: 'Items' has no entry at 'Sword'. Choose an existing entry."]);
  });

  it("Compiler Results warn, by display names and cause first, about a value whose variable is gone or no longer takes it", () => {
    const graphs = { Base: base().graph, Child: child({ "var-gone": 1, [HEALTH.id]: "lots" }).graph };
    const parentOf = (id: string) => (id === "Child" ? "Base" : null);
    const anchor = { assetGuid: "assets/Arena.scene.hasset", graphId: "scene:Arena" };
    const actors = [createActor("a0", "Hero 1", { classId: "Child", variables: { "var-gone": 3, [HEALTH.id]: true } })];
    expect(classVariableValueDiagnostics(actors, { graphs, parentOf }, anchor).map((d) => [d.severity, d.code, d.message, d.actorId])).toEqual([
      ["warning", "member.missing_variable", "Hero 1 holds a value for a variable Child no longer has, so the game ignores it. Remove the value in the Inspector.", "a0"],
      ["warning", "member.value_type_mismatch", "Hero 1's Health value true is not a Float any more, so the game uses the variable's default. Set the value again.", "a0"],
    ]);
    // A Class is named by its asset's name, not its id.
    expect(classVariableValueDiagnostics(actors, { graphs, parentOf, classLabel: (id) => (id === "Child" ? "Child Card" : undefined) }, anchor)[0]!.message)
      .toBe("Hero 1 holds a value for a variable Child Card no longer has, so the game ignores it. Remove the value in the Inspector.");
    // An Actor Switcher entry's values are checked as a placed actor's are.
    const switcher = createActor("s0", "Menu", { classId: "SceneLayerActorSwitcher", properties: {
      sceneLayerActors: ["Child", { classId: "Child", defaults: {}, variables: { "var-gone": 3, [HEALTH.id]: "lots" } }] } });
    expect(classVariableValueDiagnostics([switcher], { graphs, parentOf }, anchor).map((d) => [d.code, d.message, d.actorId])).toEqual([
      ["member.missing_variable", "Menu's Actor 2 holds a value for a variable Child no longer has, so the game ignores it. Remove the value in the Inspector.", "s0"],
      ["member.value_type_mismatch", 'Menu\'s Actor 2\'s Health value "lots" is not a Float any more, so the game uses the variable\'s default. Set the value again.', "s0"],
    ]);
    expect(classDefaultsDiagnostics(graphs.Child, "Child", "Base", { graphs, parentOf }, anchor).map((d) => [d.code, d.message])).toEqual([
      ["member.missing_variable", "Child holds a value for a variable Base no longer has, so the game ignores it. Remove the value in the Inspector."],
      ["member.value_type_mismatch", 'Child\'s Health value "lots" is not a Float any more, so the game uses the variable\'s default. Set the value again.'],
    ]);
  });
});

describe("a Tag as text", () => {
  const tagRegistry = { tags: [{ id: 1, path: "Enemy", parentId: 0 }, { id: 2, path: "Enemy.Boss", parentId: 1 }], nextId: 3 };
  const variable = (id: string, name: string, more: Partial<GraphClassMember>) => ({ id, kind: "variable", name, ...more }) as GraphClassMember;

  it.each([
    ["Tag", variable("v", "Kind", { typeId: "tag", defaultValue: 2 }), "Enemy.Boss"],
    ["Tag set to None", variable("v", "Kind", { typeId: "tag", defaultValue: 0 }), "None"],
    ["Tag Array", variable("v", "Kinds", { typeId: "tag", container: "array", defaultValue: [2, 1] }), "[Enemy.Boss, Enemy]"],
    ["TagContainer", variable("v", "Kinds", { typeId: "struct", typeClassId: "engine:TagContainer", defaultValue: { Tags: [1, 2] } }), "{Tags: [Enemy, Enemy.Boss]}"],
    ["Map with Tag keys", variable("v", "Counts", { typeId: "int", container: "map", keyTypeId: "tag", defaultValue: [{ key: 2, value: 1 }, { key: 1, value: 2 }] }), "{Enemy.Boss: 1, Enemy: 2}"],
    ["Map with Tag values", variable("v", "Kinds", { typeId: "tag", container: "map", keyTypeId: "int", defaultValue: [{ key: 2, value: 1 }] }), "{2: Enemy}"],
    ["Map with keys the project no longer has", variable("v", "Counts", { typeId: "int", container: "map", keyTypeId: "tag", defaultValue: [{ key: 8, value: 1 }, { key: 9, value: 2 }] }), "{None: 1, 9: 2}"],
  ])("is its path in Print, Format String and Wildcard to String: a %s", async (_what, member, text) => {
    const begin = beginPlay(), read = getVar("read", member), format = node("format", "string.format", { "default:format": "is {kind}" }), any = node("any", "wildcard.to_string"), print = node("print", "debug.print");
    const show = say("show", "text", [["format", { kind: "string" }], ["any", { kind: "string" }]]);
    const doc: ClassDoc = { name: "Hero", parent: "Actor", graph: {
      nodes: [begin, read, format, any, show, print], members: [member],
      edges: [...chain(begin, show, print), wire("read", "value", "print", "value"), wire("read", "value", "format", "arg:kind"), wire("read", "value", "any", "in"), wire("format", "out", "show", sayIn("format")), wire("any", "out", "show", sayIn("any"))],
    } };
    const session = await play(compileDocs([doc], { tagRegistry }), [createActor("hero", "Hero", { classId: "Hero" })]);
    session.stop();
    expect(session.logs()).toEqual([`text=${JSON.stringify([`is ${text}`, text])}`]);
    expect(session.printed()).toEqual([text]);
  });

  const HELD = [
    variable("v-tag", "Kind", { typeId: "tag", defaultValue: 2 }), variable("v-list", "Kinds", { typeId: "tag", container: "array", defaultValue: [2, 0] }),
    variable("v-box", "Box", { typeId: "struct", typeClassId: "engine:TagContainer", defaultValue: { Tags: [1] } }),
    variable("v-map", "Counts", { typeId: "int", container: "map", keyTypeId: "tag", defaultValue: [{ key: 2, value: 1 }] }),
  ];
  const SHOWN = ["Enemy.Boss", "[Enemy.Boss, None]", "{Tags: [Enemy]}", "{Enemy.Boss: 1}"];

  it("is its path in the debugger's pins and variables", async () => {
    const begin = beginPlay(), sets = HELD.map((member) => setVar(`set-${member.id}`, member, "Hero")), reads = HELD.map((member) => getVar(`get-${member.id}`, member, "Hero"));
    const tick = node("tick", "flow.event.tick");
    const doc: ClassDoc = { name: "Hero", parent: "Actor", graph: {
      nodes: [begin, tick, ...sets, ...reads], members: HELD, edges: [...chain(tick, ...sets), ...reads.map((read, index) => wire(read.id, "value", sets[index]!.id, "value"))],
    } };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] }, onCommand: (command) => commands.push(command) });
    await runtime.loadScripts(compileDocs([doc], { tagRegistry, instrumentExecutionTrace: true }));
    await runtime.realizePlayWorld();
    runtime.start();
    runtime.applyDebugObserve({ kind: "class", classId: "Hero" }, "hero", tagRegistry.tags.map((tag) => [tag.id, tag.path] as const));
    runtime.tick();
    runtime.stop();
    const values = commands.flatMap((command) => command.type === "executionTrace" ? command.graphs.flatMap((graph) => graph.values) : []);
    for (const [index, member] of HELD.entries()) {
      const shown = SHOWN[index];
      expect(values.filter(([id]) => id.endsWith(member.id))).toEqual(expect.arrayContaining([[`get-${member.id}`, "value", "out", shown], [`set-${member.id}`, "value", "in", shown], [`set-${member.id}`, "out", "out", shown]]));
    }
    expect(commands.flatMap((command) => command.type === "debugVariables" ? command.values : [])).toEqual(HELD.map((member, index) => [member.name, SHOWN[index]]));
  });

  it("is its path in the report of a failed Assert Equal", async () => {
    const begin = beginPlay(), other = (member: GraphClassMember) => ({ ...member, id: `${member.id}-b`, name: `${member.name} B`, defaultValue: member.container === "map" || member.container === "array" ? [] : member.typeId === "tag" ? 1 : { Tags: [] } }) as GraphClassMember;
    const pairs = HELD.map((member) => ({ member, second: other(member), check: node(`check-${member.id}`, "debug.assertEqual") }));
    const reads = pairs.flatMap(({ member, second }) => [getVar(`a-${member.id}`, member, "Hero"), getVar(`b-${member.id}`, second, "Hero")]);
    const doc: ClassDoc = { name: "Hero", parent: "Actor", graph: {
      nodes: [begin, ...pairs.map((pair) => pair.check), ...reads], members: pairs.flatMap(({ member, second }) => [member, second]),
      edges: [...chain(begin, ...pairs.map((pair) => pair.check)), ...pairs.flatMap(({ member, check }) => [wire(`a-${member.id}`, "value", check.id, "actual"), wire(`b-${member.id}`, "value", check.id, "expected")])],
    } };
    const reports: string[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] },
      onCommand: (command) => { const text = JSON.stringify(command); const found = /expected .*?, got .*?(?=\)?")/.exec(text); if (found) reports.push(found[0]); } });
    await runtime.loadScripts(compileDocs([doc], { tagRegistry }));
    await runtime.realizePlayWorld();
    runtime.start();
    runtime.stop();
    expect([...new Set(reports)]).toEqual(["Enemy", "[]", "{Tags: []}", "{}"].map((second, index) => `expected ${second}, got ${SHOWN[index]}`));
  });
});
