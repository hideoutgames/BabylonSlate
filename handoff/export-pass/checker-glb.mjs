// The checker floor: a 60 m plane whose unlit Material shows a 512 px image of 2 px black and white checks, 30 times each way.
import zlib from "node:zlib";
const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
export function checkerPng(size = 512, check = 2) {
  const rows = Buffer.alloc(size * (1 + size * 3)); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if ((Math.floor(x / check) + Math.floor(y / check)) & 1) rows.fill(255, y * (1 + size * 3) + 1 + x * 3, y * (1 + size * 3) + 4 + x * 3);
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
export function checkerGlb(half = 30, repeat = 30) {
  const S = half, R = repeat, floats = (...v) => Buffer.from(new Float32Array(v).buffer), pad = (b, c) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, c)]);
  const parts = [floats(-S, 0, S, S, 0, S, S, 0, -S, -S, 0, -S), floats(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0), floats(0, R, R, R, R, 0, 0, 0), Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer), checkerPng()].map((b) => pad(b, 0));
  let at = 0; const bufferViews = parts.map((b, i) => { const v = { buffer: 0, byteOffset: at, byteLength: i === 3 ? 12 : b.length }; at += b.length; return v; });
  const json = pad(Buffer.from(JSON.stringify({ asset: { version: "2.0" }, extensionsUsed: ["KHR_materials_unlit"], scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: "Fine" }],
    meshes: [{ name: "Fine", primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: "FineMat", extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 } }],
    textures: [{ source: 0, sampler: 0 }], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }], images: [{ bufferView: 4, mimeType: "image/png", name: "FineImg" }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-S, 0, -S], max: [S, 0, S] }, { bufferView: 1, componentType: 5126, count: 4, type: "VEC3" }, { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" }, { bufferView: 3, componentType: 5123, count: 6, type: "SCALAR" }],
    bufferViews, buffers: [{ byteLength: at }] })), 32), bin = Buffer.concat(parts);
  const head = Buffer.alloc(12), chunkHead = (n, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.write(type, 4, "latin1"); return b; }; head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8);
  return Buffer.concat([head, chunkHead(json.length, "JSON"), json, chunkHead(bin.length, "BIN\0"), bin]);
}
