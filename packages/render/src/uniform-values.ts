/**
 * The four numbers `bindUniformValues` binds: write them, then bind at once. Passed as arguments, each would be allocated,
 * and water and fog bind some hundreds a frame.
 */
export const uniformValues = new Float64Array(4);

/** An Effect, or what stands in for one. */
export interface UniformValueSink {
  setFloat4(name: string, x: number, y: number, z: number, w: number): unknown;
  getPipelineContext?(): unknown;
}

/**
 * Binds `uniformValues` as `name`, unless the program holds them: the very test Babylon's own `setFloat4` makes before it
 * calls WebGL, on the same cache, so what the program holds is the same. An engine without that cache binds every time.
 */
export function bindUniformValues(sink: UniformValueSink, name: string): void {
  const v = uniformValues, held = (sink.getPipelineContext?.() as { _valueCache?: Record<string, ArrayLike<number> | null | undefined> } | null | undefined)?._valueCache?.[name];
  if (held && held.length === 4 && held[0] === v[0] && held[1] === v[1] && held[2] === v[2] && held[3] === v[3]) return;
  sink.setFloat4(name, v[0]!, v[1]!, v[2]!, v[3]!);
}
