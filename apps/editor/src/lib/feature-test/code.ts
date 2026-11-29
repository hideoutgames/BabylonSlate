import { createDefaultCodeAsset, type SerializedGraph } from "@haptic/core";
import { comp, meshComp, type FeatureTestContext } from "./context";
import { classGraph, gExec, gNode } from "./graph";
import { zonePoint } from "./layout";

const CODE_FOLDER = "Code";

/** Class ids of the Code showcase (`ft_code`). */
export const FEATURE_TEST_CODE_CLASSES = {
  /** Code asset, Actor: rotates its actor each tick at its Degrees Per Second, and logs on Begin Play. */
  spinner: "FT_CodeSpinner",
  /** Code asset, Actor Component: turns its owner and counts the seconds it turned. */
  spin: "FT_CodeSpin",
  /** Class with a box and a Code Component bound to `FT_CodeSpin`, overriding its Speed. */
  host: "FT_CodeHost",
  /** `ft_code`: spawns the Spinner and the Host in the Scripting zone. */
  command: "FT_CodeCommand",
} as const;

const SPINNER_SOURCE = `/** A Code asset: an Actor class written in TypeScript. */
export default class FT_CodeSpinner extends Actor {
  degreesPerSecond: number = 90;

  beginPlay() {
    super.beginPlay();
    this.log("FT_CodeSpinner began at", this.degreesPerSecond, "degrees per second");
  }

  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.ctx.addActorLocalRotation(this.self, { yaw: this.degreesPerSecond * deltaSeconds });
  }

  destroyed() {
    super.destroyed();
  }
}
`;

const SPIN_SOURCE = `/** A Code asset run by a Code Component: turns the actor it is on. */
export default class FT_CodeSpin extends ActorComponent {
  speed: number = 45;
  turnedSeconds = 0;

  beginPlay() {
    super.beginPlay();
    this.log("FT_CodeSpin turns", this.owner?.getVariable("name"), "at", this.speed);
  }

  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.ctx.addActorLocalRotation(this.owner, { pitch: this.speed * deltaSeconds });
    this.turnedSeconds += deltaSeconds;
  }

  destroyed() {
    super.destroyed();
  }
}
`;

/** The showcase's sources, by class id. */
export const FEATURE_TEST_CODE_SOURCES = {
  [FEATURE_TEST_CODE_CLASSES.spinner]: SPINNER_SOURCE,
  [FEATURE_TEST_CODE_CLASSES.spin]: SPIN_SOURCE,
} as const;

/**
 * The Code showcase: an Actor Code asset, an Actor Component Code asset run by a Code Component on a
 * Class, and the `ft_code` command that spawns both in the Scripting zone. Code runs only in a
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
  const spinnerAt = zonePoint("scripting", [-6, 1, -4]);
  const hostAt = zonePoint("scripting", [-4, 1, -4]);
  const transform = (position: readonly number[]) => ({
    position: { x: position[0], y: position[1], z: position[2] }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
  });
  const commandGraph = classGraph({
    nodes: [
      gNode("run", "flow.event.commandRun", 0, 0, { commandName: "ft_code", description: "Spawn the Code showcase in the Scripting zone", category: "FeatureTest", parameters: [] }),
      gNode("spinner", "actor.spawn", 240, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.spinner, "default:transform": transform(spinnerAt) }),
      gNode("host", "actor.spawn", 480, 0, { "default:classId": FEATURE_TEST_CODE_CLASSES.host, "default:transform": transform(hostAt) }),
      gNode("report", "debug.reportCommand", 720, 0, { "default:success": true, "default:output": "Spawned FT_CodeSpinner and FT_CodeHost" }),
    ],
    edges: [gExec("run", "spinner"), gExec("spinner", "host"), gExec("host", "report")],
  });
  await ctx.saveClass({ folder: CODE_FOLDER, name: FEATURE_TEST_CODE_CLASSES.command, parentClass: "DebugCommand", graph: commandGraph });
}
