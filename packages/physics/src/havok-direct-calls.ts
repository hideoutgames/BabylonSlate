import type {
  ContactPoint, HavokPhysicsWithBindings, HP_BodyId, HP_CollectorId, HP_ShapeId, HP_WorldId, PointProximityInput,
  PointProximityResult, QTransform, Quaternion, RayCastInput, RayCastResult, Result, ShapeCastInput, ShapeCastResult,
  ShapeProximityInput, ShapeProximityResult, Vector3,
} from "@babylonjs/havok";

/**
 * Havok's functions as the game step calls them most, without the conversion around each call.
 *
 * `@babylonjs/havok` 1.3.14 exposes its C functions twice: through Emscripten's bindings (`HP_World_ShapeCast...`), which
 * build every argument and result struct in fresh wasm memory one field at a time, each through a call into wasm, and
 * plainly (`_HP_World_ShapeCast...`), taking ids and the addresses of the structs. The bindings cost more than the cast
 * or the move itself. `installDirectHavokCalls` replaces the hot ones on the module with functions of the same signature and
 * results that write and read the structs in one buffer of their own, so callers do not change. Same functions, same
 * 32-bit floats: the same simulation. `havok-direct-calls.test.ts` compares each with the binding it replaces.
 */

type Raw = (...values: Array<number | bigint>) => number;
/** What the package's JavaScript puts on the module beyond its typings. */
type DirectModule = HavokPhysicsWithBindings & Record<`_HP_${string}`, Raw | undefined> & {
  HEAP32?: Int32Array; HEAPF32?: Float32Array; HEAP64?: BigInt64Array;
};

/**
 * Byte offsets of the structs' fields, as the package registers them with its bindings. A `ContactPoint` holds its body
 * and shape ids, its path through the shape's children (a shape id and a 64-bit key), its position, its normal and a
 * triangle index; a cast or proximity result a distance and one or two of them.
 */
const CONTACT_BYTES = 64;
/** Every contact's path: Havok writes none for a shape without children (the bindings return what the memory held), and Haptic reads none. */
const NO_PATH = [[0n], 0n] as unknown as ContactPoint[2];
const FIRST_CONTACT = 8;
const BUFFER_BYTES = 256;

const REPLACED = [
  "HP_Body_SetQTransform", "HP_Body_SetTargetQTransform", "HP_Body_GetQTransform",
  "HP_Body_SetLinearVelocity", "HP_Body_GetLinearVelocity", "HP_Body_SetAngularVelocity", "HP_Body_GetAngularVelocity",
  "HP_Body_ApplyImpulse", "HP_Shape_SetFilterInfo", "HP_World_AddBody", "HP_World_RemoveBody",
  "HP_World_CastRayWithCollector", "HP_World_PointProximityWithCollector", "HP_World_ShapeProximityWithCollector",
  "HP_World_ShapeCastWithCollector", "HP_QueryCollector_GetNumHits", "HP_QueryCollector_GetCastRayResult",
  "HP_QueryCollector_GetPointProximityResult", "HP_QueryCollector_GetShapeProximityResult",
  "HP_QueryCollector_GetShapeCastResult",
] as const;
export type DirectHavokCall = (typeof REPLACED)[number];
export const DIRECT_HAVOK_CALLS: readonly DirectHavokCall[] = REPLACED;

/** Replaces the hot functions of `havok`, or leaves it as it is when its C functions are not there. Returns whether it did. */
export function installDirectHavokCalls(havok: HavokPhysicsWithBindings): boolean {
  const module = havok as DirectModule;
  if (!module.HEAPF32 || !module.HEAP32 || !module.HEAP64 || REPLACED.some((name) => typeof module[`_${name}`] !== "function")) return false;
  const buffer = havok._malloc(BUFFER_BYTES);
  if (!buffer) return false;
  Object.assign(havok, directCalls(module, buffer));
  return true;
}

function directCalls(module: DirectModule, at: number): Pick<HavokPhysicsWithBindings, DirectHavokCall> {
  // The heap views are the module's, which replaces them when its memory grows: read again after every call.
  const raw = module as Record<`_HP_${string}`, Raw>;
  const heap = module as Required<Pick<DirectModule, "HEAP32" | "HEAPF32" | "HEAP64">> & HavokPhysicsWithBindings;
  const f = at >> 2, q = at >> 3;

  const byCode = new Map<number, Result>();
  for (const entry of Object.values(module.Result)) {
    const code = (entry as unknown as { value?: number } | undefined)?.value;
    if (typeof code === "number") byCode.set(code, entry as Result);
  }
  const ok = module.Result.RESULT_OK;
  const result = (code: number): Result => (code === 0 ? ok : byCode.get(code) ?? module.Result.RESULT_FAIL);

  const putVector = (floats: Float32Array, index: number, value: Vector3): void => {
    floats[index] = value[0]; floats[index + 1] = value[1]; floats[index + 2] = value[2];
  };
  const putQuaternion = (floats: Float32Array, index: number, value: Quaternion): void => {
    floats[index] = value[0]; floats[index + 1] = value[1]; floats[index + 2] = value[2]; floats[index + 3] = value[3];
  };
  const vector = (floats: Float32Array, index: number): Vector3 => [floats[index]!, floats[index + 1]!, floats[index + 2]!];
  const putTransform = (value: QTransform): void => {
    const floats = heap.HEAPF32;
    putVector(floats, f, value[0]);
    putQuaternion(floats, f + 3, value[1]);
  };
  const contact = (bytes: number): ContactPoint => {
    const ids = heap.HEAP64, floats = heap.HEAPF32, id = (at + bytes) >> 3, float = (at + bytes) >> 2;
    return [
      [ids[id]!], [ids[id + 1]!], NO_PATH, vector(floats, float + 8), vector(floats, float + 11), heap.HEAP32[float + 14]!,
    ];
  };
  /** A cast's or shape proximity's result: a distance, the contact on the asking shape and the one on what it met. */
  const pair = (code: number): [Result, ShapeCastResult & ShapeProximityResult] =>
    [result(code), [heap.HEAPF32[f]!, contact(FIRST_CONTACT), contact(FIRST_CONTACT + CONTACT_BYTES)]];
  /** A ray's or point proximity's result: a distance and the contact on what it met. */
  const single = (code: number): [Result, RayCastResult & PointProximityResult] =>
    [result(code), [heap.HEAPF32[f]!, contact(FIRST_CONTACT)]];

  return {
    HP_Body_SetQTransform(body: HP_BodyId, transform: QTransform) {
      putTransform(transform);
      return result(raw._HP_Body_SetQTransform!(body[0], at));
    },
    HP_Body_SetTargetQTransform(body: HP_BodyId, transform: QTransform) {
      putTransform(transform);
      return result(raw._HP_Body_SetTargetQTransform!(body[0], at));
    },
    HP_Body_GetQTransform(body: HP_BodyId): [Result, QTransform] {
      const code = raw._HP_Body_GetQTransform!(body[0], at), floats = heap.HEAPF32;
      return [result(code), [vector(floats, f), [floats[f + 3]!, floats[f + 4]!, floats[f + 5]!, floats[f + 6]!]]];
    },
    HP_Body_SetLinearVelocity(body: HP_BodyId, velocity: Vector3) {
      putVector(heap.HEAPF32, f, velocity);
      return result(raw._HP_Body_SetLinearVelocity!(body[0], at));
    },
    HP_Body_GetLinearVelocity(body: HP_BodyId): [Result, Vector3] {
      const code = raw._HP_Body_GetLinearVelocity!(body[0], at);
      return [result(code), vector(heap.HEAPF32, f)];
    },
    HP_Body_SetAngularVelocity(body: HP_BodyId, velocity: Vector3) {
      putVector(heap.HEAPF32, f, velocity);
      return result(raw._HP_Body_SetAngularVelocity!(body[0], at));
    },
    HP_Body_GetAngularVelocity(body: HP_BodyId): [Result, Vector3] {
      const code = raw._HP_Body_GetAngularVelocity!(body[0], at);
      return [result(code), vector(heap.HEAPF32, f)];
    },
    HP_Body_ApplyImpulse(body: HP_BodyId, location: Vector3, impulse: Vector3) {
      const floats = heap.HEAPF32;
      putVector(floats, f, location);
      putVector(floats, f + 3, impulse);
      return result(raw._HP_Body_ApplyImpulse!(body[0], at, at + 12));
    },
    HP_Shape_SetFilterInfo(shape: HP_ShapeId, filter) {
      const ints = heap.HEAP32;
      ints[f] = filter[0]; ints[f + 1] = filter[1];
      return result(raw._HP_Shape_SetFilterInfo!(shape[0], at));
    },
    HP_World_AddBody: (world: HP_WorldId, body: HP_BodyId, asleep: boolean) =>
      result(raw._HP_World_AddBody!(world[0], body[0], asleep ? 1 : 0)),
    HP_World_RemoveBody: (world: HP_WorldId, body: HP_BodyId) => result(raw._HP_World_RemoveBody!(world[0], body[0])),
    // Each query's input is read by its places: taken apart by a pattern, it makes an iterator and an object for each.
    HP_World_CastRayWithCollector(world: HP_WorldId, collector: HP_CollectorId, input: RayCastInput) {
      const floats = heap.HEAPF32, ints = heap.HEAP32, start = input[0], end = input[1], filter = input[2], triggers = input[3], ignored = input[4];
      putVector(floats, f, start);
      putVector(floats, f + 3, end);
      ints[f + 6] = filter[0]; ints[f + 7] = filter[1];
      ints[f + 8] = triggers ? 1 : 0;
      heap.HEAP64[q + 5] = ignored[0];
      return result(raw._HP_World_CastRayWithCollector!(world[0], collector[0], at));
    },
    HP_World_PointProximityWithCollector(world: HP_WorldId, collector: HP_CollectorId, input: PointProximityInput) {
      const floats = heap.HEAPF32, ints = heap.HEAP32, point = input[0], distance = input[1], filter = input[2], triggers = input[3], ignored = input[4];
      putVector(floats, f, point);
      floats[f + 3] = distance;
      ints[f + 4] = filter[0]; ints[f + 5] = filter[1];
      ints[f + 6] = triggers ? 1 : 0;
      heap.HEAP64[q + 4] = ignored[0];
      return result(raw._HP_World_PointProximityWithCollector!(world[0], collector[0], at));
    },
    HP_World_ShapeProximityWithCollector(world: HP_WorldId, collector: HP_CollectorId, input: ShapeProximityInput) {
      const floats = heap.HEAPF32, ids = heap.HEAP64;
      const shape = input[0], position = input[1], rotation = input[2], distance = input[3], triggers = input[4], ignored = input[5];
      ids[q] = shape[0];
      putVector(floats, f + 2, position);
      putQuaternion(floats, f + 5, rotation);
      floats[f + 9] = distance;
      heap.HEAP32[f + 10] = triggers ? 1 : 0;
      ids[q + 6] = ignored[0];
      return result(raw._HP_World_ShapeProximityWithCollector!(world[0], collector[0], at));
    },
    HP_World_ShapeCastWithCollector(world: HP_WorldId, collector: HP_CollectorId, input: ShapeCastInput) {
      const floats = heap.HEAPF32, ids = heap.HEAP64;
      const shape = input[0], rotation = input[1], start = input[2], end = input[3], triggers = input[4], ignored = input[5];
      ids[q] = shape[0];
      putQuaternion(floats, f + 2, rotation);
      putVector(floats, f + 6, start);
      putVector(floats, f + 9, end);
      heap.HEAP32[f + 12] = triggers ? 1 : 0;
      ids[q + 7] = ignored[0];
      return result(raw._HP_World_ShapeCastWithCollector!(world[0], collector[0], at));
    },
    HP_QueryCollector_GetNumHits(collector: HP_CollectorId): [Result, number] {
      const code = raw._HP_QueryCollector_GetNumHits!(collector[0], at);
      return [result(code), heap.HEAP32[f]!];
    },
    HP_QueryCollector_GetCastRayResult: (collector: HP_CollectorId, hit: number) =>
      single(raw._HP_QueryCollector_GetCastRayResult!(collector[0], hit, at)),
    HP_QueryCollector_GetPointProximityResult: (collector: HP_CollectorId, hit: number) =>
      single(raw._HP_QueryCollector_GetPointProximityResult!(collector[0], hit, at)),
    HP_QueryCollector_GetShapeProximityResult: (collector: HP_CollectorId, hit: number) =>
      pair(raw._HP_QueryCollector_GetShapeProximityResult!(collector[0], hit, at)),
    HP_QueryCollector_GetShapeCastResult: (collector: HP_CollectorId, hit: number) =>
      pair(raw._HP_QueryCollector_GetShapeCastResult!(collector[0], hit, at)),
  };
}
