import type { RuntimeNavigation } from "./runtime-navigation";
import type { ScriptHostServices } from "./script-host";

interface NavigationHostDeps {
  navigation(): Pick<RuntimeNavigation, "findPath" | "beginMove" | "stopAgent" |
    "closestNavigablePoint" | "randomPointInRadius" | "addObstacle" | "removeObstacle" | "building">;
  /** Moves of an actor spawned during this tick phase wait until it has entered the world. */
  runOnceSpawned: NonNullable<ScriptHostServices["runOnceSpawned"]>;
}

/** Script navigation calls: paths, agent targets, navigable points and dynamic obstacles. */
export function createNavigationHostBindings(deps: NavigationHostDeps): Pick<ScriptHostServices,
  "findPathTo" | "moveTo" | "stopMovement" | "isPathValid" | "getClosestNavigablePoint" |
  "getRandomPointInRadius" | "addObstacle" | "removeObstacle" | "isNavigationBeingBuilt"> {
  return {
    findPathTo: (from, to) => deps.navigation().findPath(from, to),
    moveTo: (actor, destination, track) => deps.navigation().beginMove(actor?.guid ?? null, destination, track === true,
      actor && !actor.world ? (start) => deps.runOnceSpawned(actor, start) : undefined),
    stopMovement: (actor) => {
      if (!actor) return;
      const stop = () => deps.navigation().stopAgent(actor.guid);
      if (!deps.runOnceSpawned(actor, stop)) stop();
    },
    // A path reaches its goal or is empty; one point means the goal is the start.
    isPathValid: (from, to) => deps.navigation().findPath(from, to).length > 0,
    isNavigationBeingBuilt: () => deps.navigation().building,
    getClosestNavigablePoint: (point) => deps.navigation().closestNavigablePoint(point),
    getRandomPointInRadius: (center, radius) => deps.navigation().randomPointInRadius(center, radius),
    addObstacle: (kind, pose, size) =>
      deps.navigation().addObstacle(kind === "cylinder" ? "cylinder" : "box", pose, size),
    removeObstacle: (id) => {
      deps.navigation().removeObstacle(id);
    },
  };
}
