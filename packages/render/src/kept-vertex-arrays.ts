import type { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import type { Nullable } from "@babylonjs/core/types";

/**
 * Keeps a geometry's vertex array objects when new vertices are written into the buffers it has. Babylon throws them
 * away at every update of a geometry, so a mesh whose vertices move each frame (a Cable, a debug line) had each of its
 * programs' vertex arrays recorded again in every frame: about 25 WebGL calls each.
 *
 * A vertex array records which buffers its attributes and indices come from and how they are laid out, never what the
 * buffers hold. So an update keeps them when every vertex buffer of the geometry, the GPU buffer behind each, and the
 * index buffer are the ones it began with; an update that replaced one (a buffer grown, an observer that set another
 * kind) drops them as Babylon does.
 */

interface GeometryInternals {
  _vertexBuffers?: Record<string, VertexBuffer | undefined>;
  _indexBuffer: Nullable<DataBuffer>;
  _disposeVertexArrayObjects(this: Geometry): void;
  dispose(this: Geometry): void;
}
type Update = (this: Geometry, ...args: unknown[]) => unknown;

let enabled = true;
let installed = false;

/** Off (`gpudebug vertexarrays off`), every update drops them. */
export function setKeptVertexArrays(next: boolean): void { enabled = next; }

/** The geometry being updated and the buffers it began with: each vertex buffer followed by its GPU buffer. */
let updating: Geometry | null = null;
let indices: Nullable<DataBuffer> = null;
const buffers: unknown[] = [];
let count = 0;

function note(geometry: Geometry): void {
  const internals = geometry as unknown as GeometryInternals;
  updating = geometry;
  indices = internals._indexBuffer;
  count = 0;
  for (const kind in internals._vertexBuffers) {
    const buffer = internals._vertexBuffers[kind];
    buffers[count++] = buffer;
    buffers[count++] = buffer?.getBuffer();
  }
}

function unchanged(geometry: Geometry): boolean {
  const internals = geometry as unknown as GeometryInternals;
  if (internals._indexBuffer !== indices) return false;
  let index = 0;
  for (const kind in internals._vertexBuffers) {
    const buffer = internals._vertexBuffers[kind];
    if (index >= count || buffers[index++] !== buffer || !buffer?.getBuffer() || buffers[index++] !== buffer.getBuffer()) return false;
  }
  return index === count;
}

/** Installs it on every geometry of the page, once. */
export function keepVertexArrays(): void {
  if (installed) return;
  installed = true;
  const prototype = Geometry.prototype as unknown as GeometryInternals & Record<"updateVerticesData" | "updateVerticesDataDirectly", Update>;
  const dispose = prototype._disposeVertexArrayObjects;
  if (typeof dispose !== "function") throw new Error("Babylon 9.40 Geometry._disposeVertexArrayObjects not found");
  prototype._disposeVertexArrayObjects = function () {
    if (updating !== this || !unchanged(this)) dispose.call(this);
  };
  // Disposed by an observer of its own update, nothing of it is kept.
  const release = prototype.dispose;
  prototype.dispose = function () {
    if (updating === this) updating = null;
    release.call(this);
  };
  for (const name of ["updateVerticesData", "updateVerticesDataDirectly"] as const) {
    const update = prototype[name];
    if (typeof update !== "function") throw new Error(`Babylon 9.40 Geometry.${name} not found`);
    prototype[name] = function (...args) {
      // An observer of the first update may write a geometry too: another one's arrays are dropped, this one's asked again.
      if (!enabled || updating) return update.apply(this, args);
      note(this);
      try {
        return update.apply(this, args);
      } finally {
        updating = null;
      }
    };
  }
}
