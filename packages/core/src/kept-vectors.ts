/**
 * A vector that is written over at every tick or frame. Object literals `{ x, y, z }` are one shape to V8 wherever they
 * are written, so once any of them in the program held something that is not a number, every number written into any
 * other is allocated; these classes are shapes of their own, whose numbers are written in place. Each
 * field starts as a number: a declaration alone would make it `undefined` first.
 *
 * For storage its owner keeps to itself: a value handed to a script, a save, a command or a message is a plain object,
 * since a save refuses class instances and a comparison or a printed value tells them apart.
 */
export class KeptVector {
  x = 0;
  y = 0;
  z = 0;

  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
}

/** A quaternion kept in the same way. */
export class KeptRotation {
  x = 0;
  y = 0;
  z = 0;
  w = 1;

  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
}
