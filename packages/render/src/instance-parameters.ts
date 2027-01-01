import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import {
  NodeMaterialBlockConnectionPointTypes,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import type { Material } from "@babylonjs/core/Materials/material";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { MaterialParameterValue } from "@haptic/core";
import { plantRandoms, setVisualRandom, visualRandom } from "./instance-random";
import { drawingMesh } from "./instance-source";
import { sharedVertexBuffer } from "./shared-vertex-buffer";

/**
 * Material parameters marked Per Instance: the compiler reads each from an instanced attribute instead of a uniform
 * (`createInstanceParameterBlock`), so every mesh, and every instance of a group's source, draws its own value and
 * meshes that differ only in it still draw in one batch. A Material registers the attribute on each mesh it draws,
 * holding the Material's value (`prepareInstanceParameters`), so a mesh with no value of its own draws that one.
 * Per Instance Random takes the same road: an attribute whose value is each object's own number (`instance-random.ts`).
 */

export interface InstanceParameter {
  readonly name: string;
  /** The instanced buffer kind, also the shader attribute's name. */
  readonly attribute: string;
  readonly kind: "float" | "color";
}

/** The attribute of Per Instance Random, which no one sets: every object has its own (`visualRandom`). */
export const INSTANCE_RANDOM: InstanceParameter = { name: "", attribute: "instanceRandom", kind: "float" };

interface MaterialInstanceParameters {
  readonly parameters: ReadonlyMap<string, InstanceParameter>;
  /** What a mesh it draws needs: its parameters, and Per Instance Random where its graph reads it. */
  readonly attributes: readonly InstanceParameter[];
  /** Each parameter's Material value, as the buffer holds it (a color in linear space). */
  readonly values: Map<string, number | Color4>;
  /** The meshes holding the Material's value because they have none of their own. */
  readonly meshes: Set<AbstractMesh>;
}

const materials = new WeakMap<Material, MaterialInstanceParameters>();

/**
 * The attribute of a Material's `index`th per-instance parameter: letters only, as Babylon strips digits from
 * names. The name carries the kind, because a mesh registers an attribute's width once: a mesh that drew a Float
 * under a name and then draws another Material's Color under it would keep the one-component buffer.
 */
export function instanceParameterAttribute(index: number, kind: InstanceParameter["kind"]): string {
  return `instanceParameter${kind === "float" ? "Float" : "Color"}_${indexLetters(index)}`;
}

/** `index` in letters (a, b, … z, aa, ab, …): a shader symbol Babylon keeps whole, as it strips digits. */
export function indexLetters(index: number): string {
  let letters = "";
  for (let rest = index; ; rest = Math.floor(rest / 26) - 1) {
    letters = String.fromCharCode(97 + (rest % 26)) + letters;
    if (rest < 26) break;
  }
  return letters;
}

/** The block a per-instance Float or Color parameter compiles to: an instanced attribute, never a uniform. */
export function createInstanceParameterBlock(attribute: string, kind: "float" | "color"): InputBlock {
  const block = new InputBlock(attribute, undefined, kind === "float"
    ? NodeMaterialBlockConnectionPointTypes.Float : NodeMaterialBlockConnectionPointTypes.Color4);
  block.setAsAttribute(attribute);
  return block;
}

/** The buffer form of an authored value: a Color in linear space, as a Color uniform converts it. */
function bufferValue(value: MaterialParameterValue): number | Color4 | null {
  if (value.kind === "float") return value.value;
  if (value.kind === "color") return new Color4(...value.value).toLinearSpace();
  return null;
}

/** The authored form of a buffer value. */
function authoredValue(value: number | Color4): MaterialParameterValue {
  if (typeof value === "number") return { kind: "float", value };
  const gamma = value.toGammaSpace();
  return { kind: "color", value: [gamma.r, gamma.g, gamma.b, value.a] };
}

/**
 * Records `material`'s per-instance parameters with their authored values, and has the Material prepare each mesh it
 * is asked about (`isReadyForSubMesh`) before its first draw, when the attribute's presence can still change its Effect.
 */
export function attachInstanceParameters(material: Material, parameters: ReadonlyArray<InstanceParameter & { value: MaterialParameterValue }>): void {
  if (!parameters.length) return;
  const values = new Map<string, number | Color4>();
  const named = parameters.filter(({ attribute }) => attribute !== INSTANCE_RANDOM.attribute);
  for (const parameter of named) values.set(parameter.name, bufferValue(parameter.value) ?? 0);
  const byName = new Map(named.map(({ name, attribute, kind }) => [name, { name, attribute, kind }]));
  materials.set(material, { parameters: byName, attributes: named.length < parameters.length ? [...byName.values(), INSTANCE_RANDOM] : [...byName.values()], values, meshes: new Set() });
  const isReadyForSubMesh = material.isReadyForSubMesh.bind(material);
  material.isReadyForSubMesh = (mesh: AbstractMesh, subMesh: SubMesh, useInstances?: boolean) => {
    prepareInstanceParameters(mesh, material);
    return isReadyForSubMesh(mesh, subMesh, useInstances);
  };
}

/** `material`'s per-instance parameter `name`, if it has one. */
export function instanceParameterOf(material: Material, name: string): InstanceParameter | undefined {
  return materials.get(material)?.parameters.get(name);
}

/** `material`'s value of its per-instance parameter `name`, in authored form. */
export function instanceParameterValue(material: Material, name: string): MaterialParameterValue | null {
  const value = materials.get(material)?.values.get(name);
  return value === undefined ? null : authoredValue(value);
}

/** Each mesh's own per-instance values, by parameter name (an actor's write), whatever Material it draws. */
const overrides = new WeakMap<AbstractMesh, Map<string, MaterialParameterValue>>();
/** The Material each drawing mesh's per-instance buffers hold the values of. */
const preparedFor = new WeakMap<AbstractMesh, Material>();

/** The value `holder` draws `parameter` of `record` with: its own, when of the parameter's kind, or the Material's. */
function holderValue(holder: AbstractMesh, record: MaterialInstanceParameters, parameter: InstanceParameter): number | Color4 {
  if (parameter === INSTANCE_RANDOM) return visualRandom(holder);
  const own = overrides.get(holder)?.get(parameter.name);
  const value = own && own.kind === parameter.kind ? bufferValue(own) : null;
  const resolved = value ?? record.values.get(parameter.name)!;
  return typeof resolved === "number" ? resolved : resolved.clone();
}

/** Per mesh, how often a per-instance value it draws with changed. */
const valueRevisions = new WeakMap<AbstractMesh, number>();

/** Changes whenever a per-instance value `mesh` draws with does, which no revision of its Material shows. */
export function instanceParameterRevision(mesh: AbstractMesh): number {
  return valueRevisions.get(mesh) ?? 0;
}

/** Writes the value of `record`'s `parameter` that `holder` draws with. */
function writeValue(holder: AbstractMesh, record: MaterialInstanceParameters, parameter: InstanceParameter): void {
  const value = holderValue(holder, record, parameter);
  if ((holder as Mesh).hasThinInstances) return writeThinInstances(holder as Mesh, parameter, value);
  const held = holder.instancedBuffers[parameter.attribute] as number | Color4 | undefined;
  if (typeof value === "number" ? held !== value : !(held instanceof Color4 && held.equals(value))) valueRevisions.set(holder, instanceParameterRevision(holder) + 1);
  holder.instancedBuffers[parameter.attribute] = value;
}

/**
 * Gives each thin instance of `mesh` (a plant of a cell of Foliage) the value of `parameter`, which they have in common:
 * Babylon draws those from buffers of their own. One that changes gets a new buffer, never the old one rewritten, so
 * shadow maps and reflections that hold the plants are kept (`hasStaticThinInstances`) and see that it changed.
 */
function writeThinInstances(mesh: Mesh, parameter: InstanceParameter, value: number | Color4): void {
  const count = mesh.thinInstanceCount, width = parameter.kind === "float" ? 1 : 4;
  const held = mesh._userThinInstanceBuffersStorage?.data[parameter.attribute];
  const numbers = parameter === INSTANCE_RANDOM ? plantRandoms(mesh) : undefined;
  if (held?.length === count * width && (numbers || holds(held, value))) return;
  const data = numbers?.() ?? new Float32Array(count * width);
  if (!numbers) {
    if (typeof value === "number") data.fill(value);
    else for (let at = 0; at < data.length; at += 4) value.toArray(data, at);
  }
  valueRevisions.set(mesh, instanceParameterRevision(mesh) + 1);
  mesh.thinInstanceSetBuffer(parameter.attribute, data, width, true);
}

/** Whether the first of `data`, and so every one, is `value`. */
function holds(data: ArrayLike<number>, value: number | Color4): boolean {
  if (typeof value === "number") return data[0] === Math.fround(value);
  return data[0] === Math.fround(value.r) && data[1] === Math.fround(value.g) && data[2] === Math.fround(value.b) && data[3] === Math.fround(value.a);
}

/** Gives the geometry `mesh`, which has thin instances, draws from now on (a level of detail's) their values as they are now. */
export function shareThinInstanceValues(mesh: Mesh): void {
  const buffers = mesh._userThinInstanceBuffersStorage?.vertexBuffers, drawn = mesh.geometry!.getVertexBuffers();
  for (const kind in buffers) if (drawn?.[kind]?.getWrapperBuffer() !== buffers[kind]!.getWrapperBuffer()) mesh.geometry!.setVerticesBuffer(sharedVertexBuffer(buffers[kind]!));
}

/** Writes every per-instance value of `record` that `holder` draws with. */
function writeHolder(holder: AbstractMesh, record: MaterialInstanceParameters): void {
  for (const parameter of record.attributes) writeValue(holder, record, parameter);
}

/** Whether two Materials give a mesh the same values: one and its shadow variant do, which take turns in every frame. */
function givesSameValues(a: MaterialInstanceParameters, b: MaterialInstanceParameters): boolean {
  if (a.attributes.length !== b.attributes.length) return false;
  for (let index = 0; index < a.attributes.length; index++) {
    const { name, attribute } = a.attributes[index]!, other = b.attributes[index]!;
    if (name !== other.name || attribute !== other.attribute) return false;
    const value = a.values.get(name), otherValue = b.values.get(name);
    if (value !== otherValue && !(value instanceof Color4 && otherValue instanceof Color4 && value.equals(otherValue))) return false;
  }
  return true;
}

/**
 * Registers `material`'s per-instance attributes on the mesh that draws `mesh` (an instance's source) and, where it holds
 * the values of a Material that gives others, writes those the mesh and each of its instances draw: their own or the
 * Material's. Attribute names repeat across Materials, so a mesh newly drawn with another Material is written again.
 */
export function prepareInstanceParameters(mesh: AbstractMesh, material: Material): void {
  const record = materials.get(material);
  if (!record) return;
  const drawing = drawingMesh(mesh) as Mesh, held = preparedFor.get(drawing);
  if (typeof drawing.registerInstancedBuffer !== "function" || held === material) return;
  if (!held || !givesSameValues(materials.get(held)!, record)) {
    if (!drawing.hasThinInstances) for (const parameter of record.attributes) {
      if (drawing.instancedBuffers?.[parameter.attribute] === undefined) drawing.registerInstancedBuffer(parameter.attribute, parameter.kind === "float" ? 1 : 4);
    }
    writeHolder(drawing, record);
    for (const instance of drawing.instances) writeHolder(instance, record);
  }
  preparedFor.set(drawing, material);
  if (!record.meshes.has(drawing)) {
    record.meshes.add(drawing);
    drawing.onDisposeObservable.addOnce(() => record.meshes.delete(drawing));
  }
}

/**
 * Writes the per-instance values `member`, an instance that joined or moved to another source, draws for the
 * Material its source was prepared for (`instance-pool.ts`'s `rekey`): the buffers it carried were another
 * Material's.
 */
export function refreshInstanceParameters(member: AbstractMesh): void {
  const drawing = drawingMesh(member);
  const material = preparedFor.get(drawing);
  const record = material && materials.get(material);
  if (record) writeHolder(member, record);
}

/** Names the component that `visual`, and all that hangs under it, draws: Per Instance Random is a number of it. */
export function nameVisual(visual: AbstractMesh, actorId: string, componentId: string): void {
  setVisualRandom(visual, actorId, componentId);
  for (const mesh of [visual, ...visual.getChildMeshes()]) refreshInstanceParameters(mesh);
}

/** Whether every one of `names` is a per-instance parameter of `material`, so values of them need no Material of their own. */
export function everyInstanceParameter(material: Material, names: Iterable<string>): boolean {
  const record = materials.get(material);
  if (!record) return false;
  let any = false;
  for (const name of names) {
    if (!record.parameters.has(name)) return false;
    any = true;
  }
  return any;
}

/**
 * Gives `mesh` (a pooled leaf, a model's member or a mesh of its own) its own values of `material`'s per-instance
 * parameters, `values` by name; none clears them, so it draws the Material's. They outlast a change of Material.
 */
export function setMeshInstanceParameters(mesh: AbstractMesh, material: Material | null, values?: ReadonlyMap<string, MaterialParameterValue>): void {
  if (values?.size) overrides.set(mesh, new Map(values));
  else overrides.delete(mesh);
  const record = material && materials.get(material);
  if (!record) return;
  prepareInstanceParameters(mesh, material);
  writeHolder(mesh, record);
}

/**
 * Gives `mesh`, which replaces `holder` in its place, the values `holder` carries of its own: written now when what draws
 * `mesh` is prepared already (a pool group it joined), otherwise by its Material when it prepares it.
 */
export function carryInstanceParameters(holder: AbstractMesh, mesh: AbstractMesh): void {
  const own = overrides.get(holder);
  if (own) overrides.set(mesh, own);
  refreshInstanceParameters(mesh);
}

/** Keeps `copy`, which stands apart from `original`, at the values `original` has of its own now. Costs nothing while they stay. */
export function followInstanceParameters(original: AbstractMesh, copy: AbstractMesh): void {
  const own = overrides.get(original);
  if (overrides.get(copy) === own) return;
  if (own) overrides.set(copy, own);
  else overrides.delete(copy);
  refreshInstanceParameters(copy);
}

/**
 * Sets `material`'s value of its per-instance parameter `name` (a Material Instance asset, a script's or the
 * editor's write to the Material): each mesh it prepared, and their instances, draw it unless they carry their own.
 * Returns false for a parameter that is not per-instance.
 */
export function setInstanceParameterValue(material: Material, name: string, value: MaterialParameterValue): boolean {
  const record = materials.get(material);
  const parameter = record?.parameters.get(name);
  const next = parameter && parameter.kind === value.kind ? bufferValue(value) : null;
  if (!record || !parameter || next === null) return false;
  record.values.set(name, next);
  for (const mesh of record.meshes) {
    if (mesh.isDisposed() || preparedFor.get(mesh) !== material) continue;
    for (const holder of [mesh, ...(mesh as Mesh).instances ?? []]) writeValue(holder, record, parameter);
  }
  return true;
}
