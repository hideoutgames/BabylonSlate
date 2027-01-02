import type { ControlMessage } from "./channels";

/**
 * Buffers a host moves to the worker with this control instead of cloning them.
 * Only buffers the control owns qualify: after the post they are detached on the sender.
 */
export function controlTransferables(message: ControlMessage): ArrayBuffer[] | undefined {
  if (message.type === "loadNavMesh" && message.bytes) return [message.bytes];
  if (message.type === "loadModelTriangles" && message.mesh) return [message.mesh.positions.buffer as ArrayBuffer, message.mesh.indices.buffer as ArrayBuffer];
  if (message.type === "animVisibility") return [message.visible.buffer as ArrayBuffer];
  if (message.type === "insideFrustum") return [message.inside.buffer as ArrayBuffer];
  return undefined;
}
