import { defaultPropertiesForClassId, type BehaviourTreeDocument } from "@haptic/behaviour-tree";
import { createDefaultCodeAsset, formatAssetReference, type GraphClassMember, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { comp, meshComp, requireRef, tfm, type FeatureTestContext } from "./context";
import { classGraph, gExec, gNode, gWire } from "./graph";
import { m, zonePoint } from "./layout";
import { FEATURE_TEST_DESCRIBE, featureTestDescribableInterface } from "./scripting";

const CODE_FOLDER = "Code";

/** Class ids of the Code showcase (`ft_code`). */
export const FEATURE_TEST_CODE_CLASSES = {
  /** Code asset, Actor: rotates its actor each tick at its Degrees Per Second, logs on Begin Play and blinks three times on a timer. */
  spinner: "FT_CodeSpinner",
  /**
   * Code asset, Actor Component: turns its owner, counts the seconds it turned and, in Physics Tick, the seconds physics
   * simulated; writes its speed into its owner's Text 3D and logs the Text Changed it hears from it (a component event).
   */
  spin: "FT_CodeSpin",
  /**
   * Code asset, Actor Component: input in Code. Binds the `FT_ScriptPulse` Input Action (counts its presses, keeps the
   * last press's length) and each tick reads the `FT_ScriptNudge` Input Axis and Left Shift to slide its owner.
   */
  input: "FT_CodeInput",
  /** Class with a box, a Text 3D (Label), a Code Component bound to `FT_CodeSpin` overriding its Speed, and one bound to `FT_CodeInput`. */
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
  /**
   * Code asset, Actor: declares the Event Dispatcher Rang (Times) and binds its own method to it, and binds another
   * method to `FT_CodeHost`'s graph dispatcher Pinged; `ft_code` calls both from its graph.
   */
  alarm: "FT_CodeAlarm",
  /**
   * Code asset, Actor: reaches from Code what graphs reach. Another object by its class value and its field and engine
   * member; a graph Object's variable and function; a graph and a Code Function Library; a Script Interface through
   * Engine.Interfaces; the Game Subsystem's variable and function; Save Game fields; the Global Event FT_ScriptScored;
   * an Engine.Math overload; typed Array, Map, object, asset, Enum and Structure fields; and a typed method `ft_code` calls.
   */
  reach: "FT_CodeReach",
  /** Code asset, Function Library: `twice(value)`, which `FT_CodeReach` calls through the library's name. */
  library: "FT_CodeLib",
  /**
   * Code asset, Actor: logs what its own `this.knock(2)` returns and its sealed (`@sealed`) `title()` on Begin Play;
   * `knock` is overridable, as every public method is.
   */
  knock: "FT_CodeKnock",
  /** Class extending `FT_CodeKnock`: overrides its Code method Knock, calling the Code version with Call Parent first. */
  knocker: "FT_CodeKnocker",
  /**
   * Code asset, Scene Layer Actor: shows its Slider's value in its 2D Text when the value changes, both components of
   * `FT_CodeDialPanel`, which extends it.
   */
  dial: "FT_CodeDial",
  /** Class extending `FT_CodeDial` with a 2D Slider named Level and a 2D Text named Reading. */
  dialPanel: "FT_CodeDialPanel",
  /**
   * Code asset, Actor: uses its child Class's components by name and class (Movement, Text 3D, Layer Component), and the
   * Slider and 2D Text of the Scene Layer actor its Layer Component shows, asserting what each did.
   */
  parts: "FT_CodeParts",
  /** Class extending `FT_CodeParts` with a box, a Movement, a Text 3D named Caption and a Layer Component named Screen. */
  partsRig: "FT_CodePartsRig",
} as const;

/** `FT_CodeHost`'s Event Dispatcher, which `FT_CodeAlarm` binds from Code and `ft_code` calls. */
export const FEATURE_TEST_CODE_HOST_PINGED: GraphClassMember = {
  id: "ft-code-host-dispatcher-pinged",
  kind: "dispatcher",
  name: "Pinged",
  pins: [{ name: "Times", typeId: "float", direction: "in" }],
};

/** `FT_CodeAlarm`'s Event Dispatcher as graphs see it. */
const ALARM_RANG = { name: "Rang", pins: [{ id: "code:rang:times", name: "Times", typeId: "float", direction: "in" as const }] };

const SPINNER_SOURCE = `/** A Code asset: an Actor class written in TypeScript. */
export default class FT_CodeSpinner extends Actor {
  degreesPerSecond: number = 90;
  blinks = 0;
  blinkTimer: TimerHandle = { Id: 0 };

  constructor() {
    super();
    this.tickEnabled = true;
  }

  override beginPlay() {
    super.beginPlay();
    this.log("FT_CodeSpinner began at", this.degreesPerSecond, "degrees per second");
    // A looping timer whose event is a method: blink runs every quarter second until it clears the timer by its handle.
    this.blinkTimer = Engine.Timers.setTimerByEvent(this.blink, 0.25, true);
  }

  blink() {
    this.blinks += 1;
    this.log("FT_CodeSpinner blink", this.blinks);
    if (this.blinks < 3) return;
    Engine.Timers.clearTimerByHandle(this.blinkTimer);
    this.log("FT_CodeSpinner stopped blinking:", Engine.Timers.doesTimerExistByHandle(this.blinkTimer) ? "still set" : "cleared");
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
    this.log("FT_CodeSpin turns", Engine.Object.getDisplayName(this.owner), "at", this.speed);
    // Set Text on the owner's label runs its Text Changed, which textChanged below hears.
    Engine.Component.getComponent(this.owner, Text3DComponent)?.setText(\`\${this.speed} degrees per second\`);
  }

  /** A component event: runs for the owner's components that change their text, the sending one last. */
  override textChanged(text: string, component: ActorComponent) {
    super.textChanged(text, component);
    this.log("FT_CodeSpin heard", Engine.Object.getDisplayName(component), "say", text);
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

const ALARM_SOURCE = `/** A Code asset with an Event Dispatcher, which graphs call and bind as a graph Class's. */
export default class FT_CodeAlarm extends Actor {
  rang = new EventDispatcher<[times: number]>();

  override beginPlay() {
    super.beginPlay();
    // Its own dispatcher, bound to a method: a graph's Call Rang runs it.
    this.rang.bind(this.heard);
    // A graph Class's dispatcher, bound from Code on another object.
    Engine.Actor.getActorOfClass(FT_CodeHost)?.pinged.bind(this.hostPinged);
  }

  heard(times: number) {
    this.log("FT_CodeAlarm rang", times);
  }

  hostPinged(times: number) {
    this.log("FT_CodeAlarm heard FT_CodeHost pinged", times);
  }
}
`;

const LIBRARY_SOURCE = `/** A Code asset: a Function Library, its methods the library's functions. */
export default class FT_CodeLib extends FunctionLibrary {
  twice(value: number): number {
    return value * 2;
  }
}
`;

const KNOCK_SOURCE = `/** A Code asset whose public methods a graph Class extending it can override. */
export default class FT_CodeKnock extends Actor {
  override beginPlay() {
    super.beginPlay();
    // On an FT_CodeKnocker, this.knock runs the graph Class's override, which calls this version with Call Parent.
    this.log("FT_CodeKnock answers", this.knock(2), "as", this.title());
  }

  knock(times: number): string {
    return "knock x" + times;
  }

  /**
   * The class's own name; no child replaces it.
   * @sealed
   */
  title(): string {
    return "FT_CodeKnock";
  }
}
`;

const DIAL_SOURCE = `/** A Code asset using the components a graph Class extending it adds, as members of this. */
export default class FT_CodeDial extends SceneLayerActor {
  declare readonly level: Slider2DComponent;
  declare readonly reading: Text2DComponent;

  /** A component event: the Slider's value changed, by a drag or from code. */
  override uiValueChanged(value: number, component: ActorComponent) {
    super.uiValueChanged(value, component);
    if (component === this.level) this.reading.text = "Level " + Math.round(value * 100);
  }
}
`;

const PARTS_SOURCE = `/** A Code asset using engine components: their variables and functions, by the names their nodes have. */
export default class FT_CodeParts extends Actor {
  declare readonly movement: MovementComponent;
  declare readonly caption: Text3DComponent;
  declare readonly screen: LayerComponent;

  override async beginPlay() {
    super.beginPlay();
    // A component by its class and by its name in the child Class: the same one.
    Engine.Debug.assertEqual(this.getComponent(MovementComponent), this.movement, "FT_CodeParts finds its Movement by class and by name");
    // Variables: Set and Get. Without gravity, input up lifts it.
    this.movement.maxSpeed = 200;
    this.movement.setMovementInput({ x: 0, y: 1, z: 0 });
    await Engine.Timers.delay(0.25);
    Engine.Debug.assert(this.movement.speed > 0 && this.movement.velocity.y > 0, "FT_CodeParts rises");
    this.movement.stopImmediately();
    Engine.Debug.assertEqual(this.movement.speed, 0, "FT_CodeParts stops");
    this.caption.setText("Speed " + this.movement.maxSpeed);
    // Another object's components: the Slider and 2D Text of the Scene Layer actor the Screen shows.
    const panel = Engine.Casting.castToObject(this.screen.getLayerActor(), FT_CodeDialPanel);
    // A control takes a value once its layer has loaded, for at most ten seconds here; until then Set Value gives false.
    let isSet = panel.level.setValue(0.75);
    for (let wait = 0; !isSet && wait < 100; wait++) {
      await Engine.Timers.delay(0.1);
      isSet = panel.level.setValue(0.75);
    }
    Engine.Debug.assert(isSet, "FT_CodeParts sets the Slider");
    await Engine.Timers.delay(0.1);
    Engine.Debug.assertEqual(panel.reading.text, "Level 75", "FT_CodeDial shows the Slider's value");
    this.log("FT_CodeParts says", this.caption.text, "and", panel.reading.text);
  }
}
`;

/** `FT_CodeDialPanel`: `FT_CodeDial` with the components its code uses. */
export function featureTestCodeDialPanelGraph(): SerializedGraph {
  return {
    ...classGraph({ nodes: [], edges: [] }),
    components: [
      comp("ft-code-dial-level", "2DSliderComponent", { min: 0, max: 1, step: 0, value: 0.25, width: 160, height: 24 }, tfm([0, -20, 0]), { name: "Level" }),
      comp("ft-code-dial-reading", "2DTextComponent", { text: "Level 25", size: 24 }, tfm([0, 20, 0]), { name: "Reading" }),
    ],
  };
}

/** `FT_CodePartsRig`: `FT_CodeParts` with the components its code uses, its Screen showing Class `dialPanelClassId`. */
export function featureTestCodePartsRigGraph(dialPanelClassId: string): SerializedGraph {
  return {
    ...classGraph({ nodes: [], edges: [] }),
    components: [
      meshComp("ft-code-parts-box", "box"),
      comp("ft-code-parts-movement", "MovementComponent", { gravityScale: 0 }),
      comp("ft-code-parts-caption", "Text3DComponent", { text: "", size: m(0.3), alignment: "center" }, tfm([0, 1, 0]), { name: "Caption" }),
      comp("ft-code-parts-screen", "LayerComponent", { layerActorClassId: dialPanelClassId, space: "world", drawSize: [200, 100], pixelsPerUnit: 1 }, tfm([0, 2, 0]), { name: "Screen" }),
    ],
  };
}

/** `FT_CodeKnock`'s Knock as its header lists it: the Code method's member id and pins. */
const KNOCK_PINS: GraphClassMemberPin[] = [
  { name: "exec", typeId: "exec", direction: "in" },
  { name: "then", typeId: "exec", direction: "out" },
  { id: "code:knock:times", name: "Times", typeId: "float", direction: "in" },
  { name: "Return Value", typeId: "string", direction: "out" },
];

/**
 * `FT_CodeKnocker`: overrides `FT_CodeKnock`'s Code method Knock. Its function runs Call Knock Parent (the Code
 * method) and returns its Return Value with " (graph override)" appended, so the Code's own `this.knock(2)` logs both.
 */
export function featureTestCodeKnockerGraph(): SerializedGraph {
  const member: GraphClassMember = {
    id: "ft-code-knocker-knock", kind: "function", name: "Knock", pins: KNOCK_PINS,
    overrides: { classId: FEATURE_TEST_CODE_CLASSES.knock, memberId: "code:knock" },
  };
  const input = gNode(`${member.id}-input`, "flow.function.input", 80, 120, { title: "Input", __protected: true, pins: KNOCK_PINS });
  const output = gNode(`${member.id}-output`, "flow.function.output", 760, 120, { title: "Output", __protected: true, pins: KNOCK_PINS });
  const parent = gNode("ft-code-knocker-parent", "functions.callParent", 300, 120, { title: "Call Knock Parent", memberId: "code:knock", functionName: "Knock", pins: KNOCK_PINS });
  const append = gNode("ft-code-knocker-append", "string.concat", 540, 200, { "default:b": " (graph override)" });
  return classGraph({
    members: [member],
    functionGraphs: {
      [member.id]: {
        nodes: [input, parent, append, output],
        edges: [
          gWire(input.id, "exec", parent.id, "exec"), gWire(parent.id, "then", output.id, "then"),
          gWire(input.id, "code:knock:times", parent.id, "code:knock:times"),
          gWire(parent.id, "Return Value", append.id, "a"), gWire(append.id, "out", output.id, "Return Value"),
        ],
      },
    },
  });
}

/** `FT_CodeReach`'s source, receiving and calling the project's `FT_ScriptScored` Global Event by its Asset Reference. */
export function featureTestCodeReachSource(scored: string): string {
  return `/** A Code asset reaching other objects, classes, libraries, the subsystem, saves and a Global Event from Code. */
export default class FT_CodeReach extends Actor {
  // Typed fields: an Array graphs read, a Map, an object, an asset, an Enum and a Structure.
  history: number[] = [1, 2];
  lookup: Map<string, number> = new Map([["start", 1]]);
  spinner: FT_CodeSpinner | null = null;
  chime: Audio | null = null;
  mode: FT_ScriptSpeedMode = "Fast";
  config: FT_ScriptSpinConfig = { Label: "Reach", Rate: 2 };

  override async beginPlay() {
    super.beginPlay();
    // Another object by its class value: a Code class's field and an engine member, on the reference.
    this.spinner = Engine.Casting.castToObject(Engine.Actor.getActorOfClass(FT_CodeSpinner), FT_CodeSpinner);
    this.log("FT_CodeReach sees FT_CodeSpinner at", this.spinner?.degreesPerSecond, "hidden", this.spinner?.isActorHiddenInGame());
    // A graph Class's variable and function, on an object Code creates.
    const data = Engine.Object.createObject(FT_ScriptDataObject);
    data.note = "Written by Code";
    this.log("FT_CodeReach reads FT_ScriptDataObject", data.describeObject());
    // A graph Class's custom event, called as a function with its input.
    data.stamp("Stamped by Code");
    this.log("FT_CodeReach stamps FT_ScriptDataObject", data.note);
    // A graph and a Code Function Library, by their names.
    this.log("FT_CodeReach libraries", Math.round(FT_ScriptMathLib.wave(0.5, 2) * 100) / 100, FT_CodeLib.twice(21));
    // A Script Interface on any object, and the Game Subsystem's function and variable.
    this.log("FT_CodeReach asks", Engine.Interfaces.call(Engine.Actor.getActorOfClass(FT_CodeDescribed), FT_ScriptDescribable, "describe"));
    const score = Engine.Subsystems.get(FT_GameScoreSubsystem);
    score?.addScore(5);
    this.log("FT_CodeReach scored", score?.score);
    // The default Save Game's fields by name.
    const visits = Engine.SaveGame.getSaveField<number>("Visits");
    Engine.SaveGame.setSaveField("BestScore", visits * 10);
    this.lookup.set("visits", visits);
    this.log("FT_CodeReach saved BestScore", Engine.SaveGame.getSaveField<number>("BestScore"), "from", this.lookup.get("visits"), "visits");
    // An Engine.Math overload: a Vector2 and a number give a Vector2; the Enum and Structure fields as Code holds them.
    const sum = Engine.Math.add({ x: 1, y: 2 }, 3);
    this.log("FT_CodeReach adds", sum.x, sum.y, this.mode, this.config.Label, this.config.Rate);
    // A Global Event, received on this object and called from Code; then a latent engine function.
    Engine.GlobalEvents.bind<{ Points: number; Source: string }>("${scored}", (fields) => this.log("FT_CodeReach heard Scored", fields.Points, "from", fields.Source));
    Engine.GlobalEvents.call("${scored}", { Points: 7, Source: "FT_CodeReach" });
    await Engine.Timers.delay(0.25);
    this.log("FT_CodeReach waited a quarter second");
  }

  /** A typed parameter: ft_code's graph calls it with 5, then reads History, an Array field, from its graph. */
  remember(value: number): number {
    this.history = [...this.history, value];
    return this.history.length;
  }
}
`;
}

/**
 * `FT_CodeInput`'s source for the project's `FT_ScriptPulse` Input Action and `FT_ScriptNudge` Input Axis, by their
 * Asset References: input in Code, which does nothing until one of them is pressed.
 */
export function featureTestCodeInputSource(pulse: string, nudge: string): string {
  return `/** A Code asset run by a Code Component: the Pulse action and the Nudge axis, in code. */
export default class FT_CodeInput extends ActorComponent {
  pulses = 0;
  lastPulseSeconds = 0;

  constructor() {
    super();
    this.tickEnabled = true;
  }

  override beginPlay() {
    super.beginPlay();
    // Event Input Action in code: started and released run when the event node's pins would.
    Engine.Input.bindAction("${pulse}", {
      started: () => {
        this.pulses += 1;
        this.log("FT_CodeInput pulse", this.pulses);
      },
      released: (input) => {
        this.lastPulseSeconds = input.lastHeldSeconds;
      },
    });
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    // Reading input: the Nudge axis this tick (zero while nothing is pressed), twice as far with Left Shift held.
    const nudge = Engine.Input.getAxisValue<HapticVector2>("${nudge}").value;
    if (nudge.x === 0 && nudge.y === 0) return;
    const speed = Engine.Input.isKeyDown("ShiftLeft") ? 200 : 100;
    Engine.Transform.addActorWorldOffset(this.owner, { x: nudge.x * speed * deltaSeconds, y: nudge.y * speed * deltaSeconds, z: 0 });
  }

  override destroyed() {
    super.destroyed();
  }
}
`;
}

/** The showcase's sources, by class id. */
export const FEATURE_TEST_CODE_SOURCES = {
  [FEATURE_TEST_CODE_CLASSES.spinner]: SPINNER_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.spin]: SPIN_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.hop]: HOP_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.echo]: ECHO_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.described]: DESCRIBED_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.wave]: WAVE_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.alarm]: ALARM_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.library]: LIBRARY_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.knock]: KNOCK_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.dial]: DIAL_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.parts]: PARTS_SOURCE,
} as const;

/**
 * `FT_CodeHost`: a box, a Text 3D named Label, a Code Component bound to `FT_CodeSpin` (`spinGuid`) whose own Speed
 * replaces the class's 45, one bound to `FT_CodeInput` (`inputGuid`), and the Event Dispatcher Pinged.
 */
export function featureTestCodeHostGraph(spinGuid: string, inputGuid: string): SerializedGraph {
  return {
    ...classGraph({ nodes: [], edges: [], members: [FEATURE_TEST_CODE_HOST_PINGED] }),
    components: [
      meshComp("ft-code-host-box", "box"),
      // The Spin component writes its speed here and hears the Text Changed.
      comp("ft-code-host-label", "Text3DComponent", { text: "", size: m(0.3), alignment: "center" }, tfm([0, 1.2, 0]), { name: "Label" }),
      // The component's own Speed replaces the class's 45.
      { ...comp("ft-code-host-spin", "CodeComponent", { codeGuid: spinGuid }, undefined, { name: "Spin" }), variables: { "code:speed": 120 } },
      // Input in Code: nothing moves until FT_ScriptNudge or FT_ScriptPulse is pressed.
      comp("ft-code-host-input", "CodeComponent", { codeGuid: inputGuid }, undefined, { name: "Input" }),
    ],
  };
}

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
 * whose Label it reports, and last spawns `FT_CodeKnocker`, whose graph override of its Code parent's Knock the Code runs,
 * and `FT_CodePartsRig`, whose Code parent uses its components.
 */
export function featureTestCodeCommandGraph(describableGuid: string): SerializedGraph {
  const spinnerAt = zonePoint("scripting", [-6, 1, -4]);
  const hostAt = zonePoint("scripting", [-4, 1, -4]);
  const hopperAt = zonePoint("scripting", [-2, 1, -4]);
  const describedAt = zonePoint("scripting", [0, 1, -4]);
  const waveAt = zonePoint("scripting", [2, 1, -4]);
  const alarmAt = zonePoint("scripting", [4, 1, -4]);
  const reachAt = zonePoint("scripting", [6, 1, -4]);
  const knockerAt = zonePoint("scripting", [8, 1, -4]);
  const partsAt = zonePoint("scripting", [10, 1, -4]);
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
        memberId: "code:boost", functionName: "Boost", classId: FEATURE_TEST_CODE_CLASSES.spinner, implicitSelf: false,
        pins: [{ id: "code:boost:factor", name: "Factor", typeId: "float", direction: "in" }, { name: "Return Value", typeId: "float", direction: "out" }],
        "default:code:boost:factor": 2,
      }),
      gNode("described", "actor.spawn", 1200, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.described, "default:transform": transform(describedAt) }),
      gNode("wave", "actor.spawn", 1440, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.wave, "default:transform": transform(waveAt) }),
      // A Code class's Event Dispatcher, called from a graph: the method the Alarm bound runs.
      gNode("alarm", "actor.spawn", 1680, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.alarm, "default:transform": transform(alarmAt) }),
      gNode("rang", "flow.dispatcher.call", 1920, 0, {
        title: "Call Rang", memberId: "code:rang", name: ALARM_RANG.name, classId: FEATURE_TEST_CODE_CLASSES.alarm, implicitSelf: false, pins: ALARM_RANG.pins, "default:code:rang:times": 3,
      }),
      // A graph Class's dispatcher, which the Alarm bound from Code.
      gNode("pinged", "flow.dispatcher.call", 2160, 0, {
        title: `Call ${FEATURE_TEST_CODE_HOST_PINGED.name}`, memberId: FEATURE_TEST_CODE_HOST_PINGED.id, name: FEATURE_TEST_CODE_HOST_PINGED.name, classId: FEATURE_TEST_CODE_CLASSES.host,
        implicitSelf: false, pins: FEATURE_TEST_CODE_HOST_PINGED.pins, "default:Times": 2,
      }),
      // Call Interface on a Code object: its describe method answers, as a graph implementation would.
      gNode("describe", "interface.call", 2400, 0, {
        title: `Call Interface ${FEATURE_TEST_DESCRIBE.method}`, interfaceGuid: describableGuid, method: FEATURE_TEST_DESCRIBE.method,
        implicitSelf: false, pins: FEATURE_TEST_DESCRIBE.pins,
      }),
      // A Code class reaching graphs from Code; its typed method called from a graph, and its Array field read by one.
      gNode("reach", "actor.spawn", 2640, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.reach, "default:transform": transform(reachAt) }),
      gNode("remember", "functions.call", 2880, 0, {
        memberId: "code:remember", functionName: "Remember", classId: FEATURE_TEST_CODE_CLASSES.reach, implicitSelf: false,
        pins: [{ id: "code:remember:value", name: "Value", typeId: "float", direction: "in" }, { name: "Return Value", typeId: "float", direction: "out" }],
        "default:code:remember:value": 5,
      }),
      // A graph Class overriding its Code parent's method: the Code's own this.knock runs the override.
      gNode("knocker", "actor.spawn", 3360, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.knocker, "default:transform": transform(knockerAt) }),
      // A graph Class whose Code parent uses its components by name.
      gNode("parts", "actor.spawn", 3600, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.partsRig, "default:transform": transform(partsAt) }),
      gNode("history", "variables.get", 2880, 240, { variableName: "History", variableId: "code:history", typeId: "float", container: "array", classId: FEATURE_TEST_CODE_CLASSES.reach, implicitSelf: false }),
      gNode("history-length", "array.length", 3120, 240),
      gNode("report-text", "string.format", 3120, 400, {
        "default:format": "Spawned FT_CodeSpinner, FT_CodeHost and FT_CodeHopper; boosted FT_CodeSpinner; rang FT_CodeAlarm; FT_CodeDescribed is {label}; FT_CodeReach remembers {remembered}",
      }),
      gNode("report", "debug.reportCommand", 3840, 0, { "default:success": true }),
    ],
    edges: [
      gExec("run", "spinner"), gExec("spinner", "host"), gExec("host", "hopper"), gExec("hopper", "boost"), gExec("boost", "described"),
      gExec("described", "wave"), gExec("wave", "alarm"), gExec("alarm", "rang"), gExec("rang", "pinged"), gExec("pinged", "describe"),
      gExec("describe", "reach"), gExec("reach", "remember"), gExec("remember", "knocker"), gExec("knocker", "parts"), gExec("parts", "report"),
      gWire("reach", "out", "remember", "target"),
      gWire("reach", "out", "history", "target"),
      gWire("history", "value", "history-length", "array"),
      gWire("history-length", "out", "report-text", "arg:remembered"),
      gWire("spinner", "out", "boost", "target"),
      gWire("alarm", "out", "rang", "target"),
      gWire("host", "out", "pinged", "target"),
      gWire("described", "out", "describe", "target"),
      gWire("describe", "Label", "report-text", "arg:label"),
      gWire("report-text", "out", "report", "output"),
    ],
  });
}

/**
 * The Code showcase: an Actor Code asset, two Actor Component Code assets run by Code Components on a
 * Class (one of them handling input through `Engine.Input`), a Behaviour Tree task Code asset in the tree of a third
 * Class, a Code Actor implementing the Script Interface
 * `FT_ScriptDescribable`, one calling the graph Function Library `FT_ScriptMathLib` and one with an Event Dispatcher
 * that also binds the Host's, the `ft_code` command that spawns them in the Scripting zone, waits for the Spinner's async
 * Boost, calls both dispatchers and Calls Interface Describe on the Code one, a graph Class overriding a Code
 * class's method (`FT_CodeKnocker` of `FT_CodeKnock`), one with components its Code parent uses (`FT_CodePartsRig` of
 * `FT_CodeParts`, showing `FT_CodeDialPanel` of `FT_CodeDial`), and the Code Debug Command `ft_code_echo`. Code runs only in a
 * trusted project (the starter is), and the headless scene gate makes no Workspace Trust decision,
 * so nothing a gated scene loads holds Code: the command Class loads only when the command runs
 * (feature-test.md Known gaps).
 */
export async function buildFeatureTestCode(ctx: FeatureTestContext): Promise<void> {
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.spinner}.code.hasset`,
    { ...createDefaultCodeAsset(SPINNER_SOURCE) }, { parentClass: "Actor" });
  const spin = await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.spin}.code.hasset`,
    { ...createDefaultCodeAsset(SPIN_SOURCE) }, { parentClass: "ActorComponent" });
  const projectAsset = (type: string, name: string) => {
    const asset = ctx.registry.list().find((entry) => entry.rootId === "project" && entry.header.type === type && entry.header.name === name);
    return formatAssetReference({ guid: requireRef(asset?.header.guid, `the ${name} ${type}`), path: asset!.path });
  };
  const inputAsset = (type: "InputAction" | "InputAxis", name: string) => projectAsset(type, name);
  const input = await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.input}.code.hasset`,
    { ...createDefaultCodeAsset(featureTestCodeInputSource(inputAsset("InputAction", "FT_ScriptPulse"), inputAsset("InputAxis", "FT_ScriptNudge"))) },
    { parentClass: "ActorComponent" });
  await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.host, parentClass: "Actor", graph: featureTestCodeHostGraph(spin.guid, input.guid) });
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
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.alarm}.code.hasset`,
    { ...createDefaultCodeAsset(ALARM_SOURCE) }, { parentClass: "Actor" });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.library}.code.hasset`,
    { ...createDefaultCodeAsset(LIBRARY_SOURCE) }, { parentClass: "FunctionLibrary" });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.knock}.code.hasset`,
    { ...createDefaultCodeAsset(KNOCK_SOURCE) }, { parentClass: "Actor" });
  await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.knocker, parentClass: FEATURE_TEST_CODE_CLASSES.knock, graph: featureTestCodeKnockerGraph() });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.dial}.code.hasset`,
    { ...createDefaultCodeAsset(DIAL_SOURCE) }, { parentClass: "SceneLayerActor" });
  const dialPanel = await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.dialPanel, parentClass: FEATURE_TEST_CODE_CLASSES.dial, graph: featureTestCodeDialPanelGraph() });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.parts}.code.hasset`,
    { ...createDefaultCodeAsset(PARTS_SOURCE) }, { parentClass: "Actor" });
  await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.partsRig, parentClass: FEATURE_TEST_CODE_CLASSES.parts, graph: featureTestCodePartsRigGraph(dialPanel.classId) });
  const scored = projectAsset("GlobalEvent", "FT_ScriptScored");
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.reach}.code.hasset`,
    { ...createDefaultCodeAsset(featureTestCodeReachSource(scored)) }, { parentClass: "Actor" });
  const commandGraph = featureTestCodeCommandGraph(featureTestDescribableInterface(ctx));
  await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.command, parentClass: "DebugCommand", graph: commandGraph });
  await ctx.saveDocument("code", CODE_FOLDER, `${FEATURE_TEST_CODE_CLASSES.echo}.code.hasset`,
    { ...createDefaultCodeAsset(ECHO_SOURCE) }, { parentClass: "DebugCommand" });
}
