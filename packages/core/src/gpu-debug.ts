/**
 * Switches for what a frame saves the GPU (the `gpudebug` console command): each part is on by default, and off draws the
 * longer way it replaced, so a device can say what each saves or costs. The value says what off draws. Every part but
 * `blendeddepth` and `sharedlevels` leaves the picture as it is to within rounding (`foggedbloom` moves bloom's source
 * under fog). Debug only, never saved.
 */
export const GPU_DEBUG_EFFECTS = {
  /** `geometryseed` and `reflectiongate` together: the spatial geometry pass as it was before either. */
  leangeometry: "the spatial geometry pass draws every mesh before the objects, with reflections planned and traced whatever the Materials",
  geometryseed: "the spatial geometry pass draws every mesh before the objects, instead of starting from the scene's depth",
  reflectiongate: "reflections are planned and traced whatever the Materials",
  mergedcompose: "occlusion, reflections and fog are composed in a pass of their own, before bloom",
  bytedisplay: "the Display Color pass's own target is half-float under Scene Linear, instead of RGBA8",
  packedbloom: "bloom's targets are half-float, instead of packed 11-11-10-bit float",
  foggedbloom: "bloom takes its highlights from the picture without its fog, through Babylon's own extract pass",
  /** Water and other blended surfaces are then missing from the depth occlusion and fog read. */
  blendeddepth: "the multisampled depth is not resolved again after water and other blended surfaces, so occlusion and fog read a depth without them",
  mirrorscissor: "Mirror passes shade their whole target, instead of the part their surface shows",
  targetdepth: "Mirror, planar water and Fast capture passes keep their depth, instead of discarding it",
  /** These three save calls to WebGL, for every view of the Engine: the picture stays the same to the bit. */
  glstate: "every state change reaches WebGL, also one that sets what it already holds",
  uniformvalues: "matrices and vector arrays are sent to a program that already holds them",
  vertexarrays: "a mesh whose vertices are written has its vertex arrays made again",
  sharedlevels: "pooled primitives and light meshes draw at full detail, and foliage changes level by distance",
} as const;

export type GpuDebugPart = keyof typeof GPU_DEBUG_EFFECTS;
export const GPU_DEBUG_PARTS = Object.keys(GPU_DEBUG_EFFECTS) as readonly GpuDebugPart[];
