import { defaultPropertiesForClassId, type BehaviourTreeDocument } from "@haptic/behaviour-tree";
import { createDefaultCodeAsset, type SerializedGraph } from "@haptic/core";
import { comp, meshComp, type FeatureTestContext } from "./context";
import { classGraph, gExec, gNode, gWire } from "./graph";
import { zonePoint } from "./layout";
import { FEATURE_TEST_DESCRIBE, featureTestDescribableInterface } from "./scripting";

const CODE_FOLDER = "Code";

/** Class ids of the Code showcase (`ft_code`). */
export const FEATURE_TEST_CODE_CLASSES = {
  /** Code asset, Actor: rotates its actor each tick at its Degrees Per Second, and logs on Begin Play. */
  spinner: "FT_CodeSpinner",
  /** Code asset, Actor Component: turns its owner, counts the seconds it turned and, in Physics Tick, the seconds physics simulated. */
  spin: "FT_CodeSpin",
  /** Class with a box and a Code Component bound to `FT_CodeSpin`, overriding its Speed. */
  host: "FT_CodeHost",
  /** Code asset, Behaviour Tree task: rolls the actor running its tree for a second, then succeeds. */
  hop: "FT_CodeHop",
  /** Behaviour Tree: the Hop task, then a half-second Wait, repeated. */
  hopTree: "FT_CodeHopTree",
  /** Class with a box and a Behaviour Tree Component running `FT_CodeHopTree`. */
  hopper: "FT_CodeHopper",
  /** `ft_code`: spawns the Spinner, the Host and the Hopper in the Scripting zone, waiting for the Spinner's async Boost. */
  command: "FT_CodeCommand",
  /** Code asset, Debug Command `ft_code_echo`: its name, description and category from `static debugCommand`. */
  echo: "FT_CodeEcho",
  /** Code asset, Actor: implements the Script Interface `FT_ScriptDescribable`, which `ft_code` calls on it. */
  described: "FT_CodeDescribed",
  /** Code asset, Actor: calls the graph Function Library `FT_ScriptMathLib`'s Pure Wave on Begin Play and logs it. */
  wave: "FT_CodeWave",
} as const;

const SPINNER_SOURCE = `/** A Code asset: an Actor class written in TypeScript. */
export default class FT_CodeSpinner extends Actor {
  degreesPerSecond: number = 90;

  constructor() {
    super();
    this.tickEnabled = true;
  }

  override beginPlay() {
    super.beginPlay();
    this.log("FT_CodeSpinner began at", this.degreesPerSecond, "degrees per second");
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.ctx.addActorLocalRotation(this.self, { yaw: this.degreesPerSecond * deltaSeconds });
  }

  override destroyed() {
    super.destroyed();
  }

  /** Spins Factor times faster: a graph's Call waits for it, half a second of game time, and reads the new speed. */
  async boost(factor: number): Promise<number> {
    this.degreesPerSecond *= factor;
    await Engine.Timers.delay(0.5);
    return this.degreesPerSecond;
  }
}
`;

const ECHO_SOURCE = `/** A Code asset: a Debug Command whose console command is declared in its source. */
export default class FT_CodeEcho extends DebugCommand {
  static override debugCommand: DebugCommandInfo = {
    name: "ft_code_echo",
    description: "Echo a word from Code, in capitals with shout",
    category: "FeatureTest",
  };

  override run(word: string, mode: "plain" | "shout" = "plain"): string {
    return mode === "shout" ? word.toUpperCase() : word;
  }
}
`;

const SPIN_SOURCE = `/** A Code asset run by a Code Component: turns the actor it is on. */
export default class FT_CodeSpin extends ActorComponent {
  speed: number = 45;
  turnedSeconds = 0;
  physicsSeconds = 0;

  constructor() {
    super();
    this.tickEnabled = true;
    // Seconds of game time between ticks: 0 turns it every frame.
    this.tickInterval = 0;
  }

  override beginPlay() {
    super.beginPlay();
    this.log("FT_CodeSpin turns", this.owner?.getVariable("name"), "at", this.speed);
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.ctx.addActorLocalRotation(this.owner, { pitch: this.speed * deltaSeconds });
    this.turnedSeconds += deltaSeconds;
  }

  /** Before every physics step, with the step's length: adds up the simulated time. */
  override physicsTick(deltaSeconds: number) {
    super.physicsTick(deltaSeconds);
    this.physicsSeconds += deltaSeconds;
  }

  override destroyed() {
    super.destroyed();
  }
}
`;

const HOP_SOURCE = `/** A Code asset: a Behaviour Tree task, run on the actor whose tree reaches it. */
export default class FT_CodeHop extends BTTask {
  elapsed = 0;

  constructor() {
    super();
  }

  override activate(): "success" | "failure" | "running" {
    this.elapsed = 0;
    return super.activate();
  }

  override tick(deltaSeconds: number): "success" | "failure" | "running" {
    this.elapsed += deltaSeconds;
    this.ctx.addActorLocalRotation(this.self, { roll: 180 * deltaSeconds });
    return this.elapsed >= 1 ? "success" : super.tick(deltaSeconds);
  }

  override abort() {
    super.abort();
  }
}
`;

const DESCRIBED_SOURCE = `/** A Code asset implementing a Script Interface: graphs' Call Interface Describe runs describe. */
export default class FT_CodeDescribed extends Actor implements FT_ScriptDescribable {
  describe(): string {
    return "FT_CodeDescribed (Code)";
  }
}
`;

const WAVE_SOURCE = `/** A Code asset calling a graph Function Library through its name. */
export default class FT_CodeWave extends Actor {
  override beginPlay() {
    super.beginPlay();
    this.log("FT_CodeWave reads Wave", Math.round(FT_ScriptMathLib.wave(0.5, 2) * 100) / 100);
  }
}
`;

/** The showcase's sources, by class id. */
export const FEATURE_TEST_CODE_SOURCES = {
  [FEATURE_TEST_CODE_CLASSES.spinner]: SPINNER_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.spin]: SPIN_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.hop]: HOP_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.echo]: ECHO_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.described]: DESCRIBED_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.wave]: WAVE_SOURCE,
} as const;

/** The Hopper's tree: the Code task, then a Wait, in a sequence the tree repeats. */
export function featureTestCodeHopTree(): BehaviourTreeDocument {
  const task = (id: string, classId: string, properties: Record<string, unknown> = {}) => ({
    id, kind: "task" as const, classId, children: [], decorators: [], services: [],
    properties: { ...defaultPropertiesForClassId(classId), ...properties },
  });
  return {
    name: FEATURE_TEST_CODE_CLASSES.hopTree,
    rootId: "root",
    blackboardGuid: null,
    nodes: [
      { id: "root", kind: "sequence", classId: "bt.composite.sequence", children: ["hop", "rest"], decorators: [], services: [], properties: {} },
      task("hop", FEATURE_TEST_CODE_CLASSES.hop),
      task("rest", "bt.task.wait", { durationMs: 500 }),
    ],
  };
}

/**
 * `ft_code`'s graph: spawns the Spinner, the Host and the Hopper in the Scripting zone (Preload Class on, so the three
 * Classes load with the command's Class and spawn in the same frame), then Calls the Spinner's async Boost, which it
 * waits for, then spawns the Described and the Wave and Calls Interface Describe (`describableGuid`) on the Described,
 * whose Label it reports.
 */
export function featureTestCodeCommandGraph(describableGuid: string): SerializedGraph {
  const spinnerAt = zonePoint("scripting", [-6, 1, -4]);
  const hostAt = zonePoint("scripting", [-4, 1, -4]);
  const hopperAt = zonePoint("scripting", [-2, 1, -4]);
  const describedAt = zonePoint("scripting", [0, 1, -4]);
  const waveAt = zonePoint("scripting", [2, 1, -4]);
  const transform = (position: readonly number[]) => ({
    position: { x: position[0], y: position[1], z: position[2] }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
  });
  return classGraph({
    nodes: [
      gNode("run", "flow.event.commandRun", 0, 0, { commandName: "ft_code", description: "Spawn the Code showcase in the Scripting zone", category: "FeatureTest", parameters: [] }),
      gNode("spinner", "actor.spawn", 240, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.spinner, "default:transform": transform(spinnerAt) }),
      gNode("host", "actor.spawn", 480, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.host, "default:transform": transform(hostAt) }),
      gNode("hopper", "actor.spawn", 720, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.hopper, "default:transform": transform(hopperAt) }),
      // An async Code method: the Call goes on once it settles (half a second later), its Return Value the new speed.
      gNode("boost", "functions.call", 960, 0, {
        functionName: "Boost", classId: FEATURE_TEST_CODE_CLASSES.spinner, implicitSelf: false,
        pins: [{ name: "Factor", typeId: "float", direction: "in" }, { name: "Return Value", typeId: "float", direction: "out" }],
        "default:Factor": 2,
      }),
      gNode("described", "actor.spawn", 1200, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.described, "default:transform": transform(describedAt) }),
      gNode("wave", "actor.spawn", 1440, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.wave, "default:transform": transform(waveAt) }),
      // Call Interface on a Code object: its describe method answers, as a graph implementation would.
      gNode("describe", "interface.call", 1680, 0, {
        title: `Call Interface ${FEATURE_TEST_DESCRIBE.method}`, interfaceGuid: describableGuid, method: FEATURE_TEST_DESCRIBE.method,
        implicitSelf: false, pins: FEATURE_TEST_DESCRIBE.pins,
      }),
      gNode("report-text", "string.format", 1680, 200, {
        "default:format": "Spawned FT_CodeSpinner, FT_CodeHost and FT_CodeHopper; boosted FT_CodeSpinner; FT_CodeDescribed is {label}",
      }),
      gNode("report", "debug.reportCommand", 1920, 0, { "default:success": true }),
    ],
    edges: [
      gExec("run", "spinner"), gExec("spinner", "host"), gExec("host", "hopper"), gExec("hopper", "boost"), gExec("boost", "described"),
      gExec("described", "wave"), gExec("wave", "describe"), gExec("describe", "report"),
      gWire("spinner", "out", "boost", "target"),
      gWire("described", "out", "describe", "target"),
      gWire("describe", "Label", "report-text", "arg:label"),
      gWire("report-text", "out", "report", "output"),
    ],
  });
}

/**
 * The Code showcase: an Actor Code asset, an Actor Component Code asset run by a Code Component on a
 * Class, a Behaviour Tree task Code asset in the tree of a third Class, a Code Actor implementing the Script Interface
 * `FT_ScriptDescribable` and one calling the graph Function Library `FT_ScriptMathLib`, the `ft_code` command that
 * spawns them in the Scripting zone, waits for the Spinner's async Boost and Calls Interface Describe on the Code one,
 * and the Code Debug Command `ft_code_echo`. Code runs only in a
 * trusted project (the starter is), and the headless scene gate makes no Workspace Trust decision,
 * so nothing a gated scene loads holds Code: the command Class loads only when the command runs
 * (feature-test.md Known gaps).
 */
export async function buildFeatureTestCode(ctx: FeatureTestContext): Promise<void> {
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.spinner}.code.hasset`,
    { ...createDefaultCodeAsset(SPINNER_SOURCE) }, { parentClass: "Actor" });
  const spin = await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.spin}.code.hasset`,
    { ...createDefaultCodeAsset(SPIN_SOURCE) }, { parentClass: "ActorComponent" });
  const hostGraph: SerializedGraph = {
    ...classGraph({ nodes: [], edges: [] }),
    components: [
      meshComp("ft-code-host-box", "box"),
      // The component's own Speed replaces the class's 45.
      comp("ft-code-host-spin", "CodeComponent", { codeGuid: spin.guid, Speed: 120 }, undefined, { name: "Spin" }),
    ],
  };
  await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.host, parentClass: "Actor", graph: hostGraph });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.hop}.code.hasset`,
    { ...createDefaultCodeAsset(HOP_SOURCE) }, { parentClass: "BTTask" });
  const hopTree = await ctx.createAsset("BehaviourTree", CODE_FOLDER, FEATURE_TEST_CODE_CLASSES.hopTree,
    { payload: featureTestCodeHopTree() as unknown as Record<string, unknown> });
  await ctx.saveClass({
    folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.hopper, parentClass: "Actor",
    graph: {
      ...classGraph({ nodes: [], edges: [] }),
      components: [
        meshComp("ft-code-hopper-box", "box"),
        comp("ft-code-hopper-brain", "BehaviourTreeComponent", { treeGuid: hopTree.guid, blackboardGuid: null }),
      ],
    },
  });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.described}.code.hasset`,
    { ...createDefaultCodeAsset(DESCRIBED_SOURCE) }, { parentClass: "Actor" });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.wave}.code.hasset`,
    { ...createDefaultCodeAsset(WAVE_SOURCE) }, { parentClass: "Actor" });
  const commandGraph = featureTestCodeCommandGraph(featureTestDescribableInterface(ctx));
  await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.command, parentClass: "DebugCommand", graph: commandGraph });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.echo}.code.hasset`,
    { ...createDefaultCodeAsset(ECHO_SOURCE) }, { parentClass: "DebugCommand" });
}
