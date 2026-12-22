import {
  expandSceneLayerNestedPreview,
  LAYER_COMPONENT_CLASS_ID,
  layerComponentPreviewKey,
  layerComponentSource,
  type LayerComponentPreview,
  normalizeSceneLayer,
  parseLayerComponentProperties,
  sceneLayerToEditorScene,
  type SceneLayerPreviewClass,
  overlayButtons,
  overlaySlotParentComponent,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import { previewSceneFor } from "./prefab-preview";

/** What the previews read: the Scene Layer Actor Classes as the editor shows them, and Scene Layer documents. */
export type LayerPreviewSources = {
  classOf: (classId: string) => SceneLayerPreviewClass | null;
  /** A Scene Layer asset's document (an open tab's unsaved one first); null while it loads or when it is gone. */
  layerDocument: (assetGuid: string) => SerializedSceneLayer | null;
};

/**
 * The Layer Component sources `actors` show (a Scene's actors, or a Prefab's component stand-ins), one preview per
 * source and Draw Size: a Class as its Prefab editor shows it (its components' stand-ins around its Root at the canvas
 * centre), a Scene Layer asset as its tab does; each with the nested content Play realizes (Switcher entries, list
 * items). `contentActors` are every previewed actor, under ids of their own, for the viewport's asset collection only.
 */
export function layerComponentPreviews(actors: readonly SerializedActor[], sources: LayerPreviewSources): {
  entries: LayerComponentPreview[];
  contentActors: SerializedActor[];
} {
  const entries = new Map<string, LayerComponentPreview>();
  for (const actor of actors) {
    for (const component of actor.components) {
      if (component.classId !== LAYER_COMPONENT_CLASS_ID) continue;
      const key = layerComponentPreviewKey(component.properties);
      if (!key || entries.has(key)) continue;
      const properties = parseLayerComponentProperties(component.properties);
      const source = layerComponentSource(properties)!;
      let scene: SerializedScene | null = null;
      let rootAnchor: LayerComponentPreview["rootAnchor"];
      if (source.kind === "class") {
        const cls = sources.classOf(source.classId);
        if (cls) scene = previewSceneFor(classPreviewComponents(cls.components), "2d");
      } else {
        const document = sources.layerDocument(source.assetGuid);
        if (document) {
          scene = sceneLayerToEditorScene(normalizeSceneLayer(document));
          rootAnchor = document.settings.canvas.rootAnchor;
        }
      }
      if (!scene) continue;
      const nested = expandSceneLayerNestedPreview(scene.actors, { classOf: sources.classOf });
      // The preview's own background: transparent, so only the content shows on the quad.
      entries.set(key, { key, scene: { ...scene, actors: [...nested.actors] }, drawSize: properties.drawSize, ...(rootAnchor ? { rootAnchor } : {}) });
    }
  }
  const contentActors = [...entries.values()].flatMap((entry) => entry.scene.actors.map((actor) => ({
    ...actor, id: `layerPreview:${entry.key}:${actor.id}`, parentId: null,
  })));
  return { entries: [...entries.values()], contentActors };
}

/**
 * A Class's components for its preview. The Prefab preview stands each component in as its own actor, which would show
 * the stand-in plane of a Button that only makes the Class's visual clickable and draws nothing (`overlayButtons`); one
 * a box places keeps its place.
 */
function classPreviewComponents(components: readonly SerializedComponent[]): SerializedComponent[] {
  const { areas, drawn } = overlayButtons({ components }), byId = new Map(components.map((component) => [component.id, component]));
  return components.filter((component) => !areas.includes(component.id) || drawn.has(component.id) || overlaySlotParentComponent(component, (id) => byId.get(id)));
}
