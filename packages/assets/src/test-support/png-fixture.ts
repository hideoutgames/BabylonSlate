import { zlibSync } from "fflate";

export interface PngFixture {
  width: number;
  height: number;
  colorType: 0 | 2 | 3 | 4 | 6;
  bitDepth: 1 | 2 | 4 | 8 | 16;
  /** Unfiltered rows, packed as PNG stores them. */
  rows: readonly (readonly number[])[];
  /** Each row's filter; none when omitted. */
  filters?: readonly number[];
  /** Chunks between the header and the image data, in order. */
  chunks?: readonly (readonly [type: string, data: readonly number[]])[];
  interlaced?: boolean;
}

/** A PNG with exactly these stored values. Chunk checksums are zero: only the decoder in this package reads it. */
export function pngFixture(png: PngFixture): Uint8Array {
  const pixelBytes = Math.max(1, ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[png.colorType] * png.bitDepth) >> 3);
  const data = png.rows.flatMap((row, y) => {
    const filter = png.filters?.[y] ?? 0;
    const above = png.rows[y - 1];
    return [filter, ...row.map((value, i) => {
      const left = row[i - pixelBytes] ?? 0, up = above?.[i] ?? 0, upLeft = above?.[i - pixelBytes] ?? 0;
      const estimate = left + up - upLeft;
      const paeth = [left, up, upLeft].reduce((best, next) => Math.abs(estimate - next) < Math.abs(estimate - best) ? next : best);
      return (value - [0, left, up, (left + up) >> 1, paeth][filter]!) & 0xff;
    })];
  });
  const word = (value: number) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  const chunk = (type: string, body: readonly number[]) => [...word(body.length), ...[...type].map((letter) => letter.charCodeAt(0)), ...body, 0, 0, 0, 0];
  const deflated = [...zlibSync(new Uint8Array(data))];
  const half = deflated.length >> 1;
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", [...word(png.width), ...word(png.height), png.bitDepth, png.colorType, 0, 0, png.interlaced ? 1 : 0]),
    ...(png.chunks ?? []).flatMap(([type, body]) => chunk(type, body)),
    // Two parts, as encoders split it.
    ...chunk("IDAT", deflated.slice(0, half)), ...chunk("IDAT", deflated.slice(half)),
    ...chunk("IEND", []),
  ]);
}
