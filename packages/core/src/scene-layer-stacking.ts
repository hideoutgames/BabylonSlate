/** What orders Scene Layers on screen: their Z-Order, then when they were created. */
export interface SceneLayerStacking {
  zOrder: number;
  /** The session's creation count when the layer was created: a later layer has a larger one. */
  createdOrder: number;
}

/**
 * Bottom first: lower Z-Order below higher, and at an equal Z-Order the layer created later on top. Drawing, pointer
 * picking and focus navigation all order layers with it, so the layer drawn on top is the one a tap and the focus reach.
 */
export function compareSceneLayerStacking(a: SceneLayerStacking, b: SceneLayerStacking): number {
  return a.zOrder - b.zOrder || a.createdOrder - b.createdOrder;
}
