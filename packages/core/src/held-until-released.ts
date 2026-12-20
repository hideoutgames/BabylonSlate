/**
 * Controls held across an input boundary (keys, pointers, input assets, fingers): whoever regains input there ignores
 * each one until it is released, so nothing starts without a fresh press. DOM capture blocks its keys and pointers at
 * focus and suppression boundaries with it; the input mode's gate (`InputSideGate`) blocks the keys the Scene's side,
 * and the host its Scene Layer controls' pointers, held when they regain input.
 */
export class HeldUntilReleased<K> extends Set<K> {
  /** Blocks every control in `held` (the ones held at the boundary), in addition to those already blocked. */
  blockHeld(held: Iterable<K>): void {
    for (const key of held) this.add(key);
  }

  /** Lets go of every blocked control `isHeld` no longer reports held: it was released, so its next press counts. */
  settle(isHeld: (key: K) => boolean): void {
    for (const key of this) if (!isHeld(key)) this.delete(key);
  }
}
