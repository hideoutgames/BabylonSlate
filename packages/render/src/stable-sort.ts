/**
 * Sorts the first `count` of `items` in place, equal ones in the order they had: merges of ever longer runs by way of
 * `room`, which its owner keeps, so a list sorted each frame allocates nothing. `Array.sort` makes its own room each time.
 */
export function sortStable<T>(items: T[], count: number, compare: (a: T, b: T) => number, room: (T | null)[]): void {
  let sorted = true;
  for (let index = 1; sorted && index < count; index += 1) sorted = compare(items[index - 1]!, items[index]!) <= 0;
  if (sorted) return;
  for (let width = 1; width < count; width *= 2) {
    for (let from = 0; from + width < count; from += width * 2) {
      const middle = from + width, end = Math.min(middle + width, count);
      // The left run moves out of the way; what is merged never reaches the right run's next.
      for (let at = from; at < middle; at += 1) room[at - from] = items[at]!;
      let left = 0, right = middle, to = from;
      while (left < width && right < end) items[to++] = compare(room[left]!, items[right]!) <= 0 ? room[left++]! : items[right++]!;
      while (left < width) items[to++] = room[left++]!;
    }
  }
  for (let at = 0; at < room.length; at += 1) room[at] = null;
}
