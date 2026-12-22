export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export const isArrowKey = (key: string): key is ArrowKey =>
  key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight";

type Box = Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">;

/**
 * Where an arrow key goes from entry `current` (-1 for none) of a list laid out in columns or a grid. Up and Down
 * take the nearest entry in the same column, then the previous or next entry in order; Left and Right take the entry
 * level with it in the nearest column that way, and stay put at the edge.
 */
export function arrowTarget(boxes: readonly Box[], current: number, key: ArrowKey): number {
  if (boxes.length === 0) return -1;
  const from = boxes[current];
  if (!from) return key === "ArrowUp" ? boxes.length - 1 : 0;
  const x = from.left + from.width / 2;
  const y = from.top + from.height / 2;
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  const sign = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
  // The distance along the key's axis, and how far off that axis the entry is.
  const offsets = boxes.map((box) => {
    const dx = box.left + box.width / 2 - x;
    const dy = box.top + box.height / 2 - y;
    return vertical ? { along: dy * sign, aside: Math.abs(dx), half: box.width / 2 } : { along: dx * sign, aside: Math.abs(dy), half: box.width / 2 };
  });
  const ahead = offsets.flatMap((offset, index) =>
    offset.along > 1 && (vertical ? offset.aside < offset.half : offset.along >= offset.half) ? [{ ...offset, index }] : []);
  if (ahead.length === 0) {
    return vertical ? Math.min(boxes.length - 1, Math.max(0, current + sign)) : current;
  }
  const nearest = Math.min(...ahead.map((entry) => entry.along));
  return ahead
    .filter((entry) => entry.along <= nearest + 1)
    .reduce((best, entry) => (entry.aside < best.aside ? entry : best)).index;
}
