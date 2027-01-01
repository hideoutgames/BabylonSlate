import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";

/**
 * Per Instance Random: a number from 0 up to 1 that each object keeps for its life. Objects are components, so every
 * mesh of a model has its component's, and plants of Foliage. It comes from the ids of the actor and the component, or
 * from where the plant stands in its Foliage: the same in the editor, Play and the game, and whatever draws the object, a
 * group or a mesh of its own.
 */
const numbers = new WeakMap<Node, number>();

/** Gives `visual`, and all that hangs under it, the number of a component. */
export function setVisualRandom(visual: AbstractMesh, actorId: string, componentId: string): void {
  numbers.set(visual, textRandom(`${actorId}|${componentId}`));
}

/** Gives `copy`, which stands apart from what it copies, the number of `original`. */
export function copyVisualRandom(original: AbstractMesh, copy: AbstractMesh): void {
  numbers.set(copy, visualRandom(original));
}

/** The number of the component `mesh` belongs to. A mesh of no actor (a preview's) has one by its name. */
export function visualRandom(mesh: AbstractMesh): number {
  // A level of detail has no parent: it stands for the mesh whose level it is.
  const own = (mesh as unknown as { _masterMesh?: Mesh | null })._masterMesh ?? mesh;
  let top: Node = own;
  for (let node: Node | null = own; node; node = node.parent) {
    const number = numbers.get(node);
    if (number !== undefined) return number;
    top = node;
  }
  return textRandom(top.name);
}

const plants = new WeakMap<AbstractMesh, () => Float32Array>();

/** How to tell the number of each plant a cell of Foliage draws, which is asked only if its Material reads it. */
export function setPlantRandoms(cell: AbstractMesh, numbersOf: () => Float32Array): void {
  plants.set(cell, numbersOf);
}

/** How to tell the number of each plant of `mesh`, for a cell of Foliage: they are the same for as long as it stands. */
export function plantRandoms(mesh: AbstractMesh): (() => Float32Array) | undefined {
  return plants.get(mesh);
}

/** The number of something at a place in a list of floats: by their bits, so the same place always gives the same. */
export function placeRandom(bits: Uint32Array, at: number): number {
  return fraction(mix(mix(mix(0, bits[at]!), bits[at + 1]!), bits[at + 2]!));
}

function textRandom(text: string): number {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = mix(hash, text.charCodeAt(index));
  return fraction(hash);
}

/** MurmurHash3's step for one word. */
function mix(hash: number, word: number): number {
  const scrambled = Math.imul(word, 0xcc9e2d51), turned = hash ^ Math.imul((scrambled << 15) | (scrambled >>> 17), 0x1b873593);
  return (Math.imul((turned << 13) | (turned >>> 19), 5) + 0xe6546b64) | 0;
}

/** Its last step, after which every bit hangs on every other, as a number a 32-bit float holds exactly: below 1. */
function fraction(hash: number): number {
  let bits = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  bits = Math.imul(bits ^ (bits >>> 13), 0xc2b2ae35);
  return ((bits ^ (bits >>> 16)) >>> 8) / 0x1000000;
}
