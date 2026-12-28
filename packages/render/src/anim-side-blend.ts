import type { AnimBoneModifier } from "@haptic/core";
import { blendTrs, copyTrs, readNodeTrs, ROTATION, TRS_LENGTH, writeNodeTrs, type BoneNode } from "./anim-bone-modifiers";

/**
 * Bone changes from the sides of one blend (`AnimChangeSide`: a crossfade's two states, a blend node's inputs): each
 * side's changes apply to the same pose, one side at a time, and each bone they touched then mixes the sides' results
 * by their weights. The pose the changes started from takes what the sides that touched the bone leave.
 */
interface SideBone {
  /** Null between poses, so a disposed scene's nodes are not kept. */
  node: BoneNode | null;
  /** The bone's pose before the blend, the sides' mix so far and the weight in it. */
  readonly base: Float64Array;
  readonly mixed: Float64Array;
  weight: number;
  /** The channels all sides, and the side now applying, wrote. */
  channels: number;
  sideChannels: number;
}

/** One blend's bones; kept and reused, one for each depth of nesting. */
export class SideBlend {
  private readonly bones: SideBone[] = [];
  private count = 0;
  private readonly index = new Map<BoneNode, SideBone>();

  begin(): void {
    this.count = 0;
    this.index.clear();
  }

  /** The side applying now is about to write `channels` of the bone. */
  touch(node: BoneNode, channels: number): void {
    let bone = this.index.get(node);
    if (!bone) {
      bone = this.bones[this.count] ??= {
        node, base: new Float64Array(TRS_LENGTH), mixed: new Float64Array(TRS_LENGTH), weight: 0, channels: 0, sideChannels: 0,
      };
      this.count++;
      bone.node = node;
      bone.weight = bone.channels = bone.sideChannels = 0;
      readNodeTrs(node, bone.base);
      this.index.set(node, bone);
    }
    bone.sideChannels |= channels;
  }

  /** Takes the side's results at `sideWeight`, times each bone's own share of it, and puts the pose back for the next side. */
  endSide(sideWeight: number, share?: (node: BoneNode) => number): void {
    for (let i = 0; i < this.count; i++) {
      const bone = this.bones[i]!;
      if (bone.sideChannels === 0) continue;
      readNodeTrs(bone.node!, sideResult);
      const weight = share ? sideWeight * share(bone.node!) : sideWeight;
      if (weight > 0) {
        if (bone.weight === 0) copyTrs(sideResult, bone.mixed);
        else mixSides(bone.base, bone.mixed, sideResult, weight / (bone.weight + weight));
        bone.weight += weight;
        bone.channels |= bone.sideChannels;
      }
      writeNodeTrs(bone.node!, bone.base, bone.sideChannels);
      bone.sideChannels = 0;
    }
  }

  /** Hands over each bone's mix of the sides, blended with the pose they started from. */
  end(write: (node: BoneNode, result: Float64Array, channels: number) => void): void {
    for (let i = 0; i < this.count; i++) {
      const bone = this.bones[i]!;
      const node = bone.node!;
      bone.node = null;
      if (bone.channels === 0) continue;
      if (bone.weight < 1 - 1e-9) blendTrs(bone.base, bone.mixed, bone.weight, bone.mixed);
      write(node, bone.mixed, bone.channels);
    }
    this.index.clear();
  }
}

const sideResult = new Float64Array(TRS_LENGTH);

function rotationDot(a: Float64Array, b: Float64Array): number {
  return a[ROTATION]! * b[ROTATION]! + a[ROTATION + 1]! * b[ROTATION + 1]! + a[ROTATION + 2]! * b[ROTATION + 2]! + a[ROTATION + 3]! * b[ROTATION + 3]!;
}

/**
 * Blends `side` into `mixed` by `t`. Two rotations half a turn apart (looking left in one state, right in the other)
 * have two shortest ways between them: the one through the pose they started from is taken, not whichever rounding picks.
 */
function mixSides(base: Float64Array, mixed: Float64Array, side: Float64Array, t: number): void {
  if (Math.abs(rotationDot(mixed, side)) > 1e-6) {
    blendTrs(mixed, side, t, mixed);
    return;
  }
  const a = Math.cos((t * Math.PI) / 2) * (rotationDot(base, mixed) < 0 ? -1 : 1);
  const b = Math.sin((t * Math.PI) / 2) * (rotationDot(base, side) < 0 ? -1 : 1);
  for (let i = 0; i < TRS_LENGTH; i++) {
    mixed[i] = i >= ROTATION && i < ROTATION + 4 ? mixed[i]! * a + side[i]! * b : mixed[i]! + (side[i]! - mixed[i]!) * t;
  }
}

/** The end of the run of changes from `start` that sit under the same blend at `depth`, and on the same side of it when `side`. */
export function sideRunEnd(modifiers: readonly AnimBoneModifier[], start: number, end: number, depth: number, side: boolean): number {
  const first = modifiers[start]!.sides![depth]!;
  let at = start + 1;
  for (; at < end; at++) {
    const next = modifiers[at]!.sides?.[depth];
    if (next?.blend !== first.blend || (side && next.side !== first.side)) break;
  }
  return at;
}
