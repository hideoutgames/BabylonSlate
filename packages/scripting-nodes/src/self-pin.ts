import { componentTargetAcceptedClassIds } from "@haptic/core";
import { objectRef, pin, type GraphPin, type PinType } from "@haptic/scripting";

/**
 * Marks an object or Actor input as the node's subject: the object it reads,
 * writes, calls or moves. A null value skips the node and logs an error. Leave
 * it off inputs where null is a legitimate value (a Set Variable value, Is
 * Valid, Cast, a Spawn owner, a pin documented to accept None).
 */
export function subject(input: GraphPin): GraphPin {
  return { ...input, subject: true };
}

/**
 * An optional reference input that reads the object running the graph while it
 * is unwired, and the node's subject once wired. The graph shows a read-only
 * Self field on it while unwired.
 */
export function selfPin(id: string, name: string, type: PinType): GraphPin {
  return { ...subject(pin(id, name, "in", type, "data", true)), selfWhenUnwired: true };
}

/** {@link selfPin} for an Actor input. */
export function selfActorPin(id: string, name: string = id): GraphPin {
  return selfPin(id, name, objectRef("Actor"));
}

/**
 * What a Scene Layer element is: a Scene Layer actor (a Scene Layer holds only classes deriving from it) or a
 * component, on one. The `targetClasses` of nodes whose target is typed Object only because both are accepted
 * (Render Transform, layout), so Code classes of other kinds do not get them on `this`.
 */
export const SCENE_LAYER_ELEMENT_CLASSES: readonly string[] = ["SceneLayerActor", "ActorComponent"];

/**
 * A subject input typed as an engine component that also takes the default actor class hosting it (`accepts`):
 * a Light Actor wires into a Light Component Target, and the runtime acts on the actor's component. `alike` are other
 * component classes the node works on as well, each with its default actor.
 */
export function componentTargetPin(id: string, name: string, componentClassId: string, alike: readonly string[] = []): GraphPin {
  const accepts = [...alike, ...[componentClassId, ...alike].flatMap(componentTargetAcceptedClassIds)].map((classId) => objectRef(classId));
  return { ...subject(pin(id, name, "in", objectRef(componentClassId))), ...(accepts.length > 0 ? { accepts } : {}) };
}
