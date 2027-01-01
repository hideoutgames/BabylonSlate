import { createDefaultScene, type SerializedComponent, type SerializedGraph } from "@haptic/core";
import { actor, comp, SCENE_SAVE_ORDER, tf, type FeatureTestContext, type Vec3 } from "./context";
import { classGraph, getVar, gExec, gNode, gWire, varMember } from "./graph";

/** The Sprite workload: a crowd that `ft_sprites` spawns, with see-through Sprites under as many of them as asked for. */
export const FEATURE_TEST_SPRITE_SCENE_NAME = "FT_Sprites";

const FOLDER = "2D";
const CLASS = { solid: "FT_SpritesSolid", shade: "FT_SpritesShade", walker: "FT_SpritesWalker", mover: "FT_SpritesMover", command: "FT_SpritesCommand" } as const;
/** What a crowd is of: each is removed by the next. */
const CROWD = ["solid", "shade", "walker"] as const;
/** World units, which are pixels here: the view, and the grid of 1,000 places over it, so close that neighbours overlap. */
const VIEW = { width: 1600, height: 900 } as const;
const GRID = { columns: 40, spacingX: 38, spacingY: 34, left: -741, bottom: -408 } as const;
/** What `ft_sprites` spawns without arguments: the workload the order's cost is measured with. */
const DEFAULTS = { count: 1000, covered: 10 } as const;
/** So many of the covered ones circle with what covers them, as characters over their shadows do. */
const WALKERS = 5;

/** A Class whose actor Tick turns about Z at `rate` degrees a second. */
export function turningGraph(rate: ReturnType<typeof varMember>, components: SerializedComponent[]): SerializedGraph {
  return classGraph({
    members: [rate],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-spin-rate", rate, 0, 160),
      gNode("degrees", "math.mul", 240, 120),
      gNode("roll", "struct.makeRotator", 460, 120, { "default:pitch": 0, "default:yaw": 0 }),
      gNode("self", "actor.getSelf", 240, 300),
      gNode("current", "transform.getRotation", 460, 300),
      gNode("combine", "rotator.combine", 700, 200),
      gNode("turn", "transform.setRotation", 940, 0),
    ],
    edges: [
      gExec("tick", "turn"),
      gWire("tick", "deltaSeconds", "degrees", "a"),
      gWire("get-spin-rate", "value", "degrees", "b"),
      gWire("degrees", "out", "roll", "roll"),
      gWire("self", "out", "current", "target"),
      gWire("self", "out", "turn", "target"),
      gWire("current", "out", "combine", "a"),
      gWire("roll", "out", "combine", "b"),
      gWire("combine", "out", "turn", "rotation"),
    ],
  });
}

/**
 * `FT_Sprites`: a robot that circles, so that something moves in every frame, and room for the crowd `ft_sprites` spawns.
 * Nothing in it is see-through until then, so a crowd with none covered measures just that.
 */
export async function buildFeatureTestSpriteCrowd(ctx: FeatureTestContext, robot: string): Promise<void> {
  const sprite = (id: string, orderInLayer: number, alpha = 1, at: Vec3 = [0, 0, 0]) =>
    comp(id, "SpriteComponent", { assetGuid: robot, sortingLayer: "Default", orderInLayer, shadingMode: "unlit", ...(alpha < 1 ? { tint: [0.4, 0.5, 1, alpha] } : {}) }, tf(at));
  const save = async (name: string, components: SerializedComponent[]) =>
    (await ctx.saveClass({ folder: FOLDER, name, parentClass: "Actor", graph: classGraph({ actorDefaults: { eventTick: "disabled" }, components, nodes: [], edges: [] }) })).classId;
  await save(CLASS.solid, [sprite("prefab-solid", 1)]);
  await save(CLASS.shade, [sprite("prefab-shade", 0, 0.5)]);
  const moving = [sprite("prefab-mover", 2, 1, [300, 0, 0])];
  const spinRate = varMember("ft-sprites-var-spin-rate", "SpinRate", "float", 30, { category: "Orbit" });
  // Within half a robot of its place, so that it stays over others.
  await ctx.saveClass({ folder: FOLDER, name: CLASS.walker, parentClass: "Actor", graph: turningGraph(varMember("ft-sprites-var-walk-rate", "WalkRate", "float", 90, { category: "Orbit" }), [sprite("prefab-walker-shade", 0, 0.5, [16, 0, 0]), sprite("prefab-walker", 1, 1, [16, 0, 0])]) });
  const mover = await ctx.saveClass({ folder: FOLDER, name: CLASS.mover, parentClass: "Actor", graph: turningGraph(spinRate, moving) });
  await saveCrowdCommand(ctx);

  const scene = createDefaultScene("2d");
  scene.name = FEATURE_TEST_SPRITE_SCENE_NAME;
  scene.settings = {
    ...scene.settings,
    physicsWorld: "2d",
    environmentColor: [0.12, 0.14, 0.18],
    defaultCameraActorId: null,
    cameraBounds2D: { ...VIEW },
    cameraLocation2D: [0, 0],
  };
  scene.actors = scene.actors.filter((entry) => !entry.components.some((component) => component.classId === "CameraComponent"));
  ctx.addActor(actor("ft-sprites-mover", "Circling Robot", tf([0, 0, 0]), moving.map((component) => ({ ...component, id: `ft-sprites-mover-${component.id}` })), { classId: mover.classId }), { scene });
  await ctx.addSceneDocument({ kind: "scene", folder: "Scenes", name: FEATURE_TEST_SPRITE_SCENE_NAME, content: scene, order: SCENE_SAVE_ORDER.scene });
}

/**
 * `ft_sprites <count> <covered>`: `count` opaque Sprites over the view, a see-through one under each of the first
 * `covered`, in place of the crowd before: a Benchmark runs its lines again after each profile's. The first five covered
 * circle, each in one actor with what covers it.
 */
async function saveCrowdCommand(ctx: FeatureTestContext): Promise<void> {
  const graph = classGraph({
    nodes: [
      gNode("run", "flow.event.commandRun", 0, 0, {
        commandName: "ft_sprites", description: "Spawn a crowd of Sprites over the view of FT_Sprites, see-through ones under some of them", category: "FeatureTest",
        parameters: [{ name: "count", type: "int", optional: true, defaultValue: DEFAULTS.count }, { name: "covered", type: "int", optional: true, defaultValue: DEFAULTS.covered }],
      }),
      ...CROWD.flatMap((name, index) => [
        gNode(`old-${name}`, "actor.getAllOfClass", index * 760 - 2240, -260, { "default:classId": CLASS[name] }),
        gNode(`each-${name}`, "flow.forEach", index * 760 - 2000, -440),
        gNode(`remove-${name}`, "actor.destroy", index * 760 - 1760, -260),
      ]),
      gNode("last-index", "math.sub", 220, 200, { aType: "int", bType: "int", "default:b": 1 }),
      gNode("loop", "flow.forLoop", 440, 0, { "default:firstIndex": 0 }),
      gNode("column", "math.mod", 680, 220, { aType: "int", bType: "int", "default:b": GRID.columns }),
      gNode("row", "math.div", 680, 360, { aType: "int", bType: "int", "default:b": GRID.columns }),
      gNode("x-step", "math.mul", 900, 220, { "default:b": GRID.spacingX }),
      gNode("x", "math.add", 1120, 220, { "default:b": GRID.left }),
      gNode("y-step", "math.mul", 900, 360, { "default:b": GRID.spacingY }),
      gNode("y", "math.add", 1120, 360, { "default:b": GRID.bottom }),
      gNode("location", "vector.make3", 1340, 280, { "default:z": 0 }),
      gNode("pose", "struct.makeTransform", 1560, 280, { "default:rotation": { pitch: 0, yaw: 0, roll: 0 } }),
      gNode("is-covered", "math.less", 680, 520),
      gNode("covered-branch", "flow.branch", 1560, 0),
      gNode("is-walking", "math.less", 900, 820, { aType: "int", bType: "int", "default:b": WALKERS }),
      gNode("walking-branch", "flow.branch", 1800, -300),
      gNode("spawn-walker", "actor.spawn", 2060, -460, { "default:classId": CLASS.walker, preloadClass: true }),
      gNode("spawn-shade", "actor.spawn", 2060, -200, { "default:classId": CLASS.shade, preloadClass: true }),
      gNode("spawn-solid", "actor.spawn", 2340, 60, { "default:classId": CLASS.solid, preloadClass: true }),
      gNode("report", "debug.reportCommand", 900, 560, { "default:success": true, "default:output": "The crowd stands" }),
    ],
    edges: [
      gExec("run", "each-solid"),
      ...CROWD.flatMap((name) => [
        gWire(`old-${name}`, "out", `each-${name}`, "array"),
        gWire(`each-${name}`, "loopBody", `remove-${name}`, "execIn"),
        gWire(`each-${name}`, "element", `remove-${name}`, "target"),
      ]),
      gWire("each-solid", "completed", "each-shade", "execIn"),
      gWire("each-shade", "completed", "each-walker", "execIn"),
      gWire("each-walker", "completed", "loop", "execIn"),
      gWire("run", "count", "last-index", "a"),
      gWire("last-index", "out", "loop", "lastIndex"),
      gWire("loop", "loopBody", "covered-branch", "execIn"),
      gWire("loop", "completed", "report", "execIn"),
      gWire("loop", "index", "column", "a"),
      gWire("loop", "index", "row", "a"),
      gWire("loop", "index", "is-covered", "a"),
      gWire("run", "covered", "is-covered", "b"),
      gWire("column", "out", "x-step", "a"),
      gWire("x-step", "out", "x", "a"),
      gWire("row", "out", "y-step", "a"),
      gWire("y-step", "out", "y", "a"),
      gWire("x", "out", "location", "x"),
      gWire("y", "out", "location", "y"),
      gWire("location", "out", "pose", "location"),
      gWire("is-covered", "out", "covered-branch", "condition"),
      gWire("loop", "index", "is-walking", "a"),
      gWire("is-walking", "out", "walking-branch", "condition"),
      gWire("covered-branch", "true", "walking-branch", "execIn"),
      gWire("walking-branch", "true", "spawn-walker", "execIn"),
      gWire("walking-branch", "false", "spawn-shade", "execIn"),
      gWire("pose", "out", "spawn-walker", "transform"),
      gWire("covered-branch", "false", "spawn-solid", "execIn"),
      gExec("spawn-shade", "spawn-solid"),
      gWire("pose", "out", "spawn-shade", "transform"),
      gWire("pose", "out", "spawn-solid", "transform"),
    ],
  });
  await ctx.saveClass({ folder: FOLDER, name: CLASS.command, parentClass: "DebugCommand", graph });
}
