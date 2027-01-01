/**
 * Another object's members from Code, on the reference itself: its Code class's public methods and fields, its graph
 * Class's functions and variables (camelCase) and the engine members, compiled with the real Code compiler and run
 * headlessly beside graph Classes doing the same through Call Function and Get and Set Variable.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createDefaultScene, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { Actor, EngineObject } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { loadCodeTools } from "./code-tools";
import { scriptContextMemberNames } from "./code-completions";
import { codeIdeEngineApiNow } from "./code-ide-engine-api";
import { codeIdeTypesInput, hapticDts, ideTsconfig } from "./code-ide-types";
import { codeNodeApi } from "./code-api";
import { CODE_API_CLASS_GENERICS } from "./code-api-class-generics";
import { codeGraphCompileClasses, compileCodeDocumentsWith } from "../services/code-compiler";
import { classHeaderContextForSave } from "../services/class-header-latency";
import { headerMetaForSave } from "../services/project-document-meta";
import { compileGraphDocument, compileGraphDocuments } from "../services/script-compiler";
import { docsCodeBlock } from "../testing/code-docs-examples";

type CodeDoc = { name: string; parent: string; source: string };

/** Compiles Code documents as Play does, with the project's graph Classes known by class id. */
async function compileCode(docs: readonly CodeDoc[], graphClasses: readonly string[] = []) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })), {
    parentOf: (id) => parents.get(id) ?? (graphClasses.includes(id) ? "Actor" : null),
    codeClassIds: new Set(parents.keys()),
    parentCatalog: {
      codeClasses: new Map(docs.map((doc) => [doc.name, [{ classId: doc.name, path: `assets/${doc.name}.code.hasset` }]])),
      graphClasses: new Set(graphClasses),
    },
  });
}

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
const EXEC: GraphClassMemberPin[] = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];
const OPEN_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Degrees", typeId: "float", direction: "in" }, { name: "Total", typeId: "float", direction: "out" }];
const SLOW_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Seconds", typeId: "float", direction: "in" }, { name: "Done", typeId: "string", direction: "out" }];

/**
 * The graph Class Door: variable Is Open; function Open By (Degrees → Total) sets Is Open and returns Degrees;
 * latent function Open Slowly waits, then returns "slow".
 */
const DOOR: SerializedGraph = {
  nodes: [],
  edges: [],
  members: [
    { id: "v-open", kind: "variable", name: "Is Open", typeId: "bool", defaultValue: false },
    { id: "fn-open", kind: "function", name: "Open By", pins: OPEN_PINS },
    { id: "fn-slow", kind: "function", name: "Open Slowly", pins: SLOW_PINS },
  ],
  functionGraphs: {
    "fn-open": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: OPEN_PINS }),
        node("set", "variables.set", { variableName: "Is Open", typeId: "bool", implicitSelf: true, "default:value": true }),
        node("out", "flow.function.output", { __protected: true, pins: OPEN_PINS }),
      ],
      edges: [edge("in", "exec", "set", "execIn"), edge("set", "execOut", "out", "then"), edge("in", "Degrees", "out", "Total")],
    },
    "fn-slow": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: SLOW_PINS }),
        node("delay", "timers.delay", { duration: 0.05 }),
        node("out", "flow.function.output", { __protected: true, pins: SLOW_PINS, "default:Done": "slow" }),
      ],
      edges: [edge("in", "exec", "delay", "execIn"), edge("delay", "execOut", "out", "then")],
    },
  },
};

/**
 * A graph Class whose Begin Play does what `CODE_USER` does on its Target of class `targetClass`: Call Open By with
 * 30 and log its result (`resultPin`), log Is Open, set Is Open to false and log it again.
 */
function graphUser(targetClass: string, resultPin: string): SerializedGraph {
  const callPins: GraphClassMemberPin[] = [...EXEC, { name: "Degrees", typeId: "float", direction: "in" }, { name: resultPin, typeId: "float", direction: "out" }];
  const target = (id: string) => node(id, "variables.get", { variableName: "Target", typeId: "object", implicitSelf: true });
  const isOpen = (id: string) => node(id, "variables.get", { variableName: "Is Open", typeId: "bool", classId: targetClass });
  const log = (id: string) => node(id, "debug.log", { category: "Code" });
  return {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      target("t1"), target("t2"), target("t3"), target("t4"),
      node("call", "functions.call", { functionName: "Open By", classId: targetClass, pins: callPins, "default:Degrees": 30 }),
      log("log1"), isOpen("get1"), log("log2"),
      node("set", "variables.set", { variableName: "Is Open", typeId: "bool", classId: targetClass, "default:value": false }),
      isOpen("get2"), log("log3"),
    ],
    edges: [
      edge("begin", "execOut", "call", "exec"), edge("t1", "value", "call", "target"),
      edge("call", "then", "log1", "execIn"), edge("call", resultPin, "log1", "message"),
      edge("log1", "execOut", "log2", "execIn"), edge("t2", "value", "get1", "target"), edge("get1", "value", "log2", "message"),
      edge("log2", "execOut", "set", "execIn"), edge("t3", "value", "set", "target"),
      edge("set", "execOut", "log3", "execIn"), edge("t4", "value", "get2", "target"), edge("get2", "value", "log3", "message"),
    ],
    members: [{ id: "v-target", kind: "variable", name: "Target", typeId: "object" }],
  };
}

const CODE_USER: CodeDoc = { name: "CodeUser", parent: "Actor", source: `export default class CodeUser extends Actor {
  target: any = null;
  override beginPlay() {
    const door = this.target;
    this.log(door.openBy(30));
    this.log(door.isOpen);
    door.isOpen = false;
    this.log(door.isOpen);
  }
}
` };

/** A Code class with the members of the graph Door. */
const CODE_DOOR: CodeDoc = { name: "CodeDoor", parent: "Actor", source: `export default class CodeDoor extends Actor {
  isOpen: boolean = false;
  openBy(degrees: number): number {
    this.isOpen = true;
    return degrees;
  }
}
` };

const MINION: CodeDoc = { name: "Minion", parent: "Actor", source: `export default class Minion extends Actor {
  health: number = 10;
  _secret: number = 1;
  #hidden: number = 2;
  hurt(amount: number): number {
    this.log("in hurt", this.self === Engine.Actor.getSelf(), JSON.stringify(Engine.Transform.getActorLocation()));
    this.health -= amount;
    return this.health;
  }
  fail(): void {
    throw new Error("minion failed");
  }
  _whisper(): string {
    return "private";
  }
  hidden(): number {
    return this.#hidden;
  }
}
` };

/** The graph Class Flower: custom event Flash (Strength) sets its variable Flashed. */
const FLASH_PINS: GraphClassMemberPin[] = [{ name: "Strength", typeId: "float", direction: "out" }];
const FLOWER: SerializedGraph = {
  nodes: [
    node("flash", "flow.event.custom", { title: "Event Flash", name: "Flash", pins: FLASH_PINS }),
    node("set", "variables.set", { variableName: "Flashed", typeId: "float", implicitSelf: true }),
  ],
  edges: [edge("flash", "execOut", "set", "execIn"), edge("flash", "Strength", "set", "value")],
  members: [
    { id: "v-flashed", kind: "variable", name: "Flashed", typeId: "float", defaultValue: 0 },
    { id: "flash", kind: "event", name: "Flash", pins: FLASH_PINS },
  ],
};

/** The runtime's spawn pose at the origin. */
const ORIGIN = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };

interface Session {
  runtime: RuntimeDriver;
  logs: () => string[];
  errors: () => string[];
  /** Each reported script error's message and where it points. */
  located: () => Array<{ message: string; assetGuid?: string; bodyLine?: number }>;
}

async function session(scripts: ScriptBundleEntry[]): Promise<Session> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (c) => commands.push(c), playSceneGuid: "others", playScene: createDefaultScene() });
  // Play keys each script by its asset's guid; the anchors keep the path the editor opens.
  await runtime.loadScripts(scripts.map((bundle) => bundle.assetGuid.startsWith("assets/") ? { ...bundle, assetGuid: `${bundle.classId}-guid` } : bundle));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    runtime,
    logs: () => commands.flatMap((c) => c.type === "log" && c.category === "Code" ? [c.message] : []),
    errors: () => commands.flatMap((c) => c.type === "diagnostic" ? [c.message] : []),
    located: () => commands.flatMap((c) => c.type === "diagnostic" ? [{ message: c.message, assetGuid: c.assetGuid, bodyLine: c.bodyLine }] : []),
  };
}

const settle = async () => { for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setTimeout(resolve, 0)); };
async function ticks(runtime: RuntimeDriver, count: number) {
  for (let index = 0; index < count; index++) { runtime.tick(); await settle(); }
}

const actorsOf = (runtime: RuntimeDriver, classId: string): Actor[] => runtime.getWorld().getActors().filter((actor) => actor.classId === classId);

function doorScript(): ScriptBundleEntry {
  return compileGraphDocument(DOOR, { path: "assets/Door.class.hasset", parentClassId: "Actor" })!;
}

describe("another Code object's members, on its reference", () => {
  it("calls the spawned actor's method as a call on it, and reads and writes its field and engine members", async () => {
    const { bundles, diagnostics } = await compileCode([MINION, { name: "Spawner", parent: "Actor", source: `export default class Spawner extends Actor {
  override async beginPlay() {
    const minion = await Engine.Actor.spawnActor(Minion, Engine.Transform.makeTransform({ x: 100, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }));
    const other: any = minion;
    this.log("members", typeof other.hurt, typeof other.getActorLocation, other.health);
    this.log("hurt", other.hurt(3), other.health);
    this.log("caller", this.self === Engine.Actor.getSelf(), JSON.stringify(Engine.Transform.getActorLocation()));
    this.log("location", JSON.stringify(other.getActorLocation()));
    this.log("same", other.hurt === other.hurt, Engine.Casting.castToObject(other, Minion) === minion);
    this.log("private", typeof other._secret, typeof other._whisper, typeof other.secret, other.hidden());
    other.health -= 1;
    await Engine.Timers.delayOneTick();
    this.log("after await", JSON.stringify(Engine.Transform.getActorLocation()), other.health, other.hurt(1));
    try { other.fail(); } catch (error) { this.log("caught", (error as Error).message); }
  }
}
` }]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { runtime, logs, errors } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Spawner", transform: ORIGIN });
      await ticks(runtime, 6);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual([
        "members function function 10",
        'in hurt true {"x":100,"y":0,"z":0}',
        "hurt 7 7",
        'caller true {"x":0,"y":0,"z":0}',
        'location {"x":100,"y":0,"z":0}',
        "same true true",
        "private undefined undefined undefined 2",
        'in hurt true {"x":100,"y":0,"z":0}',
        'after await {"x":0,"y":0,"z":0} 6 5',
        "caught minion failed",
      ]);
      const [minion] = actorsOf(runtime, "Minion");
      expect(minion!.getVariable("$Health")).toBe(5);
    } finally {
      runtime.stop();
    }
  });

  it("calls a graph Class's custom event by its camelCase name, with its inputs in order", async () => {
    const flower = compileGraphDocument(FLOWER, { path: "assets/Flower.class.hasset", parentClassId: "Actor" })!;
    const { bundles, diagnostics } = await compileCode([{ name: "Gardener", parent: "Actor", source: `export default class Gardener extends Actor {
  target: any = null;
  override beginPlay() {
    const flower = this.target;
    this.log(typeof flower.flash, flower.flash(4), flower.flashed);
    try { flower.flash = null; } catch (error) { this.log((error as Error).message); }
  }
}
` }], ["Flower"]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { runtime, logs, errors } = await session([flower, ...bundles]);
    try {
      const target = runtime.spawnScriptedActor({ classId: "Flower" });
      runtime.spawnScriptedActor({ classId: "Gardener", variables: { $Target: target } });
      await ticks(runtime, 1);
      expect(errors()).toEqual([]);
      // The event ran on the flower with its one input, and returns nothing, as Call Custom Event has no outputs.
      expect(logs()).toEqual(["function undefined 4", "flash is a custom event of Flower; it cannot be assigned."]);
    } finally {
      runtime.stop();
    }
  });

  it("observes the same values in the same order as a graph Class calling and reading the same target", async () => {
    const door = doorScript();
    const graphUsers = [
      compileGraphDocument(graphUser("Door", "Total"), { path: "assets/GraphUser.class.hasset", parentClassId: "Actor" })!,
      compileGraphDocument(graphUser("CodeDoor", "Return Value"), { path: "assets/GraphCodeUser.class.hasset", parentClassId: "Actor" })!,
    ];
    const { bundles, diagnostics } = await compileCode([CODE_DOOR, CODE_USER], ["Door"]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { runtime, logs, errors } = await session([door, ...graphUsers, ...bundles]);
    try {
      const observe = async (user: string, target: string) => {
        const before = logs().length;
        const object = runtime.spawnScriptedActor({ classId: target });
        runtime.spawnScriptedActor({ classId: user, variables: { $Target: object } });
        await ticks(runtime, 1);
        return logs().slice(before);
      };
      const expected = ["30", "true", "false"];
      expect(await observe("GraphUser", "Door")).toEqual(expected);
      expect(await observe("CodeUser", "Door")).toEqual(expected);
      expect(await observe("GraphCodeUser", "CodeDoor")).toEqual(expected);
      expect(await observe("CodeUser", "CodeDoor")).toEqual(expected);
      expect(errors()).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("calls a graph object's function with a parameter and its result, awaits a latent one, and reads and writes its variable", async () => {
    const { bundles, diagnostics } = await compileCode([{ name: "Opener", parent: "Actor", source: `export default class Opener extends Actor {
  override async beginPlay() {
    const door = Engine.Casting.castToObject(Engine.Actor.getActorOfClass(Door), Door);
    this.log(door.isOpen, door.openBy(45), door.isOpen);
    door.isOpen = false;
    this.log(door.isOpen, await door.openSlowly(0.05), typeof door.missing);
  }
}
` }], ["Door"]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { runtime, logs, errors } = await session([doorScript(), ...bundles]);
    try {
      const door = runtime.spawnScriptedActor({ classId: "Door" })!;
      runtime.spawnScriptedActor({ classId: "Opener" });
      await ticks(runtime, 12);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["false 45 true", "false slow undefined"]);
      expect(door.getVariable("$Is Open")).toBe(false);
    } finally {
      runtime.stop();
    }
  });

  it("Code sees names: a graph object's Enum value stored by member id reads, prints, compares, switches and arrives through its dispatcher as the member's name", async () => {
    // Team's member `m-blue` was renamed Navy after the graph stored values by its id.
    const enums = { "team-guid": { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Navy", value: 1 }] } };
    const SIDE: GraphClassMemberPin = { name: "Side", typeId: "enum", typeClassId: "team-guid", direction: "in" };
    const holder: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        { id: "v-side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team-guid", defaultValue: "m-blue" },
        { id: "d-picked", kind: "dispatcher", name: "Picked", pins: [SIDE] },
        { id: "fn-fire", kind: "function", name: "Fire", pins: EXEC },
      ],
      functionGraphs: {
        "fn-fire": {
          nodes: [
            node("in", "flow.function.input", { __protected: true, pins: EXEC }),
            node("call", "flow.dispatcher.call", { name: "Picked", memberId: "d-picked", classId: "Holder", implicitSelf: true, pins: [SIDE], "default:Side": "m-blue" }),
            node("out", "flow.function.output", { __protected: true, pins: EXEC }),
          ],
          edges: [edge("in", "exec", "call", "execIn"), edge("call", "execOut", "out", "then")],
        },
      },
    };
    const { bundles, diagnostics } = await compileCode([{ name: "Reader", parent: "Actor", source: `export default class Reader extends Actor {
  override async beginPlay() {
    const holder: any = Engine.Actor.getActorOfClass(Holder);
    holder.picked.bind(this.heard);
    switch (holder.side) {
      case "Navy": this.log("switched", holder.side, holder.side === "Navy"); break;
      default: this.log("missed", holder.side);
    }
    holder.fire();
  }

  heard(side: string) {
    this.log("picked", side, side === "Navy");
  }
}
` }], ["Holder"]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const holderScript = compileGraphDocument(holder, { path: "assets/Holder.class.hasset", parentClassId: "Actor", enums })!;
    const { runtime, logs, errors } = await session([holderScript, ...bundles]);
    try {
      runtime.spawnScriptedActor({ classId: "Holder" });
      runtime.spawnScriptedActor({ classId: "Reader" });
      await ticks(runtime, 4);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["switched Navy true", "picked Navy true"]);
    } finally {
      runtime.stop();
    }
  });

  it("runs a Code child's override, and gives undefined for a member the object's class does not have", async () => {
    const { bundles, diagnostics } = await compileCode([CODE_DOOR, { name: "HeavyDoor", parent: "CodeDoor", source: `export default class HeavyDoor extends CodeDoor {
  override openBy(degrees: number): number {
    return super.openBy(degrees) * 10;
  }
}
` }, MINION, { name: "Prober", parent: "Actor", source: `export default class Prober extends Actor {
  override async beginPlay() {
    const heavy: any = await Engine.Actor.spawnActor(HeavyDoor);
    const minion: any = await Engine.Actor.spawnActor(Minion);
    this.log(heavy.openBy(3), heavy.isOpen, typeof heavy.hurt, typeof minion.openBy, minion.isOpen);
  }
}
` }]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { runtime, logs, errors } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Prober" });
      await ticks(runtime, 6);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["30 true undefined undefined undefined"]);
    } finally {
      runtime.stop();
    }
  });

  it("spawns a Code class whose name is not written in ASCII letters", async () => {
    const { bundles, diagnostics } = await compileCode([{ name: "Riese", parent: "Actor", source: `export default class Größe extends Actor {
  stufe = 3;
}
` }, { name: "Prober", parent: "Actor", source: `export default class Prober extends Actor {
  override async beginPlay() {
    const made: any = await Engine.Actor.spawnActor(Größe);
    this.log(made.stufe);
  }
}
` }]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { runtime, logs, errors } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Prober" });
      await ticks(runtime, 6);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["3"]);
    } finally {
      runtime.stop();
    }
  });

  it("calls an object whose destruction is pending, and reports a call on a destroyed one, as a graph's Call does", async () => {
    const { bundles } = await compileCode([MINION, { name: "Reaper", parent: "Actor", source: `export default class Reaper extends Actor {
  override async beginPlay() {
    const minion: any = await Engine.Actor.spawnActor(Minion);
    Engine.Actor.destroyActor(minion);
    this.log("pending", minion.hurt(1));
    await Engine.Timers.delayOneTick();
    await Engine.Timers.delayOneTick();
    this.log("gone", minion.hurt(1));
  }
}
` }]);
    const { runtime, logs, errors } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Reaper" });
      await ticks(runtime, 8);
      // Destroy Actor finishes at the end of the frame: until then the minion still runs its calls.
      expect(logs()).toEqual(['in hurt true {"x":0,"y":0,"z":0}', "pending 9", "gone undefined"]);
      expect(errors()).toEqual(['Tried to call "Hurt" on a destroyed Minion, so nothing happened. Check the object with Is Valid before using it.']);
    } finally {
      runtime.stop();
    }
  });

  it("changes a graph object's array in place, but no variable that was set from it", async () => {
    const list = (id: string, name: string, defaultValue: string[]) => ({ id, kind: "variable" as const, name, typeId: "string", container: "array" as const, defaultValue });
    const variable = (id: string, type: string, variableName: string) => node(id, type, { variableName, typeId: "string", container: "array", implicitSelf: true });
    const chest = compileGraphDocument({
      nodes: [node("begin", "flow.event.beginPlay"), variable("get", "variables.get", "Loot"), variable("set", "variables.set", "Backup")],
      edges: [edge("begin", "execOut", "set", "execIn"), edge("get", "value", "set", "value")],
      members: [list("v-loot", "Loot", ["coin"]), list("v-backup", "Backup", [])],
    }, { path: "assets/Chest.class.hasset", parentClassId: "Actor" })!;
    const { bundles } = await compileCode([{ name: "Looter", parent: "Actor", source: `export default class Looter extends Actor {
  chest: any = null;
  override beginPlay() {
    this.chest.loot.push("gem");
    this.log(this.chest.loot.join(","), this.chest.backup.join(","));
  }
}
` }], ["Chest"]);
    const { runtime, logs, errors } = await session([chest, ...bundles]);
    try {
      const opened = runtime.spawnScriptedActor({ classId: "Chest" })!;
      runtime.spawnScriptedActor({ classId: "Looter", variables: { $Chest: opened } });
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["coin,gem coin"]);
      expect(opened.getVariable("$Loot")).toEqual(["coin", "gem"]);
    } finally {
      runtime.stop();
    }
  });

  it("moves a graph object's vector in place, also through a reference it keeps, but no variable the graph set from it", async () => {
    const vector = (id: string, name: string) => ({ id, kind: "variable" as const, name, typeId: "vec3", defaultValue: { x: 0, y: 0, z: 0 } });
    const variable = (id: string, type: string, variableName: string) => node(id, type, { variableName, typeId: "vec3", implicitSelf: true });
    const { bundles } = await compileCode([{ name: "Mover", parent: "Actor", source: `export default class Mover extends Actor {
  door: any = null;
  override beginPlay() {
    this.door.target.x += 1;
    this.door.remember();
    this.door.target.x += 1;
    this.log(this.door.target.x, this.door.last.x);
    const target = this.door.target;
    this.door.remember();
    target.x += 1;
    this.log(this.door.target.x, this.door.last.x);
  }
}
` }], ["Door"]);
    const door = compileGraphDocuments([{ path: "assets/Door.class.hasset", parentClassId: "Actor", content: {
      nodes: [], edges: [], members: [vector("v-target", "Target"), vector("v-last", "Last"), { id: "fn", kind: "function", name: "Remember", pins: EXEC }],
      functionGraphs: { fn: {
        nodes: [node("in", "flow.function.input", { __protected: true, pins: EXEC }), node("out", "flow.function.output", { __protected: true, pins: EXEC }), variable("get", "variables.get", "Target"), variable("set", "variables.set", "Last")],
        edges: [edge("in", "exec", "set", "execIn"), edge("set", "execOut", "out", "then"), edge("get", "value", "set", "value")],
      } },
    } }], { codeClasses: codeGraphCompileClasses(bundles) });
    const { runtime, logs, errors } = await session([...door, ...bundles]);
    try {
      runtime.spawnScriptedActor({ classId: "Mover", variables: { $Door: runtime.spawnScriptedActor({ classId: "Door" })! } });
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["2 1", "3 2"]);
    } finally {
      runtime.stop();
    }
  });

  it("reports a method's error once, at its Code asset's line, and the caller sees it as an exception", async () => {
    const { bundles } = await compileCode([MINION, { name: "Breaker", parent: "Actor", source: `export default class Breaker extends Actor {
  override async beginPlay() {
    const minion: any = await Engine.Actor.spawnActor(Minion);
    this.log("before");
    minion.fail();
    this.log("not reached");
  }
}
` }]);
    const { runtime, logs, errors, located } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Breaker" });
      await ticks(runtime, 6);
      expect(logs()).toEqual(["before"]);
      expect(errors()).toHaveLength(1);
      // Minion line 11: throw new Error("minion failed").
      expect(located()).toEqual([{ message: expect.stringContaining("minion failed"), assetGuid: "assets/Minion.code.hasset", bodyLine: 11 }]);
    } finally {
      runtime.stop();
    }
  });
});

describe("the Other objects example in Classes in Code", () => {
  it("compiles and runs as the page says", async () => {
    const example = docsCodeBlock("scripting/code.md › Other objects › 1");
    const { bundles, diagnostics } = await compileCode([MINION, { name: "Spawner", parent: "Actor", source: example }], ["Door"]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { runtime, logs, errors } = await session([doorScript(), ...bundles]);
    try {
      const door = runtime.spawnScriptedActor({ classId: "Door" })!;
      runtime.spawnScriptedActor({ classId: "Spawner" });
      await ticks(runtime, 4);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(['in hurt true {"x":0,"y":0,"z":0}', "6 {x: 0, y: 0, z: 0}"]);
      expect(actorsOf(runtime, "Minion")[0]!.getVariable("$Health")).toBe(6);
      expect(door.getVariable("$Is Open")).toBe(true);
    } finally {
      runtime.stop();
    }
  });
});

describe("class values in Code", () => {
  it("binds a name the source reads to its class id, unless two classes share it, the source declares it or it is the Parent", async () => {
    const { bundles, diagnostics } = await compileCode([MINION, CODE_DOOR, { name: "Picker", parent: "CodeDoor", source: `export default class Picker extends CodeDoor {
  pick(value: any): string[] {
    const Minion = "mine";
    return [Door, Minion, typeof Twin, String(value instanceof Door)];
  }
  parent(): unknown {
    return CodeDoor;
  }
}
` }], ["Door", "Twin", "Picker"]);
    const picker = bundles.find((bundle) => bundle.classId === "Picker")!;
    const define = picker.source.split("\n").find((line) => line.startsWith("export function __define("))!;
    // Door is the graph Class's id; Minion is declared in the source, CodeDoor is the Parent, Picker is two classes.
    expect(define.slice(define.indexOf("{") + 1).trim()).toBe('const Door = "Door"; const Twin = "Twin";');
    expect(diagnostics.filter((d) => d.code === "code.class_instanceof").map((d) => d.message)).toEqual([
      "Line 4: Door is a class value (its class id), not a JavaScript class: instanceof always throws. Use Engine.Casting.castToObject(value, Door).",
    ]);
  });

  it("declares each class-taking function generic with the parameters the engine names", () => {
    const api = codeNodeApi();
    for (const [key, declaration] of Object.entries(CODE_API_CLASS_GENERICS)) {
      const fn = api.functions.find((entry) => `${entry.namespace}.${entry.name}` === key);
      expect(fn?.declaration, key).toBe(declaration);
      // Its parameters as the generated declaration names them, in order.
      const params = declaration.replace(/\(\.\.\.args: any\)/g, "");
      expect([...params.matchAll(/(\w+)\??: /g)].map((match) => match[1]), key).toEqual(fn!.params.map((param) => param.name));
    }
  });
});

describe("the engine object stays the engine's", () => {
  it("warns about a public member named like an engine object's own, and leaves the engine's untouched at run time", async () => {
    const { bundles, diagnostics } = await compileCode([{ name: "Clash", parent: "Actor", source: `export default class Clash extends Actor {
  spawnOrder: number = 99;
  getVariable(name: string): string {
    return name;
  }
}
` }, { name: "Looker", parent: "Actor", source: `export default class Looker extends Actor {
  override async beginPlay() {
    const clash: any = await Engine.Actor.spawnActor(Clash);
    this.log(clash.spawnOrder === 99, clash.getVariable("$Spawn Order"));
    clash.someNote = "lost";
    this.log(Object.getOwnPropertyDescriptor(clash, "someNote")?.enumerable, JSON.stringify(Object.keys(clash).filter((key) => key === "spawnOrder" || key === "someNote")));
  }
}
` }]);
    expect(diagnostics.filter((d) => d.code === "code.unreachable_member").map((d) => d.message)).toEqual([
      "Line 2: spawnOrder is the engine's own member of every Actor, so other objects cannot reach this one through a reference.",
      "Line 3: getVariable is the engine's own member of every Actor, so other objects cannot reach this one through a reference.",
    ]);
    // A Behaviour Tree node is no object others hold: its instance runs on the actor of another class.
    const task = await compileCode([{ name: "Count", parent: "BTTask", source: "export default class Count extends BTTask {\n  spawnOrder = 0;\n}\n" }]);
    expect(task.diagnostics.filter((d) => d.code === "code.unreachable_member")).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Looker" });
      await ticks(runtime, 6);
      expect(logs()).toEqual(['false 99', 'undefined ["spawnOrder"]']);
    } finally {
      runtime.stop();
    }
  });

  it("keeps an actor's keys and JSON, and two runtimes of different classes do not see each other's members", async () => {
    /** What enumerating and serialising an actor sees: its own keys, `for … in` and its JSON (references left out). */
    const seen = (actor: Actor) => {
      const forIn: string[] = [];
      for (const key in actor) forIn.push(key);
      const json = JSON.stringify(actor, (key, value: unknown) => key === "" || typeof value !== "object" || value === null ? value : undefined);
      return { keys: Object.keys(actor), forIn, json };
    };
    const before = seen(new Actor({ classId: "Minion", guid: "fixed" }));
    const minion = await compileCode([MINION]);
    const door = await compileCode([CODE_DOOR, { name: "Peeker", parent: "Actor", source: `export default class Peeker extends Actor {
  override async beginPlay() {
    const door: any = await Engine.Actor.spawnActor(CodeDoor);
    this.log(typeof door.hurt, typeof door.health, door.openBy(1));
  }
}
` }]);
    const first = await session(minion.bundles);
    const second = await session(door.bundles);
    const proto = EngineObject.prototype as unknown as Record<string, unknown>;
    try {
      expect(Object.getOwnPropertyDescriptor(proto, "hurt")?.enumerable).toBe(false);
      expect(seen(new Actor({ classId: "Minion", guid: "fixed" }))).toEqual(before);
      const actor = first.runtime.spawnScriptedActor({ classId: "Minion" })!;
      // No Code runs here: the accessors read as missing properties.
      expect((actor as unknown as Record<string, unknown>).hurt).toBeUndefined();
      second.runtime.spawnScriptedActor({ classId: "Peeker" });
      await ticks(second.runtime, 4);
      expect(second.logs()).toEqual(["undefined undefined 1"]);
      first.runtime.stop();
      expect(Object.getOwnPropertyDescriptor(proto, "hurt")).toBeUndefined();
      expect(typeof Object.getOwnPropertyDescriptor(proto, "openBy")?.get).toBe("function");
    } finally {
      first.runtime.stop();
      second.runtime.stop();
    }
    expect(Object.getOwnPropertyDescriptor(proto, "openBy")).toBeUndefined();
  });
});

/**
 * Type-checks Code sources (`assets/<Name>.ts`) against the `haptic.d.ts` an IDE gets for them and the graph Class
 * `Door` (its saved header), with the `tsconfig.json` Haptic writes; the problems' messages.
 */
/** The graph Class Door's saved header (`headerMetaForSave`). */
function doorHeader(): Record<string, unknown> {
  return headerMetaForSave("Class", DOOR, classHeaderContextForSave("Door", DOOR, "Actor"))!;
}

function typeCheck(sources: Record<string, string>): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "haptic-other-objects-"));
  mkdirSync(path.join(dir, "assets"));
  // Door's header as a save writes it.
  const door = { path: "assets/Door.class.hasset", header: { type: "Class", name: "Door", parentClass: "Actor", payload: doorHeader() } };
  const code = Object.keys(sources).map((name) => ({ path: `assets/${name}.code.hasset`, header: { type: "Code", name, parentClass: "Actor" } }));
  writeFileSync(path.join(dir, "haptic.d.ts"), hapticDts(codeIdeTypesInput([...code, door], scriptContextMemberNames(), undefined, codeIdeEngineApiNow())));
  for (const [name, text] of Object.entries(sources)) writeFileSync(path.join(dir, "assets", `${name}.ts`), text);
  const { options } = ts.convertCompilerOptionsFromJson((JSON.parse(ideTsconfig()) as { compilerOptions: unknown }).compilerOptions, dir);
  const program = ts.createProgram([path.join(dir, "haptic.d.ts"), ...Object.keys(sources).map((name) => path.join(dir, "assets", `${name}.ts`))], options);
  return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
}

describe("other objects in Code's IDE types", () => {
  it("types a class-taking function's result as the class passed, and a graph Class's functions and variables", () => {
    const spawner = `export default class Spawner extends Actor {
  override async beginPlay() {
    const m = await Engine.Actor.spawnActor(Minion);
    const health: number = m.hurt(1) + m.health;
    const minions: Minion[] = Engine.Actor.getAllActorsOfClass(Minion);
    const door = Engine.Casting.castToObject(Engine.Actor.getActorOfClass(Door), Door);
    const total: number = door.openBy(90);
    const done: string = await door.openSlowly(1);
    const open: boolean = door.isOpen;
    door.setActorLocation({ x: 1, y: 2, z: 3 });
    const any = await Engine.Actor.spawnActor(Engine.Assets.loadAsset<Class>("assets/Door.class.hasset#door"));
    void health; void minions; void total; void done; void open; void any.whatever;
  }
}
`;
    expect(typeCheck({ Minion: MINION.source, Spawner: spawner })).toEqual([]);
    // A member the class does not have is an error, so the types do check what Code reaches.
    expect(typeCheck({ Minion: MINION.source, Spawner: spawner.replace("m.hurt(1)", "m.heal(1)").replace("door.isOpen", "door.isShut") })).toEqual([
      "Property 'heal' does not exist on type 'Minion'.",
      "Property 'isShut' does not exist on type 'Door'.",
    ]);
  }, 60_000);

  it("declares a graph Class's custom event as a function of its inputs that returns nothing", () => {
    const header = headerMetaForSave("Class", FLOWER, classHeaderContextForSave("Flower", FLOWER, "Actor"))!;
    const flower = { path: "assets/Flower.class.hasset", header: { type: "Class", name: "Flower", parentClass: "Actor", payload: header } };
    const dts = hapticDts(codeIdeTypesInput([flower], scriptContextMemberNames(), undefined, codeIdeEngineApiNow()));
    expect(dts).toContain("declare class Flower extends Actor {\n  flash(strength: number): void;\n  flashed: number;\n}");
  });

  it("declares a graph function that waits as returning a Promise, as calling it from Code does", () => {
    // The saved header marks the function with a Delay as waiting, and only that one.
    expect((doorHeader().functions as Array<{ name: string; async?: boolean }>).map((fn) => [fn.name, fn.async === true]))
      .toEqual([["Open By", false], ["Open Slowly", true]]);
    const opener = (body: string) => `export default class Opener extends Actor {
  override async beginPlay() {
    const door = Engine.Casting.castToObject(Engine.Actor.getActorOfClass(Door), Door);
    ${body}
  }
}
`;
    expect(typeCheck({ Opener: opener("const total: number = door.openBy(90);\n    const done: string = await door.openSlowly(1);\n    void total; void done;") })).toEqual([]);
    expect(typeCheck({ Opener: opener("const done: string = door.openSlowly(1);\n    void done;") })).toEqual([
      "Type 'Promise<string>' is not assignable to type 'string'.",
    ]);
  }, 60_000);
});
