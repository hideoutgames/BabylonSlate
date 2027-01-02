/** A rectangle, its edges included. Draws whose rectangles share a point may cover a common pixel. */
export interface DrawBounds { minX: number; minY: number; maxX: number; maxY: number }

/** Whether two draws may cover a common pixel. */
export function overlaps(a: DrawBounds, b: DrawBounds): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

/** Draws per cell of the grid that finds overlapping ones, about, and its most cells along an axis. */
const DRAWS_PER_CELL = 4;
const MOST_CELLS = 32;
/**
 * The most steps a draw may take on average: looks at another draw in a cell, overlaps found, and steps of the search
 * over kinds. A HUD of 320 draws takes 14 looks and 3 overlaps a draw; a pile of large draws, all over each other, would
 * take as many as there are draws, for an order that leaves nothing to choose.
 */
const LOOKS_PER_DRAW = 64;
const OVERLAPS_PER_DRAW = 16;
const STEPS_PER_DRAW = 256;
/** Steps any pass may take, so a small one is always scheduled. */
const FREE_STEPS = 4096;

/**
 * Puts a pass's draws, given in the order they draw, into as few batches as it finds, of draws of one kind each: a draw
 * is in the batch of an earlier draw it overlaps or in a later batch, so that drawing batch after batch, each batch's
 * members in their order, draws every two draws that share a pixel in the order given.
 *
 * Batches are made one at a time from the draws that wait for none left (but earlier ones of the same batch). A kind all
 * of whose draws can go goes first: it takes a batch at any rate, and what waited for it is free. With no such kind, the
 * one that frees the most draws goes, though it needs another batch later. Overlaps are few (a widget covers its panel,
 * not the other widgets), so the work is near the number of draws. Where they are not (sprites piled over each other), it
 * stops at so many steps a draw and seats each draw in turn instead (`inTurn`), whose work stays near the number of draws.
 *
 * Every array is kept for the next call.
 */
export class DrawSchedule {
  /** Each draw's batch, from the last `schedule`. */
  seats = new Int32Array(0);
  private kinds = new Int32Array(0);
  /** Per draw: how many overlapped earlier draws of other kinds are not in a batch yet, and whether it can go now. */
  private waiting = new Int32Array(0);
  private open = new Uint8Array(0);
  private stamps = new Int32Array(0);
  /** Overlapping pairs, earlier and later draw, in the order of the later. */
  private readonly earlier: number[] = [];
  private readonly later: number[] = [];
  private pairs = 0;
  /** The later draws of other kinds that wait for each draw, and the earlier ones of its own kind each waits for. */
  private readonly followers = new Lists();
  private readonly peers = new Lists();
  /** Each kind's draws, in order. */
  private readonly members = new Lists();
  private left = new Int32Array(0);
  private openCount = new Int32Array(0);
  private firstOpen = new Int32Array(0);
  private stale = new Uint8Array(0);
  private readonly cells: number[][] = [];
  /** How many draws each cell holds: a list emptied by its length would give up its room. */
  private readonly held = new Int32Array(MOST_CELLS * MOST_CELLS);
  /** Steps left to the search under way. */
  private steps = 0;
  /** The batches of `inTurn`. */
  private readonly turns: Turn[] = [];

  /** Schedules the first `count` of `draws`, the kind of each (a whole number below `kindCount`) given by `kindOf`; returns the number of batches. */
  schedule(draws: readonly DrawBounds[], count: number, kindOf: (index: number) => number, kindCount: number): number {
    this.grow(count, kindCount);
    const { kinds, seats, left, stale } = this;
    left.fill(0, 0, kindCount);
    for (let draw = 0; draw < count; draw += 1) { kinds[draw] = kindOf(draw); left[kinds[draw]!]! += 1; seats[draw] = -1; }
    if (!this.pair(draws, count)) return this.inTurn(draws, count, kindCount);
    this.members.fill(kindCount, count, (draw) => kinds[draw]!, (draw) => draw);
    stale.fill(1, 0, kindCount);
    this.steps = FREE_STEPS + STEPS_PER_DRAW * count;
    let batches = 0;
    for (let remaining = count; remaining > 0;) {
      if (this.steps < 0) return this.inTurn(draws, count, kindCount);
      const kind = this.next(kindCount);
      remaining -= this.take(kind, batches);
      batches += 1;
    }
    return batches;
  }

  private grow(count: number, kindCount: number): void {
    if (this.seats.length < count) {
      const size = 2 ** Math.ceil(Math.log2(Math.max(64, count)));
      this.seats = new Int32Array(size); this.kinds = new Int32Array(size); this.waiting = new Int32Array(size);
      this.stamps = new Int32Array(size); this.open = new Uint8Array(size);
    }
    if (this.left.length < kindCount) {
      const size = 2 ** Math.ceil(Math.log2(Math.max(64, kindCount)));
      this.left = new Int32Array(size); this.openCount = new Int32Array(size); this.firstOpen = new Int32Array(size); this.stale = new Uint8Array(size);
    }
  }

  /**
   * Calls `visit` for every two of the first `count` draws that overlap, the later ones in order, each pair once. False
   * when they are too many to go through (`LOOKS_PER_DRAW`, `OVERLAPS_PER_DRAW`): it stopped before the end.
   */
  eachOverlap(draws: readonly DrawBounds[], count: number, visit: (earlier: number, later: number) => void): boolean {
    this.grow(count, 0);
    this.stamps.fill(-1, 0, count);
    return eachOverlap(draws, count, this.cells, this.held, this.stamps, visit);
  }

  /**
   * Seats each draw in turn: in the earliest batch of its kind that is not before the last batch it overlaps, else in a
   * new one. More batches than a schedule finds, by work that a pile of draws does not multiply.
   */
  private inTurn(draws: readonly DrawBounds[], count: number, kindCount: number): number {
    const { kinds, seats, left: lastOfKind, turns } = this;
    lastOfKind.fill(-1, 0, kindCount);
    let used = 0;
    for (let index = 0; index < count; index += 1) {
      const draw = draws[index]!, kind = kinds[index]!;
      let last = used - 1;
      for (; last >= 0; last -= 1) {
        const turn = turns[last]!;
        if (overlaps(draw, turn) && touchesAny(draw, turn, draws)) break;
      }
      let seat = -1;
      for (let batch = lastOfKind[kind]!; batch >= 0 && batch >= last; batch = turns[batch]!.previous) seat = batch;
      if (seat < 0) {
        seat = used++;
        const turn = turns[seat] ??= { minX: 0, minY: 0, maxX: 0, maxY: 0, draws: [], count: 0, previous: -1 };
        turn.count = 0;
        turn.minX = turn.minY = Infinity;
        turn.maxX = turn.maxY = -Infinity;
        turn.previous = lastOfKind[kind]!;
        lastOfKind[kind] = seat;
      }
      const turn = turns[seat]!;
      turn.draws[turn.count++] = index;
      turn.minX = Math.min(turn.minX, draw.minX); turn.minY = Math.min(turn.minY, draw.minY);
      turn.maxX = Math.max(turn.maxX, draw.maxX); turn.maxY = Math.max(turn.maxY, draw.maxY);
      seats[index] = seat;
    }
    return used;
  }

  /** Finds what each draw waits for; false when the overlaps are too many. */
  private pair(draws: readonly DrawBounds[], count: number): boolean {
    const { earlier, later, kinds, waiting } = this;
    this.pairs = 0;
    waiting.fill(0, 0, count);
    if (!this.eachOverlap(draws, count, (before, after) => {
      const pair = this.pairs++;
      earlier[pair] = before; later[pair] = after;
      if (kinds[before] !== kinds[after]) waiting[after]! += 1;
    })) return false;
    const { pairs } = this;
    this.followers.fill(count, pairs, (pair) => kinds[earlier[pair]!] === kinds[later[pair]!] ? -1 : earlier[pair]!, (pair) => later[pair]!);
    this.peers.fill(count, pairs, (pair) => kinds[earlier[pair]!] === kinds[later[pair]!] ? later[pair]! : -1, (pair) => earlier[pair]!);
    return true;
  }

  /** The kind whose draws go next. */
  private next(kindCount: number): number {
    const { left, openCount, firstOpen, stale } = this;
    this.steps -= kindCount;
    let whole = -1, some = -1, somes = 0;
    for (let kind = 0; kind < kindCount; kind += 1) {
      if (left[kind] === 0) continue;
      if (stale[kind]) this.look(kind);
      if (openCount[kind] === 0) continue;
      if (openCount[kind] === left[kind]) { if (whole < 0 || firstOpen[kind]! < firstOpen[whole]!) whole = kind; }
      else { somes += 1; if (some < 0 || firstOpen[kind]! < firstOpen[some]!) some = kind; }
    }
    if (whole >= 0) return whole;
    if (somes < 2) return some;
    let best = some, most = this.frees(some);
    for (let kind = 0; kind < kindCount; kind += 1) {
      if (kind === some || left[kind] === 0 || openCount[kind] === 0) continue;
      const frees = this.frees(kind);
      if (frees > most || (frees === most && firstOpen[kind]! < firstOpen[best]!)) { best = kind; most = frees; }
    }
    return best;
  }

  /** Finds which of `kind`'s draws can go now: those that wait for no draw but ones that go with them. */
  private look(kind: number): void {
    const { members, peers, open, waiting, seats } = this;
    this.steps -= members.starts[kind + 1]! - members.starts[kind]!;
    let count = 0, first = -1;
    for (let at = members.starts[kind]!; at < members.starts[kind + 1]!; at += 1) {
      const draw = members.items[at]!;
      if (seats[draw]! >= 0) continue;
      let goes = waiting[draw] === 0;
      for (let peer = peers.starts[draw]!; goes && peer < peers.starts[draw + 1]!; peer += 1) {
        const before = peers.items[peer]!;
        if (seats[before]! < 0 && !open[before]) goes = false;
      }
      open[draw] = goes ? 1 : 0;
      if (!goes) continue;
      if (first < 0) first = draw;
      count += 1;
    }
    this.openCount[kind] = count;
    this.firstOpen[kind] = first;
    this.stale[kind] = 0;
  }

  /** How many draws would wait for no other kind once `kind`'s open ones went. */
  private frees(kind: number): number {
    const { members, followers, open, waiting, seats } = this;
    this.steps -= 2 * (members.starts[kind + 1]! - members.starts[kind]!);
    let frees = 0;
    // Counted as if they went, and then put back.
    for (let count = 1; count >= -1; count -= 2) {
      for (let at = members.starts[kind]!; at < members.starts[kind + 1]!; at += 1) {
        const draw = members.items[at]!;
        if (seats[draw]! >= 0 || !open[draw]) continue;
        this.steps -= followers.starts[draw + 1]! - followers.starts[draw]!;
        for (let follower = followers.starts[draw]!; follower < followers.starts[draw + 1]!; follower += 1) {
          const after = followers.items[follower]!;
          if (count > 0 && waiting[after] === 1) frees += 1;
          waiting[after]! -= count;
        }
      }
    }
    return frees;
  }

  /** Puts `kind`'s open draws into batch `batch`; returns how many. */
  private take(kind: number, batch: number): number {
    const { members, followers, open, waiting, seats, stale, kinds } = this;
    let taken = 0;
    for (let at = members.starts[kind]!; at < members.starts[kind + 1]!; at += 1) {
      const draw = members.items[at]!;
      if (seats[draw]! >= 0 || !open[draw]) continue;
      seats[draw] = batch;
      taken += 1;
      for (let follower = followers.starts[draw]!; follower < followers.starts[draw + 1]!; follower += 1) {
        const after = followers.items[follower]!;
        waiting[after]! -= 1;
        if (waiting[after] === 0) stale[kinds[after]!] = 1;
      }
    }
    this.left[kind]! -= taken;
    stale[kind] = 1;
    return taken;
  }
}

/** A batch made in turn: its draws (the first `count`), what they cover together, and the batch of their kind made before it. */
interface Turn extends DrawBounds { draws: number[]; count: number; previous: number }

/** Whether `draw` overlaps one of `turn`'s. */
function touchesAny(draw: DrawBounds, turn: Turn, draws: readonly DrawBounds[]): boolean {
  for (let index = 0; index < turn.count; index += 1) if (overlaps(draw, draws[turn.draws[index]!]!)) return true;
  return false;
}

/** Lists of whole numbers kept in two arrays: list `n` is `items` from `starts[n]` to `starts[n + 1]`. */
class Lists {
  starts = new Int32Array(1);
  items = new Int32Array(0);

  /** Puts `valueOf(item)` of each item into list `listOf(item)` (none below 0), in order. */
  fill(lists: number, items: number, listOf: (item: number) => number, valueOf: (item: number) => number): void {
    if (this.starts.length < lists + 1) this.starts = new Int32Array(2 ** Math.ceil(Math.log2(lists + 1)));
    if (this.items.length < items) this.items = new Int32Array(2 ** Math.ceil(Math.log2(items)));
    const { starts } = this;
    starts.fill(0, 0, lists + 1);
    for (let item = 0; item < items; item += 1) { const list = listOf(item); if (list >= 0) starts[list + 1]! += 1; }
    for (let list = 0; list < lists; list += 1) starts[list + 1]! += starts[list]!;
    // Each list's end moves down to its start as it fills, from its last item.
    for (let item = items - 1; item >= 0; item -= 1) {
      const list = listOf(item);
      if (list >= 0) this.items[starts[list + 1]! -= 1] = valueOf(item);
    }
    for (let list = 0; list < lists; list += 1) starts[list] = starts[list + 1]!;
    let end = 0;
    for (let item = 0; item < items; item += 1) if (listOf(item) >= 0) end += 1;
    starts[lists] = end;
  }
}

/**
 * Compares draws only with those that touch the same cell of a grid over all of them. `stamps` holds -1 for each draw;
 * `cells` and `held` are scratch. False when it stopped short of the end, the draws being too much over each other.
 */
function eachOverlap(
  draws: readonly DrawBounds[], count: number, cells: number[][], held: Int32Array, stamps: Int32Array, visit: (earlier: number, later: number) => void,
): boolean {
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (let draw = 0; draw < count; draw += 1) {
    const { minX, minY, maxX, maxY } = draws[draw]!;
    if (minX > maxX || minY > maxY) continue;
    if (minX > -Infinity && minX < left) left = minX;
    if (minY > -Infinity && minY < bottom) bottom = minY;
    if (maxX < Infinity && maxX > right) right = maxX;
    if (maxY < Infinity && maxY > top) top = maxY;
  }
  if (left === Infinity) left = Math.min(0, right);
  if (bottom === Infinity) bottom = Math.min(0, top);
  if (left === -Infinity) left = 0;
  if (bottom === -Infinity) bottom = 0;
  const side = Math.max(1, Math.min(MOST_CELLS, Math.floor(Math.sqrt(count / DRAWS_PER_CELL))));
  const width = right > left ? (right - left) / side : 1, height = top > bottom ? (top - bottom) / side : 1;
  while (cells.length < side * side) cells.push([]);
  held.fill(0, 0, side * side);
  const at = (value: number, from: number, step: number) => Math.max(0, Math.min(side - 1, Math.floor((value - from) / step)));
  let looks = FREE_STEPS + LOOKS_PER_DRAW * count, found = FREE_STEPS / 4 + OVERLAPS_PER_DRAW * count;
  for (let draw = 0; draw < count; draw += 1) {
    if (looks < 0 || found < 0) return false;
    const bounds = draws[draw]!;
    // One that covers nothing overlaps nothing.
    if (bounds.minX > bounds.maxX || bounds.minY > bounds.maxY) continue;
    const firstX = at(bounds.minX, left, width), lastX = at(bounds.maxX, left, width);
    const firstY = at(bounds.minY, bottom, height), lastY = at(bounds.maxY, bottom, height);
    for (let y = firstY; y <= lastY; y += 1) {
      for (let x = firstX; x <= lastX; x += 1) {
        const place = y * side + x, cell = cells[place]!, size = held[place]!;
        looks -= 1 + size;
        for (let index = 0; index < size; index += 1) {
          const other = cell[index]!;
          if (stamps[other] === draw) continue;
          stamps[other] = draw;
          if (!overlaps(draws[other]!, bounds)) continue;
          found -= 1;
          visit(other, draw);
        }
        cell[size] = draw;
        held[place] = size + 1;
      }
    }
  }
  return true;
}
