import { WebGLPipelineContext } from "@babylonjs/core/Engines/WebGL/webGLPipelineContext";
import type { IMatrixLike } from "@babylonjs/core/Maths/math.like";

/**
 * Keeps matrices and vector arrays a program already holds from being sent to it again. Babylon caches the scalars and
 * vectors it sends by value, but a matrix by its `updateFlag`, which every write raises whatever it wrote, and an array
 * not at all: every object of a pass with an identity or a shared placement, and every view matrix set for a second
 * camera and back, sent sixteen floats the program had.
 *
 * The values are kept on the program's own pipeline context beside Babylon's cache (a context restored gets a new one),
 * and only while Babylon's entry of that name says the last write was of the same kind.
 */

type Values = Float32Array;
interface PipelineInternals {
  _uniforms: Record<string, WebGLUniformLocation | null | undefined>;
  _valueCache: Record<string, unknown>;
  _cacheMatrix(this: PipelineInternals, name: string, matrix: IMatrixLike): boolean;
  setArray4(this: PipelineInternals, name: string, array: number[] | Float32Array): void;
  _hapticMatrices?: Record<string, Values | undefined>;
}

/** The longest array compared, in floats: past it the comparison costs what the call does. */
const COMPARED_FLOATS = 256;

let enabled = true;
let installed = false;

/** Off (`gpudebug uniformvalues off`), values are sent as Babylon alone sends them. */
export function setKeptUniformValues(next: boolean): void { enabled = next; }

/** Whether `kept` holds `values` as the program does, in single precision; `kept` takes them otherwise. */
function holds(kept: Values, values: ArrayLike<number>): boolean {
  let index = 0;
  const { length } = kept;
  while (index < length && kept[index] === Math.fround(values[index]!)) index++;
  if (index === length) return true;
  for (; index < length; index++) kept[index] = values[index]!;
  return false;
}

/** Installs the comparison on every program of the page, once. */
export function keepUniformValues(): void {
  if (installed) return;
  installed = true;
  const prototype = WebGLPipelineContext.prototype as unknown as PipelineInternals;
  const { _cacheMatrix: cacheMatrix, setArray4 } = prototype;
  if (typeof cacheMatrix !== "function" || typeof setArray4 !== "function") throw new Error("Babylon 9.40 uniform value cache not found");
  prototype._cacheMatrix = function (name, matrix) {
    const last = this._valueCache[name];
    if (!cacheMatrix.call(this, name, matrix)) return false;
    if (!this._uniforms[name]) return true;
    const matrices = this._hapticMatrices ??= {};
    const kept = matrices[name];
    // A number is a flag this method wrote: anything else set the uniform since, or nothing has yet.
    if (!kept || typeof last !== "number") {
      matrices[name] = Float32Array.from(matrix.asArray());
      return true;
    }
    return !holds(kept, matrix.asArray()) || !enabled;
  };
  prototype.setArray4 = function (name, array) {
    const last = this._valueCache[name];
    if (!this._uniforms[name] || array.length > COMPARED_FLOATS) return setArray4.call(this, name, array);
    if (last instanceof Float32Array && last.length === array.length) {
      if (holds(last, array) && enabled) return;
      setArray4.call(this, name, array);
      this._valueCache[name] = last;
      return;
    }
    setArray4.call(this, name, array);
    this._valueCache[name] = Float32Array.from(array);
  };
}
