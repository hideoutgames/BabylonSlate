import type { Scene } from "@babylonjs/core/scene";
import { openRenderChangeReader, type RenderChangeReader } from "./render-change-journal";
import type { StillChanges } from "./render-scheduler";
import { sceneReadinessRevision } from "./scene-readiness-signal";

/**
 * What changed in `scene` since its view last drew, for a view holding a still picture (`RenderScheduler`): any node the
 * render change journal heard, and anything that staled its meshes' readiness (a Material, a texture, a light). It opens
 * its reader only while the view holds, so a view that draws keeps no journal entries waiting.
 */
export function stillSceneChanges(scene: Scene): StillChanges {
  let reader: RenderChangeReader | null = null;
  let readiness = 0;
  return {
    pending: () => {
      if (scene.isDisposed) return false;
      if (!reader) {
        reader = openRenderChangeReader(scene);
        readiness = sceneReadinessRevision(scene);
      }
      return reader.pending() || sceneReadinessRevision(scene) !== readiness;
    },
    release: () => {
      reader?.dispose();
      reader = null;
    },
  };
}
