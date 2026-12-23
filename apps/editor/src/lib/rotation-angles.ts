import { eulerDegreesToQuaternion, quaternionToEulerDegrees, type EulerDegrees, type QuaternionTuple } from "@haptic/core";

/** The angles last entered in a rotation field and the rotation they made, by item. */
let entered: { field: string; items: Map<string, { angles: EulerDegrees; rotation: QuaternionTuple }> } = { field: "", items: new Map() };

/**
 * The angles a rotation row shows and writes. A stored rotation keeps the pose, not the angles it was entered as (X 120
 * reads back as 60, 180, 180), so a row that took each step from the angles read back would turn other axes than the
 * one being edited. It goes on from the angles entered in it while the rotation is still the one they made; Undo, a
 * gizmo or another selection shows the rotation's own. `field` names all that the row edits together (the whole
 * selection), and `item` one object of several.
 */
export function rotationField(field: string) {
  // The stored name when it is the same, so a long selection's is compared once.
  const name = entered.field === field ? entered.field : field;
  return {
    angles(rotation: QuaternionTuple, item = ""): EulerDegrees {
      const last = entered.field === name ? entered.items.get(item) : undefined;
      const same = last?.rotation.every((value, index) => Math.abs(value - rotation[index]!) < 1e-6);
      return last && same ? [...last.angles] : quaternionToEulerDegrees(rotation);
    },
    rotation(angles: EulerDegrees, item = ""): QuaternionTuple {
      const rotation = eulerDegreesToQuaternion(angles);
      if (entered.field !== name) entered = { field: name, items: new Map() };
      entered.items.set(item, { angles: [...angles], rotation });
      return rotation;
    },
  };
}

/** For a rotation row that nobody types in, such as a Class's read for a placed copy's: `rotationField` without the memory. */
export const READ_ROTATION: ReturnType<typeof rotationField> = {
  angles: (rotation) => quaternionToEulerDegrees(rotation),
  rotation: (angles) => eulerDegreesToQuaternion(angles),
};

/** The angles a rotation row entered as this very value; null for a rotation from elsewhere, such as a gizmo's. */
export function enteredAngles(rotation: Readonly<QuaternionTuple>): EulerDegrees | null {
  for (const item of entered.items.values()) if (item.rotation === rotation) return [...item.angles];
  return null;
}

/**
 * The angles of `rotation` nearest `previous`, so what turns goes on from where it was: 180 less X with Y and Z half a
 * turn on is the same rotation, and so is a whole turn on in any of them.
 */
export function anglesNear(rotation: QuaternionTuple, previous: Readonly<EulerDegrees>): EulerDegrees {
  const [x, y, z] = quaternionToEulerDegrees(rotation);
  const near = (angles: EulerDegrees) => angles.map((angle, axis) => angle + 360 * Math.round((previous[axis]! - angle) / 360)) as EulerDegrees;
  const away = (angles: EulerDegrees) => Math.hypot(...angles.map((angle, axis) => angle - previous[axis]!));
  const own = near([x, y, z]), over = near([180 - x, y + 180, z + 180]);
  return away(over) < away(own) ? over : own;
}
