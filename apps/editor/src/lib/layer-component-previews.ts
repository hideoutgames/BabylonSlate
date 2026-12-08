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
  isUIControl2DClass,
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

/** Components that draw a surface: a Button on an actor with one draws nothing of its own, in Play as in a Scene Layer. */
const SURFACE_CLASS_IDS = new Set([
  "2DMaterialComponent", "2DTextureComponent", "2DPanelComponent", "2DTextComponent", "2DRichTextComponent", "SpriteComponent", "MeshComponent",
  "2DJoystickComponent", "2DPainterComponent",
]);

/**
 * A Class's components for its preview. The Prefab preview stands each component in as its own actor, which would show
 * a Button's stand-in plane; the Class's one instance draws its Button only when nothing else on it draws a surface.
 */
function classPreviewComponents(components: readonly SerializedComponent[]): SerializedComponent[] {
  const surfaced = components.some((component) => SURFACE_CLASS_IDS.has(component.classId) || isUIControl2DClass(component.classId));
  return surfaced ? components.filter((component) => component.classId !== "2DButtonComponent") : [...components];
}
