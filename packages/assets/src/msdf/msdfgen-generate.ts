/*
 * A TypeScript port of msdfgen's multi-channel distance field generator: the multi-distance edge selector, the
 * overlapping contour combiner, the shape distance finder, the scanline sign correction and the MSDF error correction
 * (https://github.com/Chlumsky/msdfgen, core/ at commit ec84cd53590bb114c5a7fa4fe7be5adafec6276a), MIT License,
 * Copyright (c) 2014 - 2026 Viktor Chlumsky. The licence text ships in the third-party notices.
 *
 * The pipeline is msdf-atlas-gen's for a glyph without Skia geometry preprocessing (`msdfGenerator` with overlap
 * support and the scanline pass): generate with error correction off, correct each texel's sign against the non-zero
 * fill of the outline, then run edge-priority error correction without exact distance checks.
 */
import {
  EdgeColor,
  type EdgeSegment,
  type Shape,
  type SignedDistance,
  dot,
  cross,
  median,
  newSignedDistance,
  nonZeroSign,
  normalize,
  sdLess,
  solveQuadratic,
} from "./msdfgen-shape";

const DISTANCE_DELTA_FACTOR = 1.001;

type EdgeCache = {
  px: number;
  py: number;
  absDistance: number;
  aDomainDistance: number;
  bDomainDistance: number;
  aPerpendicularDistance: number;
  bPerpendicularDistance: number;
};

const newEdgeCache = (): EdgeCache => ({
  px: 0, py: 0, absDistance: 0, aDomainDistance: 0, bDomainDistance: 0, aPerpendicularDistance: 0, bPerpendicularDistance: 0,
});

/** `PerpendicularDistanceSelectorBase`: one channel's nearest true and perpendicular distances. */
class PerpendicularChannel {
  minTrueDistance: SignedDistance = newSignedDistance();
  minNegativePerpendicularDistance = -Math.abs(this.minTrueDistance.distance);
  minPositivePerpendicularDistance = Math.abs(this.minTrueDistance.distance);
  nearEdge: EdgeSegment | null = null;
  nearEdgeParam = 0;

  reset(delta: number): void {
    this.minTrueDistance.distance += nonZeroSign(this.minTrueDistance.distance) * delta;
    this.minNegativePerpendicularDistance = -Math.abs(this.minTrueDistance.distance);
    this.minPositivePerpendicularDistance = Math.abs(this.minTrueDistance.distance);
    this.nearEdge = null;
    this.nearEdgeParam = 0;
  }

  isEdgeRelevant(cache: EdgeCache, px: number, py: number): boolean {
    const dx = px - cache.px, dy = py - cache.py;
    const delta = DISTANCE_DELTA_FACTOR * Math.sqrt(dx * dx + dy * dy);
    return (
      cache.absDistance - delta <= Math.abs(this.minTrueDistance.distance) ||
      Math.abs(cache.aDomainDistance) < delta ||
      Math.abs(cache.bDomainDistance) < delta ||
      (cache.aDomainDistance > 0 && (cache.aPerpendicularDistance < 0
        ? cache.aPerpendicularDistance + delta >= this.minNegativePerpendicularDistance
        : cache.aPerpendicularDistance - delta <= this.minPositivePerpendicularDistance)) ||
      (cache.bDomainDistance > 0 && (cache.bPerpendicularDistance < 0
        ? cache.bPerpendicularDistance + delta >= this.minNegativePerpendicularDistance
        : cache.bPerpendicularDistance - delta <= this.minPositivePerpendicularDistance))
    );
  }

  addEdgeTrueDistance(edge: EdgeSegment, distance: SignedDistance, param: number): void {
    if (sdLess(distance, this.minTrueDistance)) {
      this.minTrueDistance = { distance: distance.distance, dot: distance.dot };
      this.nearEdge = edge;
      this.nearEdgeParam = param;
    }
  }

  addEdgePerpendicularDistance(distance: number): void {
    if (distance <= 0 && distance > this.minNegativePerpendicularDistance) this.minNegativePerpendicularDistance = distance;
    if (distance >= 0 && distance < this.minPositivePerpendicularDistance) this.minPositivePerpendicularDistance = distance;
  }

  merge(other: PerpendicularChannel): void {
    if (sdLess(other.minTrueDistance, this.minTrueDistance)) {
      this.minTrueDistance = { distance: other.minTrueDistance.distance, dot: other.minTrueDistance.dot };
      this.nearEdge = other.nearEdge;
      this.nearEdgeParam = other.nearEdgeParam;
    }
    if (other.minNegativePerpendicularDistance > this.minNegativePerpendicularDistance) this.minNegativePerpendicularDistance = other.minNegativePerpendicularDistance;
    if (other.minPositivePerpendicularDistance < this.minPositivePerpendicularDistance) this.minPositivePerpendicularDistance = other.minPositivePerpendicularDistance;
  }

  computeDistance(px: number, py: number): number {
    let minDistance = this.minTrueDistance.distance < 0 ? this.minNegativePerpendicularDistance : this.minPositivePerpendicularDistance;
    if (this.nearEdge) {
      const distance = { distance: this.minTrueDistance.distance, dot: this.minTrueDistance.dot };
      this.nearEdge.distanceToPerpendicularDistance(distance, px, py, this.nearEdgeParam);
      if (Math.abs(distance.distance) < Math.abs(minDistance)) minDistance = distance.distance;
    }
    return minDistance;
  }
}

/** `getPerpendicularDistance`: the new distance when the point lies beyond the edge's end along `edgeDir`, else null. */
function perpendicularDistance(distance: number, epx: number, epy: number, dirX: number, dirY: number): number | null {
  const ts = epx * dirX + epy * dirY;
  if (ts > 0) {
    const value = epx * dirY - epy * dirX;
    if (Math.abs(value) < Math.abs(distance)) return value;
  }
  return null;
}

export type MultiDistance = { r: number; g: number; b: number };

const PARAM = { value: 0 };

/** `MultiDistanceSelector`: per-channel pseudo-distances, each channel seeing only edges of its colour. */
class MultiDistanceSelector {
  px = 0;
  py = 0;
  readonly r = new PerpendicularChannel();
  readonly g = new PerpendicularChannel();
  readonly b = new PerpendicularChannel();

  reset(px: number, py: number): void {
    const dx = px - this.px, dy = py - this.py;
    const delta = DISTANCE_DELTA_FACTOR * Math.sqrt(dx * dx + dy * dy);
    this.r.reset(delta);
    this.g.reset(delta);
    this.b.reset(delta);
    this.px = px;
    this.py = py;
  }

  addEdge(cache: EdgeCache, prevEdge: EdgeSegment, edge: EdgeSegment, nextEdge: EdgeSegment): void {
    const { px, py } = this;
    const color = edge.color;
    if (
      (color & EdgeColor.RED && this.r.isEdgeRelevant(cache, px, py)) ||
      (color & EdgeColor.GREEN && this.g.isEdgeRelevant(cache, px, py)) ||
      (color & EdgeColor.BLUE && this.b.isEdgeRelevant(cache, px, py))
    ) {
      const distance = edge.signedDistance(px, py, PARAM);
      const param = PARAM.value;
      if (color & EdgeColor.RED) this.r.addEdgeTrueDistance(edge, distance, param);
      if (color & EdgeColor.GREEN) this.g.addEdgeTrueDistance(edge, distance, param);
      if (color & EdgeColor.BLUE) this.b.addEdgeTrueDistance(edge, distance, param);
      cache.px = px;
      cache.py = py;
      cache.absDistance = Math.abs(distance.distance);
      const start = edge.p[0]!, end = edge.p[edge.p.length - 1]!;
      const apx = px - start.x, apy = py - start.y;
      const bpx = px - end.x, bpy = py - end.y;
      const aDir = normalize(edge.direction(0), true);
      const bDir = normalize(edge.direction(1), true);
      const prevDir = normalize(prevEdge.direction(1), true);
      const nextDir = normalize(nextEdge.direction(0), true);
      const aBisector = normalize({ x: prevDir.x + aDir.x, y: prevDir.y + aDir.y }, true);
      const bBisector = normalize({ x: bDir.x + nextDir.x, y: bDir.y + nextDir.y }, true);
      const add = apx * aBisector.x + apy * aBisector.y;
      const bdd = -(bpx * bBisector.x + bpy * bBisector.y);
      if (add > 0) {
        let pd = distance.distance;
        const found = perpendicularDistance(pd, apx, apy, -aDir.x, -aDir.y);
        if (found !== null) {
          pd = -found;
          if (color & EdgeColor.RED) this.r.addEdgePerpendicularDistance(pd);
          if (color & EdgeColor.GREEN) this.g.addEdgePerpendicularDistance(pd);
          if (color & EdgeColor.BLUE) this.b.addEdgePerpendicularDistance(pd);
        }
        cache.aPerpendicularDistance = pd;
      }
      if (bdd > 0) {
        let pd = distance.distance;
        const found = perpendicularDistance(pd, bpx, bpy, bDir.x, bDir.y);
        if (found !== null) {
          pd = found;
          if (color & EdgeColor.RED) this.r.addEdgePerpendicularDistance(pd);
          if (color & EdgeColor.GREEN) this.g.addEdgePerpendicularDistance(pd);
          if (color & EdgeColor.BLUE) this.b.addEdgePerpendicularDistance(pd);
        }
        cache.bPerpendicularDistance = pd;
      }
      cache.aDomainDistance = add;
      cache.bDomainDistance = bdd;
    }
  }

  merge(other: MultiDistanceSelector): void {
    this.r.merge(other.r);
    this.g.merge(other.g);
    this.b.merge(other.b);
  }

  distance(): MultiDistance {
    return { r: this.r.computeDistance(this.px, this.py), g: this.g.computeDistance(this.px, this.py), b: this.b.computeDistance(this.px, this.py) };
  }
}

const resolve = (distance: MultiDistance): number => median(distance.r, distance.g, distance.b);

/** `OverlappingContourCombiner<MultiDistanceSelector>`: resolves contours that overlap with the same winding. */
class OverlappingContourCombiner {
  private readonly windings: number[];
  readonly selectors: MultiDistanceSelector[];
  private px = 0;
  private py = 0;

  constructor(shape: Shape) {
    this.windings = shape.contours.map((contour) => contour.winding());
    this.selectors = shape.contours.map(() => new MultiDistanceSelector());
  }

  reset(px: number, py: number): void {
    this.px = px;
    this.py = py;
    for (const selector of this.selectors) selector.reset(px, py);
  }

  distance(): MultiDistance {
    const count = this.selectors.length;
    const shapeSelector = new MultiDistanceSelector();
    const innerSelector = new MultiDistanceSelector();
    const outerSelector = new MultiDistanceSelector();
    shapeSelector.reset(this.px, this.py);
    innerSelector.reset(this.px, this.py);
    outerSelector.reset(this.px, this.py);
    const contourDistances: MultiDistance[] = new Array(count);
    for (let i = 0; i < count; ++i) {
      const edgeDistance = this.selectors[i]!.distance();
      contourDistances[i] = edgeDistance;
      shapeSelector.merge(this.selectors[i]!);
      if (this.windings[i]! > 0 && resolve(edgeDistance) >= 0) innerSelector.merge(this.selectors[i]!);
      if (this.windings[i]! < 0 && resolve(edgeDistance) <= 0) outerSelector.merge(this.selectors[i]!);
    }
    const shapeDistance = shapeSelector.distance();
    const innerDistance = innerSelector.distance();
    const outerDistance = outerSelector.distance();
    const innerScalarDistance = resolve(innerDistance);
    const outerScalarDistance = resolve(outerDistance);
    let distance: MultiDistance;
    let winding: number;
    if (innerScalarDistance >= 0 && Math.abs(innerScalarDistance) <= Math.abs(outerScalarDistance)) {
      distance = innerDistance;
      winding = 1;
      for (let i = 0; i < count; ++i) {
        if (this.windings[i]! > 0) {
          const contourDistance = contourDistances[i]!;
          if (Math.abs(resolve(contourDistance)) < Math.abs(outerScalarDistance) && resolve(contourDistance) > resolve(distance)) distance = contourDistance;
        }
      }
    } else if (outerScalarDistance <= 0 && Math.abs(outerScalarDistance) < Math.abs(innerScalarDistance)) {
      distance = outerDistance;
      winding = -1;
      for (let i = 0; i < count; ++i) {
        if (this.windings[i]! < 0) {
          const contourDistance = contourDistances[i]!;
          if (Math.abs(resolve(contourDistance)) < Math.abs(innerScalarDistance) && resolve(contourDistance) < resolve(distance)) distance = contourDistance;
        }
      }
    } else return shapeDistance;
    for (let i = 0; i < count; ++i) {
      if (this.windings[i] !== winding) {
        const contourDistance = contourDistances[i]!;
        if (resolve(contourDistance) * resolve(distance) >= 0 && Math.abs(resolve(contourDistance)) < Math.abs(resolve(distance))) distance = contourDistance;
      }
    }
    if (resolve(distance) === resolve(shapeDistance)) distance = shapeDistance;
    return distance;
  }
}

/** `ShapeDistanceFinder`: the combined distance at a point, reusing each edge's cache between neighbouring points. */
class ShapeDistanceFinder {
  private readonly shape: Shape;
  private readonly combiner: OverlappingContourCombiner;
  private readonly caches: EdgeCache[];

  constructor(shape: Shape) {
    this.shape = shape;
    this.combiner = new OverlappingContourCombiner(shape);
    this.caches = Array.from({ length: shape.edgeCount() }, newEdgeCache);
  }

  distance(px: number, py: number): MultiDistance {
    this.combiner.reset(px, py);
    let cacheIndex = 0;
    this.shape.contours.forEach((contour, contourIndex) => {
      const edges = contour.edges;
      if (edges.length === 0) return;
      const selector = this.combiner.selectors[contourIndex]!;
      let prevEdge = edges.length >= 2 ? edges[edges.length - 2]! : edges[0]!;
      let curEdge = edges[edges.length - 1]!;
      for (const nextEdge of edges) {
        selector.addEdge(this.caches[cacheIndex++]!, prevEdge, curEdge, nextEdge);
        prevEdge = curEdge;
        curEdge = nextEdge;
      }
    });
    return this.combiner.distance();
  }
}

/** The true signed distance from a point to the shape (`SimpleTrueShapeDistanceFinder::oneShotDistance`). */
export function trueDistance(shape: Shape, px: number, py: number): number {
  let min = newSignedDistance();
  for (const contour of shape.contours) {
    for (const edge of contour.edges) {
      const distance = edge.signedDistance(px, py, PARAM);
      if (sdLess(distance, min)) min = distance;
    }
  }
  return min.distance;
}

/**
 * Where a glyph's distance field sits: pixel = scale × (shape + translate), and distances map `range` (shape units,
 * centred on the edge) onto 0..1.
 */
export type MsdfTransform = { scale: number; translateX: number; translateY: number; range: number };

/** A width × height × 3 float distance field, row 0 at the bottom (msdfgen's y-up bitmap). */
export type MsdfBitmap = { width: number; height: number; pixels: Float32Array };

/** `generateMSDF` with overlap support and error correction disabled (it runs after the sign pass). */
function generateDistanceField(output: MsdfBitmap, shape: Shape, transform: MsdfTransform): void {
  const finder = new ShapeDistanceFinder(shape);
  const { width, height, pixels } = output;
  const mapScale = 1 / transform.range, mapTranslate = transform.range / 2;
  let xDirection = 1;
  for (let y = 0; y < height; ++y) {
    let x = xDirection < 0 ? width - 1 : 0;
    for (let col = 0; col < width; ++col) {
      const px = (x + 0.5) / transform.scale - transform.translateX;
      const py = (y + 0.5) / transform.scale - transform.translateY;
      const distance = finder.distance(px, py);
      const offset = (y * width + x) * 3;
      pixels[offset] = mapScale * (distance.r + mapTranslate);
      pixels[offset + 1] = mapScale * (distance.g + mapTranslate);
      pixels[offset + 2] = mapScale * (distance.b + mapTranslate);
      x += xDirection;
    }
    xDirection = -xDirection;
  }
}

/** `distanceSignCorrection` for a multi-channel field with the non-zero fill rule. */
function distanceSignCorrection(output: MsdfBitmap, shape: Shape, transform: MsdfTransform): void {
  const { width: w, height: h, pixels } = output;
  if (!(w && h)) return;
  const zero = 0.5, doubleZero = 1;
  let ambiguous = false;
  const match = new Int8Array(w * h);
  for (let y = 0; y < h; ++y) {
    const line = shape.scanline((y + 0.5) / transform.scale - transform.translateY);
    let index = 0;
    for (let x = 0; x < w; ++x) {
      const sx = (x + 0.5) / transform.scale - transform.translateX;
      // The running winding at sx: the last crossing at or before it.
      while (index < line.x.length && sx >= line.x[index]!) ++index;
      const fill = index > 0 && line.winding[index - 1] !== 0;
      const offset = (y * w + x) * 3;
      const sd = median(pixels[offset]!, pixels[offset + 1]!, pixels[offset + 2]!);
      if (sd === zero) ambiguous = true;
      else if ((sd > zero) !== fill) {
        pixels[offset] = doubleZero - pixels[offset]!;
        pixels[offset + 1] = doubleZero - pixels[offset + 1]!;
        pixels[offset + 2] = doubleZero - pixels[offset + 2]!;
        match[y * w + x] = -1;
      } else match[y * w + x] = 1;
    }
  }
  // Necessary to avoid artifacts when the whole shape is inverted.
  if (ambiguous) {
    for (let y = 0; y < h; ++y) {
      for (let x = 0; x < w; ++x) {
        const i = y * w + x;
        if (match[i]) continue;
        let neighborMatch = 0;
        if (x > 0) neighborMatch += match[i - 1]!;
        if (x < w - 1) neighborMatch += match[i + 1]!;
        if (y > 0) neighborMatch += match[i - w]!;
        if (y < h - 1) neighborMatch += match[i + w]!;
        if (neighborMatch < 0) {
          const offset = i * 3;
          pixels[offset] = doubleZero - pixels[offset]!;
          pixels[offset + 1] = doubleZero - pixels[offset + 1]!;
          pixels[offset + 2] = doubleZero - pixels[offset + 2]!;
        }
      }
    }
  }
}

// Error correction (`MSDFErrorCorrection.cpp`), edge-priority mode without exact distance checks.

const ARTIFACT_T_EPSILON = 0.01;
const PROTECTION_RADIUS_TOLERANCE = 1.001;
const MIN_DEVIATION_RATIO = 10 / 9;
const STENCIL_ERROR = 1;
const STENCIL_PROTECTED = 2;
const CLASSIFIER_FLAG_CANDIDATE = 1;
const CLASSIFIER_FLAG_ARTIFACT = 2;
const f32 = Math.fround;

/** A texel's three channels (a view into the bitmap). */
type Texel = Float32Array;

/** `BaseArtifactClassifier::rangeTest`. */
function rangeTest(span: number, protectedFlag: boolean, at: number, bt: number, xt: number, am: number, bm: number, xm: number): number {
  if ((am > 0.5 && bm > 0.5 && xm <= 0.5) || (am < 0.5 && bm < 0.5 && xm >= 0.5) || (!protectedFlag && median(am, bm, xm) !== xm)) {
    const axSpan = (xt - at) * span, bxSpan = (bt - xt) * span;
    if (!(xm >= am - axSpan && xm <= am + axSpan && xm >= bm - bxSpan && xm <= bm + bxSpan)) return CLASSIFIER_FLAG_CANDIDATE | CLASSIFIER_FLAG_ARTIFACT;
    return CLASSIFIER_FLAG_CANDIDATE;
  }
  return 0;
}

const mixF = (a: number, b: number, t: number): number => f32((1 - t) * a + t * b);

function interpolatedMedian(a: Texel, b: Texel, t: number): number {
  return median(mixF(a[0]!, b[0]!, t), mixF(a[1]!, b[1]!, t), mixF(a[2]!, b[2]!, t));
}

function interpolatedMedianQuadratic(a: Texel, l: number[], q: number[], t: number): number {
  return f32(median(t * (t * q[0]! + l[0]!) + a[0]!, t * (t * q[1]! + l[1]!) + a[1]!, t * (t * q[2]! + l[2]!) + a[2]!));
}

function hasLinearArtifactInner(span: number, protectedFlag: boolean, am: number, bm: number, a: Texel, b: Texel, dA: number, dB: number): boolean {
  const t = dA / f32(dA - dB);
  if (t > ARTIFACT_T_EPSILON && t < 1 - ARTIFACT_T_EPSILON) {
    const xm = interpolatedMedian(a, b, t);
    return (rangeTest(span, protectedFlag, 0, 1, t, am, bm, xm) & CLASSIFIER_FLAG_ARTIFACT) !== 0;
  }
  return false;
}

const DIAGONAL_ROOTS = [0, 0];

function hasDiagonalArtifactInner(
  span: number, protectedFlag: boolean, am: number, dm: number, a: Texel, l: number[], q: number[],
  dA: number, dBC: number, dD: number, tEx0: number, tEx1: number,
): boolean {
  const t = DIAGONAL_ROOTS;
  const solutions = solveQuadratic(t, f32(f32(dD - dBC) + dA), f32(f32(dBC - dA) - dA), dA);
  for (let i = 0; i < solutions; ++i) {
    const ti = t[i]!;
    // Solutions at 0 and 1 are singularities: two channels are usually equal at texels.
    if (ti > ARTIFACT_T_EPSILON && ti < 1 - ARTIFACT_T_EPSILON) {
      const xm = interpolatedMedianQuadratic(a, l, q, ti);
      let rangeFlags = rangeTest(span, protectedFlag, 0, 1, ti, am, dm, xm);
      for (const tEx of [tEx0, tEx1]) {
        if (tEx > 0 && tEx < 1) {
          const tEnd = [0, 1], em = [am, dm];
          const side = tEx > ti ? 1 : 0;
          tEnd[side] = tEx;
          em[side] = interpolatedMedianQuadratic(a, l, q, tEx);
          rangeFlags |= rangeTest(span, protectedFlag, tEnd[0]!, tEnd[1]!, ti, em[0]!, em[1]!, xm);
        }
      }
      if (rangeFlags & CLASSIFIER_FLAG_ARTIFACT) return true;
    }
  }
  return false;
}

function hasLinearArtifact(span: number, protectedFlag: boolean, am: number, a: Texel, b: Texel): boolean {
  const bm = median(b[0]!, b[1]!, b[2]!);
  return (
    // Of the pair, only the texel further from the edge is reported, to limit side effects.
    Math.abs(f32(am - 0.5)) >= Math.abs(f32(bm - 0.5)) && (
      hasLinearArtifactInner(span, protectedFlag, am, bm, a, b, f32(a[1]! - a[0]!), f32(b[1]! - b[0]!)) ||
      hasLinearArtifactInner(span, protectedFlag, am, bm, a, b, f32(a[2]! - a[1]!), f32(b[2]! - b[1]!)) ||
      hasLinearArtifactInner(span, protectedFlag, am, bm, a, b, f32(a[0]! - a[2]!), f32(b[0]! - b[2]!))
    )
  );
}

function hasDiagonalArtifact(span: number, protectedFlag: boolean, am: number, a: Texel, b: Texel, c: Texel, d: Texel): boolean {
  const dm = median(d[0]!, d[1]!, d[2]!);
  if (Math.abs(f32(am - 0.5)) >= Math.abs(f32(dm - 0.5))) {
    const abc = [f32(a[0]! - b[0]! - c[0]!), f32(a[1]! - b[1]! - c[1]!), f32(a[2]! - b[2]! - c[2]!)];
    const l = [f32(-a[0]! - abc[0]!), f32(-a[1]! - abc[1]!), f32(-a[2]! - abc[2]!)];
    const q = [f32(d[0]! + abc[0]!), f32(d[1]! + abc[1]!), f32(d[2]! + abc[2]!)];
    const tEx = [-0.5 * l[0]! / q[0]!, -0.5 * l[1]! / q[1]!, -0.5 * l[2]! / q[2]!];
    return (
      hasDiagonalArtifactInner(span, protectedFlag, am, dm, a, l, q, f32(a[1]! - a[0]!), f32(b[1]! - b[0]! + c[1]! - c[0]!), f32(d[1]! - d[0]!), tEx[0]!, tEx[1]!) ||
      hasDiagonalArtifactInner(span, protectedFlag, am, dm, a, l, q, f32(a[2]! - a[1]!), f32(b[2]! - b[1]! + c[2]! - c[1]!), f32(d[2]! - d[1]!), tEx[1]!, tEx[2]!) ||
      hasDiagonalArtifactInner(span, protectedFlag, am, dm, a, l, q, f32(a[0]! - a[2]!), f32(b[0]! - b[2]! + c[0]! - c[2]!), f32(d[0]! - d[2]!), tEx[2]!, tEx[0]!)
    );
  }
  return false;
}

/** Whether `channel` makes an edge between texels a and b (`edgeBetweenTexelsChannel`). */
function edgeBetweenTexelsChannel(a: Texel, b: Texel, channel: number): boolean {
  const t = (a[channel]! - 0.5) / f32(a[channel]! - b[channel]!);
  if (t > 0 && t < 1) {
    const c = [mixF(a[0]!, b[0]!, t), mixF(a[1]!, b[1]!, t), mixF(a[2]!, b[2]!, t)];
    return median(c[0]!, c[1]!, c[2]!) === c[channel];
  }
  return false;
}

function edgeBetweenTexels(a: Texel, b: Texel): number {
  return (edgeBetweenTexelsChannel(a, b, 0) ? EdgeColor.RED : 0) +
    (edgeBetweenTexelsChannel(a, b, 1) ? EdgeColor.GREEN : 0) +
    (edgeBetweenTexelsChannel(a, b, 2) ? EdgeColor.BLUE : 0);
}

function protectExtremeChannels(stencil: Uint8Array, index: number, msd: Texel, m: number, mask: number): void {
  if ((mask & EdgeColor.RED && msd[0] !== m) || (mask & EdgeColor.GREEN && msd[1] !== m) || (mask & EdgeColor.BLUE && msd[2] !== m)) {
    stencil[index]! |= STENCIL_PROTECTED;
  }
}

function msdfErrorCorrection(output: MsdfBitmap, shape: Shape, transform: MsdfTransform): void {
  const { width: w, height: h, pixels } = output;
  const stencil = new Uint8Array(w * h);
  const texel = (x: number, y: number): Texel => pixels.subarray((y * w + x) * 3, (y * w + x) * 3 + 3);
  // The distance delta of one texel: (1 / scale) shape units in 0..1 distance values.
  const unit = 1 / transform.range / transform.scale;

  // protectCorners: the four texels around each corner where the colour changes.
  for (const contour of shape.contours) {
    if (contour.edges.length === 0) continue;
    let prevEdge = contour.edges[contour.edges.length - 1]!;
    for (const edge of contour.edges) {
      const commonColor = prevEdge.color & edge.color;
      if (!(commonColor & (commonColor - 1))) {
        const start = edge.p[0]!;
        const px = transform.scale * (start.x + transform.translateX);
        const py = transform.scale * (start.y + transform.translateY);
        const l = Math.floor(px - 0.5), b = Math.floor(py - 0.5), r = l + 1, t = b + 1;
        if (l < w && b < h && r >= 0 && t >= 0) {
          if (l >= 0 && b >= 0) stencil[b * w + l]! |= STENCIL_PROTECTED;
          if (r < w && b >= 0) stencil[b * w + r]! |= STENCIL_PROTECTED;
          if (l >= 0 && t < h) stencil[t * w + l]! |= STENCIL_PROTECTED;
          if (r < w && t < h) stencil[t * w + r]! |= STENCIL_PROTECTED;
        }
      }
      prevEdge = edge;
    }
  }

  // protectEdges: texels whose non-median channel makes an edge with a neighbour.
  const medianAt = (x: number, y: number) => {
    const o = (y * w + x) * 3;
    return median(pixels[o]!, pixels[o + 1]!, pixels[o + 2]!);
  };
  let radius = f32(PROTECTION_RADIUS_TOLERANCE * unit);
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w - 1; ++x) {
      const lm = medianAt(x, y), rm = medianAt(x + 1, y);
      if (f32(Math.abs(f32(lm - 0.5)) + Math.abs(f32(rm - 0.5))) < radius) {
        const left = texel(x, y), right = texel(x + 1, y);
        const mask = edgeBetweenTexels(left, right);
        protectExtremeChannels(stencil, y * w + x, left, lm, mask);
        protectExtremeChannels(stencil, y * w + x + 1, right, rm, mask);
      }
    }
  }
  for (let y = 0; y < h - 1; ++y) {
    for (let x = 0; x < w; ++x) {
      const bm = medianAt(x, y), tm = medianAt(x, y + 1);
      if (f32(Math.abs(f32(bm - 0.5)) + Math.abs(f32(tm - 0.5))) < radius) {
        const bottom = texel(x, y), top = texel(x, y + 1);
        const mask = edgeBetweenTexels(bottom, top);
        protectExtremeChannels(stencil, y * w + x, bottom, bm, mask);
        protectExtremeChannels(stencil, (y + 1) * w + x, top, tm, mask);
      }
    }
  }
  radius = f32(PROTECTION_RADIUS_TOLERANCE * unit * Math.SQRT2);
  for (let y = 0; y < h - 1; ++y) {
    for (let x = 0; x < w - 1; ++x) {
      const mlb = medianAt(x, y), mrb = medianAt(x + 1, y), mlt = medianAt(x, y + 1), mrt = medianAt(x + 1, y + 1);
      if (f32(Math.abs(f32(mlb - 0.5)) + Math.abs(f32(mrt - 0.5))) < radius) {
        const lb = texel(x, y), rt = texel(x + 1, y + 1);
        const mask = edgeBetweenTexels(lb, rt);
        protectExtremeChannels(stencil, y * w + x, lb, mlb, mask);
        protectExtremeChannels(stencil, (y + 1) * w + x + 1, rt, mrt, mask);
      }
      if (f32(Math.abs(f32(mrb - 0.5)) + Math.abs(f32(mlt - 0.5))) < radius) {
        const rb = texel(x + 1, y), lt = texel(x, y + 1);
        const mask = edgeBetweenTexels(rb, lt);
        protectExtremeChannels(stencil, y * w + x + 1, rb, mrb, mask);
        protectExtremeChannels(stencil, (y + 1) * w + x, lt, mlt, mask);
      }
    }
  }

  // findErrors: texels whose interpolation with a neighbour makes an artifact.
  const hSpan = MIN_DEVIATION_RATIO * unit;
  const vSpan = hSpan;
  const dSpan = MIN_DEVIATION_RATIO * unit * Math.SQRT2;
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const c = texel(x, y);
      const cm = median(c[0]!, c[1]!, c[2]!);
      const protectedFlag = (stencil[y * w + x]! & STENCIL_PROTECTED) !== 0;
      const l = x > 0 ? texel(x - 1, y) : null;
      const b = y > 0 ? texel(x, y - 1) : null;
      const r = x < w - 1 ? texel(x + 1, y) : null;
      const t = y < h - 1 ? texel(x, y + 1) : null;
      const error =
        (l !== null && hasLinearArtifact(hSpan, protectedFlag, cm, c, l)) ||
        (b !== null && hasLinearArtifact(vSpan, protectedFlag, cm, c, b)) ||
        (r !== null && hasLinearArtifact(hSpan, protectedFlag, cm, c, r)) ||
        (t !== null && hasLinearArtifact(vSpan, protectedFlag, cm, c, t)) ||
        (l !== null && b !== null && hasDiagonalArtifact(dSpan, protectedFlag, cm, c, l, b, texel(x - 1, y - 1))) ||
        (r !== null && b !== null && hasDiagonalArtifact(dSpan, protectedFlag, cm, c, r, b, texel(x + 1, y - 1))) ||
        (l !== null && t !== null && hasDiagonalArtifact(dSpan, protectedFlag, cm, c, l, t, texel(x - 1, y + 1))) ||
        (r !== null && t !== null && hasDiagonalArtifact(dSpan, protectedFlag, cm, c, r, t, texel(x + 1, y + 1)));
      if (error) stencil[y * w + x]! |= STENCIL_ERROR;
    }
  }

  // apply: flagged texels take their median in every channel.
  for (let i = 0; i < w * h; ++i) {
    if (stencil[i]! & STENCIL_ERROR) {
      const o = i * 3;
      const m = median(pixels[o]!, pixels[o + 1]!, pixels[o + 2]!);
      pixels[o] = m;
      pixels[o + 1] = m;
      pixels[o + 2] = m;
    }
  }
}

/** A coloured shape's multi-channel distance field, as msdf-atlas-gen generates a glyph without geometry preprocessing. */
export function generateGlyphMsdf(shape: Shape, transform: MsdfTransform, width: number, height: number): MsdfBitmap {
  const output: MsdfBitmap = { width, height, pixels: new Float32Array(width * height * 3) };
  if (width === 0 || height === 0) return output;
  generateDistanceField(output, shape, transform);
  distanceSignCorrection(output, shape, transform);
  msdfErrorCorrection(output, shape, transform);
  return output;
}

/** `pixelFloatToByte`: a 0..1 value as a byte, as msdfgen stores it. */
export function distanceToByte(value: number): number {
  const clamped = value >= 0 && value <= 1 ? value : value > 0 ? 1 : 0;
  return (255 - Math.trunc(f32(255.5 - f32(255 * clamped)))) & 0xff;
}

export { cross, dot };
