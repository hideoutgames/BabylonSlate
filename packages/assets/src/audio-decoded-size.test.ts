import { describe, expect, it } from "vitest";
import { estimateDecodedAudioBytes } from "./audio-decoded-size";

const text = (value: string) => [...value].map((char) => char.charCodeAt(0));
const u16 = (value: number) => [value & 255, value >> 8];
const u32 = (value: number) => [...u16(value & 0xffff), ...u16(value >>> 16)];

function wav(options: { format?: number; channels: number; rate: number; bits: number; byteRate?: number; data: number; statedData?: number }): Uint8Array {
  return new Uint8Array([
    ...text("RIFF"), ...u32(0), ...text("WAVE"),
    // An odd-sized chunk before the format, padded to an even offset.
    ...text("note"), ...u32(3), 1, 2, 3, 0,
    ...text("fmt "), ...u32(16), ...u16(options.format ?? 1), ...u16(options.channels), ...u32(options.rate),
    ...u32(options.byteRate ?? 0), ...u16(0), ...u16(options.bits),
    ...text("data"), ...u32(options.statedData ?? options.data), ...new Array<number>(options.data).fill(0),
  ]);
}

/** An MPEG-1 Layer III frame at 44.1 kHz: `rateBits` 0x90 is 128 kbit/s (417 bytes), 0x50 is 64 kbit/s (208 bytes). */
function mp3Frame(rateBits: 0x90 | 0x50, mode = 0): number[] {
  return [0xff, 0xfb, rateBits, mode, ...new Array<number>((rateBits === 0x90 ? 417 : 208) - 4).fill(0)];
}

const oggPage = (granule: number[], body: number[]) => [
  ...text("OggS"), 0, 0, ...granule, ...u32(1), ...u32(0), ...u32(0), 1, body.length, ...body,
];
const NO_GRANULE = [255, 255, 255, 255, 255, 255, 255, 255];

describe("estimateDecodedAudioBytes", () => {
  it.each([
    // One second each: 48,000 output frames of 4-byte samples per channel.
    ["16-bit stereo", wav({ channels: 2, rate: 1000, bits: 16, data: 4000 }), 384_000],
    ["8-bit mono", wav({ channels: 1, rate: 1000, bits: 8, data: 1000 }), 192_000],
    ["no sample size (GSM), by its byte rate", wav({ format: 49, channels: 1, rate: 8000, bits: 0, byteRate: 1625, data: 1625 }), 192_000],
    ["a data size past the end of the file", wav({ channels: 1, rate: 1000, bits: 16, data: 2000, statedData: 0xffff_ffff }), 192_000],
  ])("reads a WAV's length from its header: %s", (_name, bytes, expected) => {
    expect(estimateDecodedAudioBytes(bytes, 48_000)).toBe(expected);
  });

  it("counts an MP3's frames, whose bitrate may vary, past an ID3 tag that holds something like one", () => {
    const id3 = [...text("ID3"), 4, 0, 0, 0, 0, 3, 33, ...mp3Frame(0x90)];
    const frames = [mp3Frame(0x90), mp3Frame(0x50), mp3Frame(0x50), mp3Frame(0x90)].flat();
    // Four frames of 1152 samples; joint stereo, then mono.
    expect(estimateDecodedAudioBytes(new Uint8Array([...id3, ...frames]), 44_100)).toBe(4 * 1152 * 2 * 4);
    expect(estimateDecodedAudioBytes(new Uint8Array(mp3Frame(0x90, 0xc0)), 44_100)).toBe(1152 * 4);
  });

  it("reads an Ogg's length from the last page a packet ends on", () => {
    const vorbis = [1, ...text("vorbis"), ...u32(0), 2, ...u32(22_050), ...u32(0)];
    const opus = [...text("OpusHead"), 1, 1, ...u16(0), ...u32(16_000), ...u16(0), 0];
    const pages = (head: number[], granule: number) => new Uint8Array([
      ...oggPage(u32(0).concat(u32(0)), head), ...oggPage([...u32(granule), ...u32(0)], [1, 2, 3]), ...oggPage(NO_GRANULE, [4]),
    ]);
    expect(estimateDecodedAudioBytes(pages(vorbis, 44_100), 48_000)).toBe(2 * 48_000 * 2 * 4);
    // Opus counts 48 kHz samples whatever its input rate was.
    expect(estimateDecodedAudioBytes(pages(opus, 96_000), 44_100)).toBe(2 * 44_100 * 4);
  });

  it("estimates high for bytes whose length it cannot read", () => {
    expect(estimateDecodedAudioBytes(new Uint8Array(100), 48_000)).toBe(6400);
    expect(estimateDecodedAudioBytes(new Uint8Array([...text("RIFF"), ...u32(0), ...text("WAVE")]), 48_000)).toBe(768);
    expect(estimateDecodedAudioBytes(new Uint8Array(text("OggS")), 48_000)).toBe(256);
  });
});
