type SceneReference = { actorId: string; componentId?: unknown };
/** Names a component of the Scene that this Scene's `streamingActorId` streams (a Portal's Link to). */
type StreamedReference = { $sceneValue: "streamedReference"; streamingActorId: string };

/** Replaces each typed scene object reference in `value` with what `map` returns for it, copying only what changes. */
function mapSceneReferences(value: unknown, map: (reference: SceneReference) => unknown, mapStreamed: (reference: StreamedReference) => unknown, depth = 0): unknown {
  if (depth > 128) throw new Error("Scene property nesting exceeds the supported limit.");
  if (!value || typeof value !== "object") return value;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return value;
  const row = value as Record<string, unknown>;
  if (row.$sceneValue === "reference" && typeof row.actorId === "string") return map(row as SceneReference);
  if (row.$sceneValue === "streamedReference" && typeof row.streamingActorId === "string") return mapStreamed(row as StreamedReference);
  let changed: unknown[] | Record<string, unknown> | undefined;
  for (const key of Object.keys(value)) {
    const before = row[key], after = mapSceneReferences(before, map, mapStreamed, depth + 1);
    if (before !== after) {
      changed ??= Array.isArray(value) ? [...value] : { ...row };
      Object.defineProperty(changed, key, { value: after, enumerable: true, configurable: true, writable: true });
    }
  }
  return changed ?? value;
}

/**
 * Remap only typed scene object references; asset GUIDs and prefab sources stay unchanged, as does a reference to a
 * component its actor no longer has.
 */
export function remapScenePropertyReferences(
  value: unknown,
  actorIds: ReadonlyMap<string, string>,
  componentIds: ReadonlyMap<string, ReadonlyMap<string, string>>,
): unknown {
  return mapSceneReferences(value, (reference) => {
    const actorId = actorIds.get(reference.actorId);
    if (!actorId) return reference;
    if (reference.componentId === undefined) return { ...reference, actorId };
    const componentId = typeof reference.componentId === "string" ? componentIds.get(reference.actorId)?.get(reference.componentId) : undefined;
    return componentId ? { ...reference, actorId, componentId } : reference;
  }, (reference) => {
    const streamingActorId = actorIds.get(reference.streamingActorId);
    return streamingActorId ? { ...reference, streamingActorId } : reference;
  });
}

/** Empties the typed scene object references to `actorIds`, which leave the Scene: Play refuses a missing target. */
export function clearScenePropertyReferences(value: unknown, actorIds: ReadonlySet<string>): unknown {
  return mapSceneReferences(value, (reference) => actorIds.has(reference.actorId) ? null : reference,
    (reference) => actorIds.has(reference.streamingActorId) ? null : reference);
}

/** Whether `value` holds a typed scene object reference at any depth. */
export function holdsScenePropertyReference(value: unknown): boolean {
  return mapSceneReferences(value, () => null, () => null) !== value;
}
