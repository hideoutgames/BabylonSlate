import {
  pin,
  type NodeDefinition,
  EXEC,
  VEC3,
  BOOL,
  FLOAT,
  STRING,
  arrayOf,
  enumRef,
  ENGINE_MOVE_TO_RESULT_ENUM_ID,
  ENGINE_NAV_OBSTACLE_KIND_ENUM_ID,
} from "@haptic/scripting";
import { selfActorPin } from "./self-pin";

/**
 * A navigation point query: the host returns null on a miss. Found reports
 * the miss and the Vector3 output stays a zero vector, never null.
 */
function emitNavPoint(
  ctx: Parameters<NodeDefinition["codegen"]>[0],
  pointPin: string,
  query: string,
): void {
  const point = ctx.output(pointPin);
  const found = ctx.output("found");
  ctx.emit(
    `{ const __point = ${query}; ${found} = __point != null; ${point} = __point ?? { x: 0, y: 0, z: 0 }; }`,
  );
}

/** Navigation query and crowd nodes — sync on the calling execution pin (P11). */
export const navigationNodes: NodeDefinition[] = [
  {
    id: "navigation.findPathTo",
    title: "Find Path to",
    searchAliases: ["pathfind"],
    category: "navigation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("from", "from", "in", VEC3),
      pin("to", "to", "in", VEC3),
      pin("path", "path", "out", arrayOf(VEC3)),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `${ctx.output("path")} = ctx.findPathTo(${ctx.input("from")}, ${ctx.input("to")});`,
      );
    },
  },
  {
    id: "navigation.moveTo",
    title: "Move to",
    category: "navigation",
    // Latent only while On Finished is wired: unwired, it compiles to the plain call and never waits. Without its Target
    // the move is over at once, and On Finished runs in the next tick with Failed.
    latent: true,
    latentOutput: "onFinished",
    runsWithoutSubject: true,
    // Code calls it for the move alone, as the first output does.
    nodeApiOmits: ["onFinished", "result"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      // Skipped, no move takes place: Result then reads None, its type's default.
      { ...pin("onFinished", "On Finished", "out", EXEC), runsWhenSkipped: true as const },
      selfActorPin("target"),
      pin("destination", "destination", "in", VEC3),
      pin("result", "Result", "out", enumRef(ENGINE_MOVE_TO_RESULT_ENUM_ID)),
    ],
    codegen: (ctx) => {
      const result = ctx.output("result");
      const target = ctx.input("target");
      const destination = ctx.input("destination");
      // Result reads None until On Finished runs, so the instant output never sees an outcome.
      ctx.emit(`${result} = "None";`);
      if (!ctx.runOutputIf || !ctx.forkOutputIf || !ctx.joinOutput || !ctx.hasOutputConsumer?.("onFinished")) {
        ctx.emit(`ctx.moveTo(${target}, ${destination});`);
        return;
      }
      ctx.requestAsync();
      // On Finished starts the move and waits on its own for its end (never in this tick), while the first output runs
      // now, and whatever it waits for does not hold On Finished back. The entry ends once both have. None: the actor
      // whose graph this is left.
      const finished = ctx.forkOutputIf(`(${result} = (yield ctx.waitMoveTo(ctx.moveTo(${target}, ${destination}, true)))) !== "None"`, "onFinished");
      ctx.runOutputIf("true", "execOut");
      ctx.joinOutput(finished);
    },
  },
  {
    id: "navigation.stopMovement",
    title: "Stop Movement",
    category: "navigation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target"),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.stopMovement(${ctx.input("target")});`);
    },
  },
  {
    id: "navigation.isPathValid",
    title: "Is Path Valid",
    category: "navigation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("from", "from", "in", VEC3),
      pin("to", "to", "in", VEC3),
      pin("valid", "valid", "out", BOOL),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `${ctx.output("valid")} = ctx.isPathValid(${ctx.input("from")}, ${ctx.input("to")});`,
      );
    },
  },
  {
    id: "navigation.isNavigationBeingBuilt",
    title: "Is Navigation Being Built",
    category: "navigation",
    pure: true,
    pins: () => [pin("building", "Being Built", "out", BOOL)],
    codegen: () => ({ building: "ctx.isNavigationBeingBuilt()" }),
  },
  {
    id: "navigation.getClosestNavigablePoint",
    title: "Get Closest Navigable Point",
    category: "navigation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("point", "point", "in", VEC3),
      pin("closest", "closest", "out", VEC3),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => {
      emitNavPoint(ctx, "closest", `ctx.getClosestNavigablePoint(${ctx.input("point")})`);
    },
  },
  {
    id: "navigation.getRandomPointInRadius",
    title: "Get Random Point in Radius",
    category: "navigation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("center", "center", "in", VEC3),
      pin("radius", "radius", "in", FLOAT),
      pin("point", "point", "out", VEC3),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => {
      emitNavPoint(ctx, "point", `ctx.getRandomPointInRadius(${ctx.input("center")}, ${ctx.input("radius")})`);
    },
  },
  {
    id: "navigation.addObstacle",
    title: "Add Obstacle",
    category: "navigation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("kind", "kind", "in", enumRef(ENGINE_NAV_OBSTACLE_KIND_ENUM_ID), "data", false, "box"),
      pin("pose", "pose", "in", VEC3),
      pin("size", "size", "in", VEC3),
      pin("id", "id", "out", STRING),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `${ctx.output("id")} = ctx.addObstacle(${ctx.input("kind")}, ${ctx.input("pose")}, ${ctx.input("size")});`,
      );
    },
  },
  {
    id: "navigation.removeObstacle",
    title: "Remove Obstacle",
    category: "navigation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("id", "id", "in", STRING),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.removeObstacle(${ctx.input("id")});`);
    },
  },
];
