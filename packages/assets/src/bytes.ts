import { setOwnValue } from "@haptic/core";

/** Stable JSON stringify with recursively sorted object keys. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      setOwnValue(out, key, sortKeys(obj[key]));
    }
    return out;
  }
  return value;
}

const HEX_LUT = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0"));

export async function sha256Hex(data: Uint8Array): Promise<string> {
  // Asset bytes are never SharedArrayBuffer-backed (BufferSource needs ArrayBuffer).
  const digest = await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let index = 0; index < bytes.length; index++) {
    hex += HEX_LUT[bytes[index]!]!;
  }
  return hex;
}

/**
 * The buffer behind bytes the caller gives up, to transfer: their own when they fill it, else a copy (a view into a
 * larger buffer, which others may still read).
 */
export function takeBuffer(bytes: Uint8Array): ArrayBuffer {
  const { buffer, byteOffset, byteLength } = bytes;
  return buffer instanceof ArrayBuffer && byteOffset === 0 && byteLength === buffer.byteLength ? buffer : new Uint8Array(bytes).buffer;
}

/**
 * Frees bytes their owner has no more use for at once, where the host can, rather than at the next garbage collection:
 * for images and models, whose bytes outweigh everything the collector counts. A view into a larger buffer is left.
 */
export function releaseBytes(bytes: Uint8Array): void {
  const buffer = bytes.buffer as ArrayBuffer & { transfer?: (byteLength: number) => ArrayBuffer };
  if (buffer.byteLength > 0 && bytes.byteLength === buffer.byteLength) buffer.transfer?.(0);
}

export function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

export function writeU32LE(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  const view = new DataView(buf.buffer);
  view.setUint32(0, value, true);
  return buf;
}

export function readU32LE(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(offset, true);
}
