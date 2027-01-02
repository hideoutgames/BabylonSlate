/**
 * A list filled and emptied at every frame. Emptied, it keeps its room: an array whose `length` is set to 0 gives it up,
 * and grows from nothing again when the next frame fills it. Walk `items` up to `length`; past it they are undefined, so
 * nothing that left is held.
 */
export class FrameList<T> {
  readonly items: T[] = [];
  length = 0;

  push(item: T): void {
    this.items[this.length] = item;
    this.length += 1;
  }

  clear(): void {
    if (this.length === 0) return;
    (this.items as Array<T | undefined>).fill(undefined, 0, this.length);
    this.length = 0;
  }

  /** The list as an array of its own length, until it is next filled. */
  array(): readonly T[] {
    if (this.items.length !== this.length) this.items.length = this.length;
    return this.items;
  }
}
