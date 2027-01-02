import { diagnostic, type Diagnostic } from "@haptic/scripting";
import type { PhysicsActorLike } from "@haptic/physics";
import { componentScriptNames } from "./component-graph-members";

/** Components an actor uses one of, the first in its list, with the name of each. */
const SINGLE_COMPONENTS: ReadonlyMap<string, string> = new Map([
  ["RenderTargetCaptureComponent", "Render Target Capture"], ["RigidBodyComponent", "Rigid Body"], ["NavAgentComponent", "Nav Agent"],
  ["SceneStreamingComponent", "Scene Streaming"],
]);

/** What to do where a child actor is no place for it: a streamed Scene loads on a Scene Streaming actor. */
const INSTEAD: Readonly<Record<string, string>> = { SceneStreamingComponent: "Remove this one, or place another Scene Streaming actor for it." };

/** A warning on every second component of a kind an actor uses one of, naming the one that is used. */
export function singleComponentDiagnostics(actors: readonly PhysicsActorLike[], { assetGuid, graphId }: { assetGuid: string; graphId: string }): Diagnostic[] {
  return actors.flatMap((actor) => {
    const first = new Map<string, string>();
    let names: Map<string, string> | undefined;
    return actor.components.flatMap((component) => {
      const label = SINGLE_COMPONENTS.get(component.classId);
      if (!label) return [];
      const used = first.get(component.classId);
      if (!used) { first.set(component.classId, component.id); return []; }
      names ??= componentScriptNames(actor.components);
      return [diagnostic({
        severity: "warning",
        code: "component.only_first_used",
        message: `${names.get(component.id)} does nothing: an actor uses one ${label}, here ${names.get(used)}. ${INSTEAD[component.classId] ?? "Remove this one, or put it on a child actor."}`,
        assetGuid, graphId, actorId: actor.id, componentId: component.id,
      })];
    });
  });
}
