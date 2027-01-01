import {
  createActor,
  identitySerializedTransform,
  type SerializedActor,
  type SerializedComponent,
  type SerializedTransform,
} from "./scene";
import { normalizeSceneStreamingProperties } from "./scene-streaming";
import { createText3DComponent } from "./text3d";
import { UNITS_PER_METRE } from "./world-units";

/** What the editor label of a Scene Streaming actor without a target says. */
export const UNASSIGNED_SCENE_LABEL = "Unassigned Scene";

/** A reference and editor marker only; child content is instantiated by runtime streaming. */
export function createSceneStreamingActor(
  id: string,
  sceneGuid = "",
  sceneName = "",
  transform: SerializedTransform = identitySerializedTransform(),
): SerializedActor {
  const streamingId = `${id}-scene-streaming`;
  const text = createText3DComponent(`${id}-scene-name`);
  text.parentId = streamingId;
  text.transform = { ...identitySerializedTransform(), position: [0, 0.8 * UNITS_PER_METRE, 0] };
  text.properties = {
    ...text.properties,
    text: sceneName || UNASSIGNED_SCENE_LABEL,
    size: 0.25 * UNITS_PER_METRE,
    alignment: "center",
    editorOnly: true,
  };
  return createActor(id, sceneName || "Scene Streaming", {
    classId: "SceneStreamingActor",
    transform,
    components: [
      {
        id: streamingId,
        classId: "SceneStreamingComponent",
        properties: { ...normalizeSceneStreamingProperties({ sceneGuid, sceneName }) },
        parentId: null,
        transform: identitySerializedTransform(),
      },
      text,
    ],
  });
}

/** Keep the persisted editor label and target reference in one undoable authoring edit. */
export function setSceneStreamingTarget<T extends SerializedComponent>(
  components: readonly T[],
  componentId: string,
  sceneGuid: string | null,
  sceneName: string,
): T[] {
  if (!components.some((component) => component.id === componentId && component.classId === "SceneStreamingComponent")) {
    return [...components];
  }
  return components.map((component) => {
    if (component.id === componentId) {
      return {
        ...component,
        properties: { ...component.properties, sceneGuid: sceneGuid ?? "", sceneName: sceneGuid ? sceneName : "" },
      };
    }
    if (component.classId === "Text3DComponent" && component.parentId === componentId && component.properties.editorOnly === true) {
      return { ...component, properties: { ...component.properties, text: (sceneGuid && sceneName) || UNASSIGNED_SCENE_LABEL } };
    }
    return component;
  });
}
