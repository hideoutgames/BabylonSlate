import { ENGINE_DEFAULT_ACTOR_CLASSES } from "@haptic/core";
import { defaultPropertiesFor } from "../../panels/add-component-catalog";
import type { FeatureTestContext } from "./context";
import { classGraph } from "./graph";

const FOLDER = "Default Actors";

/**
 * One Class per default actor class (2D Text Actor, Light Actor, …): each is an engine base a Class can extend, and a
 * new Class of one starts with its component, as these do. RenderTargetCapture and SceneStreamingActor have Classes
 * of their own in the Rendering and Scripting areas. Their wrappers run in Play from FT_HUD's script (Set Text on its
 * title) and the main scene's (the sun's Light Actor).
 */
export async function buildFeatureTestDefaultActorClasses(ctx: FeatureTestContext): Promise<void> {
  for (const entry of ENGINE_DEFAULT_ACTOR_CLASSES) {
    if (entry.classId === "RenderTargetCapture" || entry.classId === "SceneStreamingActor") continue;
    const overlay = entry.parent === "SceneLayerActor";
    const properties = overlay ? defaultPropertiesFor(entry.componentClassId, "2d", "2d") : defaultPropertiesFor(entry.componentClassId);
    await ctx.saveClass({
      folder: FOLDER,
      name: `FT_${entry.classId}`,
      parentClass: entry.classId,
      graph: classGraph({
        components: [{ id: "prefab-default", classId: entry.componentClassId, properties }],
        actorDefaults: { eventTick: "disabled" },
      }),
    });
  }
}
