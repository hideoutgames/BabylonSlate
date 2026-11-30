/*
 * A TypeScript port of the shape, edge segment and edge colouring parts of msdfgen
 * (https://github.com/Chlumsky/msdfgen, core/ at commit ec84cd53590bb114c5a7fa4fe7be5adafec6276a), MIT License,
 * Copyright (c) 2014 - 2026 Viktor Chlumsky. The licence text ships in the third-party notices.
 *
 * The port keeps msdfgen's algorithms and constants; only the data layout changed (plain numbers instead of
 * Vector2 objects in the hot paths). Coordinates are y-up, as msdfgen's default orientation.
 */

export type Vec = { x: number; y: number };

/** Which colour channels an edge belongs to (`EdgeColor`): a bit each for red, green and blue. */
export const EdgeColor = {
  BLACK: 0,
  RED: 1,
  GREEN: 2,
  YELLOW: 3,
  BLUE: 4,
  MAGENTA: 5,
  CYAN: 6,
  WHITE: 7,
} as const;
export type EdgeColor = number;

const vec = (x: number, y: number): Vec => ({ x, y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const scale = (k: number, a: Vec): Vec => ({ x: k * a.x, y: k * a.y });
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec, b: Vec): number => a.x * b.y - a.y * b.x;
export const length = (a: Vec): number => Math.sqrt(a.x * a.x + a.y * a.y);
const isZero = (a: Vec): boolean => !a.x && !a.y;
const equal = (a: Vec, b: Vec): boolean => a.x === b.x && a.y === b.y;
export const mixVec = (a: Vec, b: Vec, t: number): Vec => ({ x: (1 - t) * a.x + t * b.x, y: (1 - t) * a.y + t * b.y });
export const mix = (a: number, b: number, t: number): number => (1 - t) * a + t * b;

/** `Vector2::normalize`: a zero vector gives (0, 1) unless `allowZero`. */
export function normalize(a: Vec, allowZero = false): Vec {
  const len = Math.sqrt(a.x * a.x + a.y * a.y);
  if (len) return { x: a.x / len, y: a.y / len };
  return { x: 0, y: allowZero ? 0 : 1 };
}

/** `Vector2::getOrthonormal`. */
export function orthonormal(a: Vec, polarity = true, allowZero = false): Vec {
  const len = Math.sqrt(a.x * a.x + a.y * a.y);
  if (len) return polarity ? { x: -a.y / len, y: a.x / len } : { x: a.y / len, y: -a.x / len };
  return polarity ? { x: 0, y: allowZero ? 0 : 1 } : { x: 0, y: allowZero ? 0 : -1 };
}

const orthogonal = (a: Vec, polarity = true): Vec => (polarity ? { x: -a.y, y: a.x } : { x: a.y, y: -a.x });

export const sign = (n: number): number => (n > 0 ? 1 : 0) - (n < 0 ? 1 : 0);
export const nonZeroSign = (n: number): number => (n > 0 ? 2 : 0) - 1;
export function median(a: number, b: number, c: number): number {
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

/** `solveQuadratic`: writes the roots into `x`, returns their count (-1 for infinitely many). */
export function solveQuadratic(x: Float64Array | number[], a: number, b: number, c: number): number {
  if (a === 0 || Math.abs(b) > 1e12 * Math.abs(a)) {
    if (b === 0) return c === 0 ? -1 : 0;
    x[0] = -c / b;
    return 1;
  }
  let dscr = b * b - 4 * a * c;
  if (dscr > 0) {
    dscr = Math.sqrt(dscr);
    x[0] = (-b + dscr) / (2 * a);
    x[1] = (-b - dscr) / (2 * a);
    return 2;
  } else if (dscr === 0) {
    x[0] = -b / (2 * a);
    return 1;
  }
  return 0;
}

function solveCubicNormed(x: Float64Array | number[], a: number, b: number, c: number): number {
  const a2 = a * a;
  let q = (1 / 9) * (a2 - 3 * b);
  const r = (1 / 54) * (a * (2 * a2 - 9 * b) + 27 * c);
  const r2 = r * r;
  const q3 = q * q * q;
  a *= 1 / 3;
  if (r2 < q3) {
    let t = r / Math.sqrt(q3);
    if (t < -1) t = -1;
    if (t > 1) t = 1;
    t = Math.acos(t);
    q = -2 * Math.sqrt(q);
    x[0] = q * Math.cos((1 / 3) * t) - a;
    x[1] = q * Math.cos((1 / 3) * (t + 2 * Math.PI)) - a;
    x[2] = q * Math.cos((1 / 3) * (t - 2 * Math.PI)) - a;
    return 3;
  }
  const u = (r < 0 ? 1 : -1) * Math.pow(Math.abs(r) + Math.sqrt(r2 - q3), 1 / 3);
  const v = u === 0 ? 0 : q / u;
  x[0] = u + v - a;
  if (u === v || Math.abs(u - v) < 1e-12 * Math.abs(u + v)) {
    x[1] = -0.5 * (u + v) - a;
    return 2;
  }
  return 1;
}

/** `solveCubic`. */
export function solveCubic(x: Float64Array | number[], a: number, b: number, c: number, d: number): number {
  if (a !== 0) {
    const bn = b / a;
    // Above this ratio, the numerical error gets larger than if a were treated as zero.
    if (Math.abs(bn) < 1e6) return solveCubicNormed(x, bn, c / a, d / a);
  }
  return solveQuadratic(x, b, c, d);
}

/** A signed distance and the alignment that settles ties between edges (`SignedDistance`). */
export type SignedDistance = { distance: number; dot: number };

export const newSignedDistance = (): SignedDistance => ({ distance: -Number.MAX_VALUE, dot: 0 });

export function sdLess(a: SignedDistance, b: SignedDistance): boolean {
  const aa = Math.abs(a.distance), bb = Math.abs(b.distance);
  return aa < bb || (aa === bb && a.dot < b.dot);
}

const CUBIC_SEARCH_STARTS = 4;
const CUBIC_SEARCH_STEPS = 4;

/** One linear, quadratic or cubic Bézier segment of a contour, with its colour channels. */
export class EdgeSegment {
  /** Control points: 2 for linear, 3 for quadratic, 4 for cubic. */
  p: Vec[];
  color: EdgeColor;
  constructor(points: Vec[], color: EdgeColor = EdgeColor.WHITE) {
    this.p = points;
    this.color = color;
  }

  /** `EdgeSegment::create`, which demotes degenerate curves. */
  static create(points: Vec[], color: EdgeColor = EdgeColor.WHITE): EdgeSegment {
    if (points.length === 3) {
      const [p0, p1, p2] = points as [Vec, Vec, Vec];
      if (!cross(sub(p1, p0), sub(p2, p1))) return new EdgeSegment([p0, p2], color);
      return new EdgeSegment([p0, p1, p2], color);
    }
    if (points.length === 4) {
      const [p0, p1, p2, p3] = points as [Vec, Vec, Vec, Vec];
      const p12 = sub(p2, p1);
      if (!cross(sub(p1, p0), p12) && !cross(p12, sub(p3, p2))) return new EdgeSegment([p0, p3], color);
      const q = sub(scale(1.5, p1), scale(0.5, p0));
      if (equal(q, sub(scale(1.5, p2), scale(0.5, p3)))) return new EdgeSegment([p0, q, p3], color);
      return new EdgeSegment([p0, p1, p2, p3], color);
    }
    return new EdgeSegment([points[0]!, points[1]!], color);
  }

  /** 1 linear, 2 quadratic, 3 cubic. */
  get order(): number {
    return this.p.length - 1;
  }

  clone(): EdgeSegment {
    return new EdgeSegment(this.p.map((point) => ({ ...point })), this.color);
  }

  point(t: number): Vec {
    const p = this.p;
    if (p.length === 2) return mixVec(p[0]!, p[1]!, t);
    if (p.length === 3) return mixVec(mixVec(p[0]!, p[1]!, t), mixVec(p[1]!, p[2]!, t), t);
    const p12 = mixVec(p[1]!, p[2]!, t);
    return mixVec(mixVec(mixVec(p[0]!, p[1]!, t), p12, t), mixVec(p12, mixVec(p[2]!, p[3]!, t), t), t);
  }

  direction(t: number): Vec {
    const p = this.p;
    if (p.length === 2) return sub(p[1]!, p[0]!);
    if (p.length === 3) {
      const tangent = mixVec(sub(p[1]!, p[0]!), sub(p[2]!, p[1]!), t);
      return isZero(tangent) ? sub(p[2]!, p[0]!) : tangent;
    }
    const tangent = mixVec(mixVec(sub(p[1]!, p[0]!), sub(p[2]!, p[1]!), t), mixVec(sub(p[2]!, p[1]!), sub(p[3]!, p[2]!), t), t);
    if (isZero(tangent)) {
      if (t === 0) return sub(p[2]!, p[0]!);
      if (t === 1) return sub(p[3]!, p[1]!);
    }
    return tangent;
  }

  /** The signed distance from `origin`; `param` receives the parameter of the nearest point. */
  signedDistance(ox: number, oy: number, param: { value: number }): SignedDistance {
    const p = this.p;
    if (p.length === 2) {
      const p0 = p[0]!, p1 = p[1]!;
      const aqx = ox - p0.x, aqy = oy - p0.y;
      const abx = p1.x - p0.x, aby = p1.y - p0.y;
      const t = (aqx * abx + aqy * aby) / (abx * abx + aby * aby);
      param.value = t;
      const e = t > 0.5 ? p1 : p0;
      const eqx = e.x - ox, eqy = e.y - oy;
      const endpointDistance = Math.sqrt(eqx * eqx + eqy * eqy);
      if (t > 0 && t < 1) {
        const n = orthonormal({ x: abx, y: aby }, false);
        const orthoDistance = n.x * aqx + n.y * aqy;
        if (Math.abs(orthoDistance) < endpointDistance) return { distance: orthoDistance, dot: 0 };
      }
      const abn = normalize({ x: abx, y: aby }), eqn = normalize({ x: eqx, y: eqy });
      return { distance: nonZeroSign(aqx * aby - aqy * abx) * endpointDistance, dot: Math.abs(abn.x * eqn.x + abn.y * eqn.y) };
    }
    if (p.length === 3) return quadraticSignedDistance(this, ox, oy, param);
    return cubicSignedDistance(this, ox, oy, param);
  }

  /** `EdgeSegment::distanceToPerpendicularDistance`. */
  distanceToPerpendicularDistance(distance: SignedDistance, ox: number, oy: number, param: number): void {
    if (param < 0) {
      const dir = normalize(this.direction(0));
      const start = this.p[0]!;
      const aq = { x: ox - start.x, y: oy - start.y };
      if (dot(aq, dir) < 0) {
        const perpendicularDistance = cross(aq, dir);
        if (Math.abs(perpendicularDistance) <= Math.abs(distance.distance)) {
          distance.distance = perpendicularDistance;
          distance.dot = 0;
        }
      }
    } else if (param > 1) {
      const dir = normalize(this.direction(1));
      const end = this.p[this.p.length - 1]!;
      const bq = { x: ox - end.x, y: oy - end.y };
      if (dot(bq, dir) > 0) {
        const perpendicularDistance = cross(bq, dir);
        if (Math.abs(perpendicularDistance) <= Math.abs(distance.distance)) {
          distance.distance = perpendicularDistance;
          distance.dot = 0;
        }
      }
    }
  }

  /** `scanlineIntersections`: writes up to three crossings of the line y into `x` / `dy`, returns their count. */
  scanlineIntersections(x: number[], dy: number[], y: number): number {
    const p = this.p;
    if (p.length === 2) {
      const p0 = p[0]!, p1 = p[1]!;
      if ((y >= p0.y && y < p1.y) || (y >= p1.y && y < p0.y)) {
        const t = (y - p0.y) / (p1.y - p0.y);
        x[0] = mix(p0.x, p1.x, t);
        dy[0] = sign(p1.y - p0.y);
        return 1;
      }
      return 0;
    }
    const last = p[p.length - 1]!;
    const p0 = p[0]!;
    let total = 0;
    let nextDY = y > p0.y ? 1 : -1;
    x[total] = p0.x;
    const cubic = p.length === 4;
    if (p0.y === y) {
      const rising = cubic
        ? p0.y < p[1]!.y || (p0.y === p[1]!.y && (p0.y < p[2]!.y || (p0.y === p[2]!.y && p0.y < p[3]!.y)))
        : p0.y < p[1]!.y || (p0.y === p[1]!.y && p0.y < p[2]!.y);
      if (rising) dy[total++] = 1;
      else nextDY = 1;
    }
    const maxTotal = cubic ? 3 : 2;
    {
      const ab = sub(p[1]!, p0);
      const br = sub(sub(p[2]!, p[1]!), ab);
      const t: number[] = [0, 0, 0];
      let solutions: number;
      if (cubic) {
        const as = sub(sub(sub(p[3]!, p[2]!), sub(p[2]!, p[1]!)), br);
        solutions = solveCubic(t, as.y, 3 * br.y, 3 * ab.y, p0.y - y);
        if (solutions >= 2) {
          if (t[0]! > t[1]!) [t[0], t[1]] = [t[1]!, t[0]!];
          if (solutions >= 3 && t[1]! > t[2]!) {
            [t[1], t[2]] = [t[2]!, t[1]!];
            if (t[0]! > t[1]!) [t[0], t[1]] = [t[1]!, t[0]!];
          }
        }
        for (let i = 0; i < solutions && total < maxTotal; ++i) {
          const ti = t[i]!;
          if (ti >= 0 && ti <= 1) {
            x[total] = p0.x + 3 * ti * ab.x + 3 * ti * ti * br.x + ti * ti * ti * as.x;
            if (nextDY * (ab.y + 2 * ti * br.y + ti * ti * as.y) >= 0) {
              dy[total++] = nextDY;
              nextDY = -nextDY;
            }
          }
        }
      } else {
        solutions = solveQuadratic(t, br.y, 2 * ab.y, p0.y - y);
        if (solutions >= 2 && t[0]! > t[1]!) [t[0], t[1]] = [t[1]!, t[0]!];
        for (let i = 0; i < solutions && total < maxTotal; ++i) {
          const ti = t[i]!;
          if (ti >= 0 && ti <= 1) {
            x[total] = p0.x + 2 * ti * ab.x + ti * ti * br.x;
            if (nextDY * (ab.y + ti * br.y) >= 0) {
              dy[total++] = nextDY;
              nextDY = -nextDY;
            }
          }
        }
      }
    }
    if (last.y === y) {
      if (nextDY > 0 && total > 0) {
        --total;
        nextDY = -1;
      }
      const falling = cubic
        ? last.y < p[2]!.y || (last.y === p[2]!.y && (last.y < p[1]!.y || (last.y === p[1]!.y && last.y < p0.y)))
        : last.y < p[1]!.y || (last.y === p[1]!.y && last.y < p0.y);
      if (falling && total < maxTotal) {
        x[total] = last.x;
        if (nextDY < 0) {
          dy[total++] = -1;
          nextDY = 1;
        }
      }
    }
    if (nextDY !== (y >= last.y ? 1 : -1)) {
      if (total > 0) --total;
      else {
        if (Math.abs(last.y - y) < Math.abs(p0.y - y)) x[total] = last.x;
        dy[total++] = nextDY;
      }
    }
    return total;
  }

  /** Grows the bounds to hold the segment. */
  bound(bounds: Bounds): void {
    const p = this.p;
    pointBounds(p[0]!, bounds);
    pointBounds(p[p.length - 1]!, bounds);
    if (p.length === 3) {
      const bot = sub(sub(p[1]!, p[0]!), sub(p[2]!, p[1]!));
      if (bot.x) {
        const t = (p[1]!.x - p[0]!.x) / bot.x;
        if (t > 0 && t < 1) pointBounds(this.point(t), bounds);
      }
      if (bot.y) {
        const t = (p[1]!.y - p[0]!.y) / bot.y;
        if (t > 0 && t < 1) pointBounds(this.point(t), bounds);
      }
    } else if (p.length === 4) {
      const a0 = sub(p[1]!, p[0]!);
      const a1 = scale(2, sub(sub(p[2]!, p[1]!), a0));
      const a2 = add(sub(sub(p[3]!, scale(3, p[2]!)), p[0]!), scale(3, p[1]!));
      const params = [0, 0];
      let solutions = solveQuadratic(params, a2.x, a1.x, a0.x);
      for (let i = 0; i < solutions; ++i) if (params[i]! > 0 && params[i]! < 1) pointBounds(this.point(params[i]!), bounds);
      solutions = solveQuadratic(params, a2.y, a1.y, a0.y);
      for (let i = 0; i < solutions; ++i) if (params[i]! > 0 && params[i]! < 1) pointBounds(this.point(params[i]!), bounds);
    }
  }

  reverse(): void {
    this.p.reverse();
  }

  splitInThirds(): [EdgeSegment, EdgeSegment, EdgeSegment] {
    const p = this.p, c = this.color;
    if (p.length === 2) {
      return [
        new EdgeSegment([p[0]!, this.point(1 / 3)], c),
        new EdgeSegment([this.point(1 / 3), this.point(2 / 3)], c),
        new EdgeSegment([this.point(2 / 3), p[1]!], c),
      ];
    }
    if (p.length === 3) {
      return [
        new EdgeSegment([p[0]!, mixVec(p[0]!, p[1]!, 1 / 3), this.point(1 / 3)], c),
        new EdgeSegment([this.point(1 / 3), mixVec(mixVec(p[0]!, p[1]!, 5 / 9), mixVec(p[1]!, p[2]!, 4 / 9), 0.5), this.point(2 / 3)], c),
        new EdgeSegment([this.point(2 / 3), mixVec(p[1]!, p[2]!, 2 / 3), p[2]!], c),
      ];
    }
    const [p0, p1, p2, p3] = p as [Vec, Vec, Vec, Vec];
    return [
      new EdgeSegment([p0, equal(p0, p1) ? p0 : mixVec(p0, p1, 1 / 3), mixVec(mixVec(p0, p1, 1 / 3), mixVec(p1, p2, 1 / 3), 1 / 3), this.point(1 / 3)], c),
      new EdgeSegment([
        this.point(1 / 3),
        mixVec(mixVec(mixVec(p0, p1, 1 / 3), mixVec(p1, p2, 1 / 3), 1 / 3), mixVec(mixVec(p1, p2, 1 / 3), mixVec(p2, p3, 1 / 3), 1 / 3), 2 / 3),
        mixVec(mixVec(mixVec(p0, p1, 2 / 3), mixVec(p1, p2, 2 / 3), 2 / 3), mixVec(mixVec(p1, p2, 2 / 3), mixVec(p2, p3, 2 / 3), 2 / 3), 1 / 3),
        this.point(2 / 3),
      ], c),
      new EdgeSegment([this.point(2 / 3), mixVec(mixVec(p1, p2, 2 / 3), mixVec(p2, p3, 2 / 3), 2 / 3), equal(p2, p3) ? p3 : mixVec(p2, p3, 2 / 3), p3], c),
    ];
  }

  /** `QuadraticSegment::convertToCubic`. */
  toCubic(): EdgeSegment {
    const [p0, p1, p2] = this.p as [Vec, Vec, Vec];
    return new EdgeSegment([p0, mixVec(p0, p1, 2 / 3), mixVec(p1, p2, 1 / 3), p2], this.color);
  }
}

function quadraticSignedDistance(edge: EdgeSegment, ox: number, oy: number, param: { value: number }): SignedDistance {
  const p0 = edge.p[0]!, p1 = edge.p[1]!, p2 = edge.p[2]!;
  const qax = p0.x - ox, qay = p0.y - oy;
  const abx = p1.x - p0.x, aby = p1.y - p0.y;
  const brx = p2.x - p1.x - abx, bry = p2.y - p1.y - aby;
  const a = brx * brx + bry * bry;
  const b = 3 * (abx * brx + aby * bry);
  const c = 2 * (abx * abx + aby * aby) + (qax * brx + qay * bry);
  const d = qax * abx + qay * aby;
  const t = QUAD_ROOTS;
  const solutions = solveCubic(t, a, b, c, d);

  let ep = edge.direction(0);
  let minDistance = nonZeroSign(ep.x * qay - ep.y * qax) * Math.sqrt(qax * qax + qay * qay);
  param.value = -(qax * ep.x + qay * ep.y) / (ep.x * ep.x + ep.y * ep.y);
  {
    const bx = p2.x - ox, by = p2.y - oy;
    const distance = Math.sqrt(bx * bx + by * by);
    if (distance < Math.abs(minDistance)) {
      ep = edge.direction(1);
      minDistance = nonZeroSign(ep.x * by - ep.y * bx) * distance;
      param.value = ((ox - p1.x) * ep.x + (oy - p1.y) * ep.y) / (ep.x * ep.x + ep.y * ep.y);
    }
  }
  for (let i = 0; i < solutions; ++i) {
    const ti = t[i]!;
    if (ti > 0 && ti < 1) {
      const qex = qax + 2 * ti * abx + ti * ti * brx, qey = qay + 2 * ti * aby + ti * ti * bry;
      const distance = Math.sqrt(qex * qex + qey * qey);
      if (distance <= Math.abs(minDistance)) {
        const tx = abx + ti * brx, ty = aby + ti * bry;
        minDistance = nonZeroSign(tx * qey - ty * qex) * distance;
        param.value = ti;
      }
    }
  }
  if (param.value >= 0 && param.value <= 1) return { distance: minDistance, dot: 0 };
  if (param.value < 0.5) {
    const dir = normalize(edge.direction(0)), q = normalize({ x: qax, y: qay });
    return { distance: minDistance, dot: Math.abs(dir.x * q.x + dir.y * q.y) };
  }
  const dir = normalize(edge.direction(1)), q = normalize({ x: p2.x - ox, y: p2.y - oy });
  return { distance: minDistance, dot: Math.abs(dir.x * q.x + dir.y * q.y) };
}

const QUAD_ROOTS = new Float64Array(3);

function cubicSignedDistance(edge: EdgeSegment, ox: number, oy: number, param: { value: number }): SignedDistance {
  const p0 = edge.p[0]!, p1 = edge.p[1]!, p2 = edge.p[2]!, p3 = edge.p[3]!;
  const qax = p0.x - ox, qay = p0.y - oy;
  const abx = p1.x - p0.x, aby = p1.y - p0.y;
  const brx = p2.x - p1.x - abx, bry = p2.y - p1.y - aby;
  const asx = p3.x - p2.x - (p2.x - p1.x) - brx, asy = p3.y - p2.y - (p2.y - p1.y) - bry;

  let ep = edge.direction(0);
  let minDistance = nonZeroSign(ep.x * qay - ep.y * qax) * Math.sqrt(qax * qax + qay * qay);
  param.value = -(qax * ep.x + qay * ep.y) / (ep.x * ep.x + ep.y * ep.y);
  {
    const bx = p3.x - ox, by = p3.y - oy;
    const distance = Math.sqrt(bx * bx + by * by);
    if (distance < Math.abs(minDistance)) {
      ep = edge.direction(1);
      minDistance = nonZeroSign(ep.x * by - ep.y * bx) * distance;
      param.value = ((ep.x - bx) * ep.x + (ep.y - by) * ep.y) / (ep.x * ep.x + ep.y * ep.y);
    }
  }
  // Iterative minimum distance search.
  for (let i = 0; i <= CUBIC_SEARCH_STARTS; ++i) {
    let t = (1 / CUBIC_SEARCH_STARTS) * i;
    let qex = qax + 3 * t * abx + 3 * t * t * brx + t * t * t * asx, qey = qay + 3 * t * aby + 3 * t * t * bry + t * t * t * asy;
    let d1x = 3 * abx + 6 * t * brx + 3 * t * t * asx, d1y = 3 * aby + 6 * t * bry + 3 * t * t * asy;
    let d2x = 6 * brx + 6 * t * asx, d2y = 6 * bry + 6 * t * asy;
    let improvedT = t - (qex * d1x + qey * d1y) / (d1x * d1x + d1y * d1y + qex * d2x + qey * d2y);
    if (improvedT > 0 && improvedT < 1) {
      let remainingSteps = CUBIC_SEARCH_STEPS;
      do {
        t = improvedT;
        qex = qax + 3 * t * abx + 3 * t * t * brx + t * t * t * asx;
        qey = qay + 3 * t * aby + 3 * t * t * bry + t * t * t * asy;
        d1x = 3 * abx + 6 * t * brx + 3 * t * t * asx;
        d1y = 3 * aby + 6 * t * bry + 3 * t * t * asy;
        if (!--remainingSteps) break;
        d2x = 6 * brx + 6 * t * asx;
        d2y = 6 * bry + 6 * t * asy;
        improvedT = t - (qex * d1x + qey * d1y) / (d1x * d1x + d1y * d1y + qex * d2x + qey * d2y);
      } while (improvedT > 0 && improvedT < 1);
      const distance = Math.sqrt(qex * qex + qey * qey);
      if (distance < Math.abs(minDistance)) {
        minDistance = nonZeroSign(d1x * qey - d1y * qex) * distance;
        param.value = t;
      }
    }
  }
  if (param.value >= 0 && param.value <= 1) return { distance: minDistance, dot: 0 };
  if (param.value < 0.5) {
    const dir = normalize(edge.direction(0)), q = normalize({ x: qax, y: qay });
    return { distance: minDistance, dot: Math.abs(dir.x * q.x + dir.y * q.y) };
  }
  const dir = normalize(edge.direction(1)), q = normalize({ x: p3.x - ox, y: p3.y - oy });
  return { distance: minDistance, dot: Math.abs(dir.x * q.x + dir.y * q.y) };
}

export type Bounds = { l: number; b: number; r: number; t: number };

function pointBounds(p: Vec, bounds: Bounds): void {
  if (p.x < bounds.l) bounds.l = p.x;
  if (p.y < bounds.b) bounds.b = p.y;
  if (p.x > bounds.r) bounds.r = p.x;
  if (p.y > bounds.t) bounds.t = p.y;
}

const shoelace = (a: Vec, b: Vec): number => (b.x - a.x) * (a.y + b.y);

/** A closed sequence of edge segments. */
export class Contour {
  edges: EdgeSegment[] = [];

  /** `Contour::winding`: 1 for counter-clockwise in y-up coordinates, -1 for clockwise, 0 when empty. */
  winding(): number {
    const edges = this.edges;
    if (edges.length === 0) return 0;
    let total = 0;
    if (edges.length === 1) {
      const a = edges[0]!.point(0), b = edges[0]!.point(1 / 3), c = edges[0]!.point(2 / 3);
      total += shoelace(a, b) + shoelace(b, c) + shoelace(c, a);
    } else if (edges.length === 2) {
      const a = edges[0]!.point(0), b = edges[0]!.point(0.5), c = edges[1]!.point(0), d = edges[1]!.point(0.5);
      total += shoelace(a, b) + shoelace(b, c) + shoelace(c, d) + shoelace(d, a);
    } else {
      let prev = edges[edges.length - 1]!.point(0);
      for (const edge of edges) {
        const cur = edge.point(0);
        total += shoelace(prev, cur);
        prev = cur;
      }
    }
    return sign(total);
  }

  reverse(): void {
    this.edges.reverse();
    for (const edge of this.edges) edge.reverse();
  }
}

const CORNER_DOT_EPSILON = 0.000001;
const DECONVERGE_OVERSHOOT = 10 / 9;

/** A glyph outline: contours of edge segments, y-up. */
export class Shape {
  contours: Contour[] = [];

  edgeCount(): number {
    let total = 0;
    for (const contour of this.contours) total += contour.edges.length;
    return total;
  }

  bounds(): Bounds {
    const bounds = { l: 1e240, b: 1e240, r: -1e240, t: -1e240 };
    for (const contour of this.contours) for (const edge of contour.edges) edge.bound(bounds);
    return bounds;
  }

  /** `Shape::boundMiters`: grows the bounds by the miters a border of this width makes at the shape's convex corners. */
  boundMiters(bounds: Bounds, border: number, miterLimit: number, polarity: number): void {
    for (const contour of this.contours) {
      const edges = contour.edges;
      if (edges.length === 0) continue;
      let prevDir = normalize(edges[edges.length - 1]!.direction(1), true);
      for (const edge of edges) {
        const dir = scale(-1, normalize(edge.direction(0), true));
        if (polarity * cross(prevDir, dir) >= 0) {
          let miterLength = miterLimit;
          const q = 0.5 * (1 - dot(prevDir, dir));
          if (q > 0) miterLength = Math.min(1 / Math.sqrt(q), miterLimit);
          pointBounds(add(edge.point(0), scale(border * miterLength, normalize(add(prevDir, dir), true))), bounds);
        }
        prevDir = normalize(edge.direction(1), true);
      }
    }
  }

  /** `Shape::normalize`: splits one-edge contours in thirds and pushes apart convergent edges at sharp corners. */
  normalize(): void {
    for (const contour of this.contours) {
      if (contour.edges.length === 1) {
        contour.edges = contour.edges[0]!.splitInThirds();
      } else if (contour.edges.length > 0) {
        let prevIndex = contour.edges.length - 1;
        for (let index = 0; index < contour.edges.length; ++index) {
          const prevEdge = contour.edges[prevIndex]!, edge = contour.edges[index]!;
          const prevDir = normalize(prevEdge.direction(1));
          const curDir = normalize(edge.direction(0));
          if (dot(prevDir, curDir) < CORNER_DOT_EPSILON - 1) {
            const factor = DECONVERGE_OVERSHOOT * Math.sqrt(1 - (CORNER_DOT_EPSILON - 1) * (CORNER_DOT_EPSILON - 1)) / (CORNER_DOT_EPSILON - 1);
            let axis = scale(factor, normalize(sub(curDir, prevDir)));
            if (convergentCurveOrdering(prevEdge, edge) < 0) axis = scale(-1, axis);
            contour.edges[prevIndex] = deconvergeEdge(prevEdge, 1, orthogonal(axis, true));
            contour.edges[index] = deconvergeEdge(contour.edges[index]!, 0, orthogonal(axis, false));
          }
          prevIndex = index;
        }
      }
    }
  }

  /** The crossings of the horizontal line y, sorted, with their running winding sums (`Shape::scanline` + `Scanline::preprocess`). */
  scanline(y: number): { x: number[]; winding: number[] } {
    const crossings: Array<{ x: number; dy: number }> = [];
    const x = [0, 0, 0], dy = [0, 0, 0];
    for (const contour of this.contours) {
      for (const edge of contour.edges) {
        const n = edge.scanlineIntersections(x, dy, y);
        for (let i = 0; i < n; ++i) crossings.push({ x: x[i]!, dy: dy[i]! });
      }
    }
    // A stable sort by x keeps equal crossings in edge order, so the result never depends on the engine's sort.
    crossings.sort((a, b) => sign(a.x - b.x));
    const xs: number[] = [], winding: number[] = [];
    let total = 0;
    for (const crossing of crossings) {
      total += crossing.dy;
      xs.push(crossing.x);
      winding.push(total);
    }
    return { x: xs, winding };
  }
}

function deconvergeEdge(edge: EdgeSegment, param: 0 | 1, vector: Vec): EdgeSegment {
  if (edge.order === 1) return edge;
  const cubic = edge.order === 2 ? edge.toCubic() : edge;
  const p = cubic.p;
  if (param === 0) p[1] = add(p[1]!, scale(length(sub(p[1]!, p[0]!)), vector));
  else p[2] = add(p[2]!, scale(length(sub(p[2]!, p[3]!)), vector));
  return cubic;
}

function simplifyDegenerateCurve(points: Vec[], order: number): number {
  if (order === 3 && (equal(points[1]!, points[0]!) || equal(points[1]!, points[3]!)) && (equal(points[2]!, points[0]!) || equal(points[2]!, points[3]!))) {
    points[1] = points[3]!;
    order = 1;
  }
  if (order === 2 && (equal(points[1]!, points[0]!) || equal(points[1]!, points[2]!))) {
    points[1] = points[2]!;
    order = 1;
  }
  if (order === 1 && equal(points[0]!, points[1]!)) order = 0;
  return order;
}

/** `convergentCurveOrdering` on the control points around `corner` (an index into `points`). */
function convergentOrderingAt(points: Vec[], corner: number, before: number, after: number): number {
  if (!(before > 0 && after > 0)) return 0;
  const at = (offset: number) => points[corner + offset]!;
  const zero = vec(0, 0);
  let a1 = sub(at(-1), at(0)), b1 = sub(at(1), at(0));
  let a2 = zero, b2 = zero, a3 = zero, b3 = zero;
  if (before >= 2) a2 = sub(sub(at(-2), at(-1)), a1);
  if (after >= 2) b2 = sub(sub(at(2), at(1)), b1);
  if (before >= 3) {
    a3 = sub(sub(sub(at(-3), at(-2)), sub(at(-2), at(-1))), a2);
    a2 = scale(3, a2);
  }
  if (after >= 3) {
    b3 = sub(sub(sub(at(3), at(2)), sub(at(2), at(1))), b2);
    b2 = scale(3, b2);
  }
  a1 = scale(before, a1);
  b1 = scale(after, b1);
  // Non-degenerate case.
  if (!isZero(a1) && !isZero(b1)) {
    const as = length(a1), bs = length(b1);
    let d = as * cross(a1, b2) + bs * cross(a2, b1);
    if (d) return sign(d);
    d = as * as * cross(a1, b3) + as * bs * cross(a2, b2) + bs * bs * cross(a3, b1);
    if (d) return sign(d);
    d = as * cross(a2, b3) + bs * cross(a3, b2);
    if (d) return sign(d);
    return sign(cross(a3, b3));
  }
  // Degenerate curve after the corner: swap the sides and flip the result.
  let s = 1;
  if (!isZero(a1)) {
    b1 = a1;
    [a2, b2] = [b2, a2];
    [a3, b3] = [b3, a3];
    s = -1;
  }
  // Degenerate curve before the corner.
  if (!isZero(b1)) {
    let d = cross(a3, b1);
    if (d) return s * sign(d);
    d = cross(a2, b2);
    if (d) return s * sign(d);
    d = cross(a3, b2);
    if (d) return s * sign(d);
    d = cross(a2, b3);
    if (d) return s * sign(d);
    return s * sign(cross(a3, b3));
  }
  // Degenerate curves on both sides of the corner.
  const d = Math.sqrt(length(a2)) * cross(a2, b3) + Math.sqrt(length(b2)) * cross(a3, b2);
  if (d) return sign(d);
  return sign(cross(a3, b3));
}

/** `convergentCurveOrdering(a, b)` for edge a ending where edge b starts. */
export function convergentCurveOrdering(a: EdgeSegment, b: EdgeSegment): number {
  const aPoints = a.p.map((point) => ({ ...point }));
  const bPoints = b.p.map((point) => ({ ...point }));
  if (!equal(aPoints[aPoints.length - 1]!, bPoints[0]!)) return 0;
  const aOrder = simplifyDegenerateCurve(aPoints, a.order);
  const bOrder = simplifyDegenerateCurve(bPoints, b.order);
  // The corner sits after a's first `aOrder` control points, followed by b's.
  const points = [...aPoints.slice(0, aOrder), ...bPoints];
  return convergentOrderingAt(points, aOrder, aOrder, bOrder);
}

// Edge colouring (`edge-coloring.cpp`).

const EDGE_LENGTH_PRECISION = 4;

/** The deterministic colour sequence msdfgen draws from its seed. */
class ColoringSeed {
  private seed: number;
  constructor(seed: number) {
    this.seed = seed;
  }
  extract2(): number {
    const v = this.seed % 2;
    this.seed = Math.floor(this.seed / 2);
    return v;
  }
  extract3(): number {
    const v = this.seed % 3;
    this.seed = Math.floor(this.seed / 3);
    return v;
  }
}

const symmetricalTrichotomy = (position: number, n: number): number => Math.trunc((3 * position + 1) / n) - 1;

function isCorner(aDir: Vec, bDir: Vec, crossThreshold: number): boolean {
  return dot(aDir, bDir) <= 0 || Math.abs(cross(aDir, bDir)) > crossThreshold;
}

function estimateEdgeLength(edge: EdgeSegment): number {
  let len = 0;
  let prev = edge.point(0);
  for (let i = 1; i <= EDGE_LENGTH_PRECISION; ++i) {
    const cur = edge.point((1 / EDGE_LENGTH_PRECISION) * i);
    len += length(sub(cur, prev));
    prev = cur;
  }
  return len;
}

function initColor(seed: ColoringSeed): EdgeColor {
  return [EdgeColor.CYAN, EdgeColor.MAGENTA, EdgeColor.YELLOW][seed.extract3()]!;
}

function switchColor(color: EdgeColor, seed: ColoringSeed, banned: EdgeColor = EdgeColor.BLACK): EdgeColor {
  const combined = color & banned;
  if (combined === EdgeColor.RED || combined === EdgeColor.GREEN || combined === EdgeColor.BLUE) return combined ^ EdgeColor.WHITE;
  const shifted = color << (1 + seed.extract2());
  return (shifted | (shifted >> 3)) & EdgeColor.WHITE;
}

/** A contour with one corner ("teardrop"): three colours around it, splitting its edges when it has fewer than three. */
function colorTeardrop(contour: Contour, corner: number, colors: [EdgeColor, EdgeColor, EdgeColor]): void {
  if (contour.edges.length >= 3) {
    const m = contour.edges.length;
    for (let i = 0; i < m; ++i) contour.edges[(corner + i) % m]!.color = colors[1 + symmetricalTrichotomy(i, m)]!;
  } else if (contour.edges.length >= 1) {
    // Fewer than three edge segments for three colours: the edges are split.
    const parts: Array<EdgeSegment | undefined> = new Array(7);
    const first = contour.edges[0]!.splitInThirds();
    parts[0 + 3 * corner] = first[0];
    parts[1 + 3 * corner] = first[1];
    parts[2 + 3 * corner] = first[2];
    if (contour.edges.length >= 2) {
      const second = contour.edges[1]!.splitInThirds();
      parts[3 - 3 * corner] = second[0];
      parts[4 - 3 * corner] = second[1];
      parts[5 - 3 * corner] = second[2];
      parts[0]!.color = parts[1]!.color = colors[0];
      parts[2]!.color = parts[3]!.color = colors[1];
      parts[4]!.color = parts[5]!.color = colors[2];
    } else {
      parts[0]!.color = colors[0];
      parts[1]!.color = colors[1];
      parts[2]!.color = colors[2];
    }
    const edges: EdgeSegment[] = [];
    for (let i = 0; parts[i]; ++i) edges.push(parts[i]!);
    contour.edges = edges;
  }
}

/** `edgeColoringSimple`. */
export function edgeColoringSimple(shape: Shape, angleThreshold: number, seedValue = 0): void {
  const crossThreshold = Math.sin(angleThreshold);
  const seed = new ColoringSeed(seedValue);
  let color = initColor(seed);
  for (const contour of shape.contours) {
    if (contour.edges.length === 0) continue;
    const corners: number[] = [];
    let prevDirection = contour.edges[contour.edges.length - 1]!.direction(1);
    contour.edges.forEach((edge, index) => {
      if (isCorner(normalize(prevDirection), normalize(edge.direction(0)), crossThreshold)) corners.push(index);
      prevDirection = edge.direction(1);
    });
    if (corners.length === 0) {
      color = switchColor(color, seed);
      for (const edge of contour.edges) edge.color = color;
    } else if (corners.length === 1) {
      color = switchColor(color, seed);
      const first = color;
      color = switchColor(color, seed);
      colorTeardrop(contour, corners[0]!, [first, EdgeColor.WHITE, color]);
    } else {
      const cornerCount = corners.length;
      let spline = 0;
      const start = corners[0]!;
      const m = contour.edges.length;
      color = switchColor(color, seed);
      const initialColor = color;
      for (let i = 0; i < m; ++i) {
        const index = (start + i) % m;
        if (spline + 1 < cornerCount && corners[spline + 1] === index) {
          ++spline;
          color = switchColor(color, seed, spline === cornerCount - 1 ? initialColor : EdgeColor.BLACK);
        }
        contour.edges[index]!.color = color;
      }
    }
  }
}

/** `edgeColoringInkTrap`: as simple colouring, but a short edge between two longer ones keeps its neighbours' colours apart. */
export function edgeColoringInkTrap(shape: Shape, angleThreshold: number, seedValue = 0): void {
  type Corner = { index: number; prevEdgeLengthEstimate: number; minor: boolean; color: EdgeColor };
  const crossThreshold = Math.sin(angleThreshold);
  const seed = new ColoringSeed(seedValue);
  let color = initColor(seed);
  for (const contour of shape.contours) {
    if (contour.edges.length === 0) continue;
    let splineLength = 0;
    const corners: Corner[] = [];
    let prevDirection = contour.edges[contour.edges.length - 1]!.direction(1);
    contour.edges.forEach((edge, index) => {
      if (isCorner(normalize(prevDirection), normalize(edge.direction(0)), crossThreshold)) {
        corners.push({ index, prevEdgeLengthEstimate: splineLength, minor: false, color: EdgeColor.BLACK });
        splineLength = 0;
      }
      splineLength += estimateEdgeLength(edge);
      prevDirection = edge.direction(1);
    });
    if (corners.length === 0) {
      color = switchColor(color, seed);
      for (const edge of contour.edges) edge.color = color;
    } else if (corners.length === 1) {
      color = switchColor(color, seed);
      const first = color;
      color = switchColor(color, seed);
      colorTeardrop(contour, corners[0]!.index, [first, EdgeColor.WHITE, color]);
    } else {
      const cornerCount = corners.length;
      let majorCornerCount = cornerCount;
      if (cornerCount > 3) {
        corners[0]!.prevEdgeLengthEstimate += splineLength;
        for (let i = 0; i < cornerCount; ++i) {
          if (
            corners[i]!.prevEdgeLengthEstimate > corners[(i + 1) % cornerCount]!.prevEdgeLengthEstimate &&
            corners[(i + 1) % cornerCount]!.prevEdgeLengthEstimate < corners[(i + 2) % cornerCount]!.prevEdgeLengthEstimate
          ) {
            corners[i]!.minor = true;
            --majorCornerCount;
          }
        }
      }
      let initialColor: EdgeColor = EdgeColor.BLACK;
      for (let i = 0; i < cornerCount; ++i) {
        if (!corners[i]!.minor) {
          --majorCornerCount;
          color = switchColor(color, seed, majorCornerCount ? EdgeColor.BLACK : initialColor);
          corners[i]!.color = color;
          if (!initialColor) initialColor = color;
        }
      }
      for (let i = 0; i < cornerCount; ++i) {
        if (corners[i]!.minor) {
          const nextColor = corners[(i + 1) % cornerCount]!.color;
          corners[i]!.color = (color & nextColor) ^ EdgeColor.WHITE;
        } else color = corners[i]!.color;
      }
      let spline = 0;
      const start = corners[0]!.index;
      color = corners[0]!.color;
      const m = contour.edges.length;
      for (let i = 0; i < m; ++i) {
        const index = (start + i) % m;
        if (spline + 1 < cornerCount && corners[spline + 1]!.index === index) color = corners[++spline]!.color;
        contour.edges[index]!.color = color;
      }
    }
  }
}
