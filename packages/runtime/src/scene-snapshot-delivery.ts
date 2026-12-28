import type { CommandMessage } from "@haptic/bridge";

type SceneMarker = Extract<CommandMessage, { type: "sceneRealized" | "sceneLayerRealized" | "sceneStreamRealized" | "sceneBegan" | "sceneStreamBegan" }>;

function markerKey(command: CommandMessage): string | null {
  switch (command.type) {
    case "sceneRealized": return "world";
    case "sceneBegan": return "began";
    case "sceneStreamRealized": return `stream:${command.actorGuid}`;
    case "sceneStreamBegan": return `streamBegan:${command.actorGuid}`;
    case "sceneLayerRealized": return `layer:${command.layerId}`;
    default: return null;
  }
}

/** Hold the batch marker until the transport has sent its complete Actor pose. */
export function createSceneSnapshotDelivery(options: {
  publishSnapshot: () => boolean;
  send: (command: SceneMarker) => void;
}) {
  const pending = new Map<string, SceneMarker>();
  /** Keys of the live layers Layer Components host: Clear Scene Layers leaves them. */
  const hosted = new Set<string>();
  const flush = (): boolean => {
    if (pending.size === 0) return false;
    // The markers pending before the pose is published; any queued while it posts wait for the next flush.
    const commands = [...pending.entries()];
    if (!options.publishSnapshot()) return false;
    let sent = false;
    for (const [key, command] of commands) {
      if (pending.get(key) !== command) continue;
      pending.delete(key);
      options.send(command);
      sent = true;
    }
    return sent;
  };
  return {
    receive(command: CommandMessage): boolean {
      if (command.type === "sceneLoading" || command.type === "activeScene") {
        pending.delete("world");
        pending.delete("began");
        for (const key of pending.keys()) if (key.startsWith("stream:") || key.startsWith("streamBegan:")) pending.delete(key);
      }
      if (command.type === "sceneStreamLoading" || command.type === "sceneStreamRemoved") {
        pending.delete(`stream:${command.actorGuid}`);
        pending.delete(`streamBegan:${command.actorGuid}`);
      }
      if (command.type === "sceneLayerLoading" || command.type === "sceneLayerRemove") pending.delete(`layer:${command.layerId}`);
      if (command.type === "sceneLayerCreate" && command.host) hosted.add(`layer:${command.layerId}`);
      if (command.type === "sceneLayerRemove") hosted.delete(`layer:${command.layerId}`);
      if (command.type === "sceneLayerClear") {
        for (const key of pending.keys()) if (key.startsWith("layer:") && !hosted.has(key)) pending.delete(key);
      }
      const key = markerKey(command);
      if (key === null) return false;
      pending.set(key, command as SceneMarker);
      flush();
      return true;
    },
    flush,
    reset() { pending.clear(); hosted.clear(); },
  };
}
