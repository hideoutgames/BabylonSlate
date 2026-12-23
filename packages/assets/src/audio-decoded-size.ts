import { mimeForAudioBytes } from "./importers/audio";

/** The browser decodes to 32-bit float samples at its audio context's rate. */
const DECODED_BYTES_PER_SAMPLE = 4;
/** For bytes whose length cannot be read: the ratio of low-bitrate speech, high rather than low. */
const UNREADABLE_DECODE_FACTOR = 64;
const OPUS_GRANULE_RATE = 48_000;

interface AudioLength { seconds: number; channels: number }

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) if (bytes[at + index] !== text.charCodeAt(index)) return false;
  return true;
};

function wavLength(bytes: Uint8Array): AudioLength | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let format: { channels: number; bytesPerSecond: number } | null = null;
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (ascii(bytes, at, "fmt ") && body + 16 <= bytes.length) {
      const channels = view.getUint16(body + 2, true);
      const bits = view.getUint16(body + 14, true);
      const rate = view.getUint32(body + 4, true);
      // A compressed WAV may store no sample size; then only its stated byte rate gives the length.
      format = { channels, bytesPerSecond: bits > 0 ? (rate * channels * bits) / 8 : view.getUint32(body + 8, true) };
    } else if (ascii(bytes, at, "data")) {
      if (!format || format.bytesPerSecond === 0) return null;
      // A recorder that never finished its file leaves a size past its end.
      return { seconds: Math.min(size, bytes.length - body) / format.bytesPerSecond, channels: format.channels };
    }
    at = body + size + (size % 2);
  }
  return null;
}

function oggLength(bytes: Uint8Array): AudioLength | null {
  // One segment-table byte per segment, then the codec's identification packet.
  const packet = 27 + (bytes[26] ?? 0);
  if (packet + 16 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let channels: number;
  let rate: number;
  if (ascii(bytes, packet, "OpusHead")) {
    channels = bytes[packet + 9]!;
    rate = OPUS_GRANULE_RATE;
  } else if (ascii(bytes, packet, "\u0001vorbis")) {
    channels = bytes[packet + 11]!;
    rate = view.getUint32(packet + 12, true);
  } else {
    return null;
  }
  if (rate === 0) return null;
  // A page's granule is the sample it ends on, so the last page's is the length; -1 marks a page no packet ends on.
  for (let at = bytes.length - 27; at > 0; at -= 1) {
    if (bytes[at] !== 0x4f || !ascii(bytes, at, "OggS")) continue;
    const granule = view.getBigInt64(at + 6, true);
    if (granule >= 0n) return { seconds: Number(granule) / rate, channels };
  }
  return null;
}

const MPEG1_RATES = [44_100, 48_000, 32_000] as const;
/** kbit/s by bitrate index, for MPEG-1 layers I, II and III, then MPEG-2 and 2.5 layer I and layers II and III. */
const MPEG_BITRATES = {
  v1l1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  v1l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  v1l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2l1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  v2l23: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
} as const;

/** The MPEG audio frame at `at`; null where no frame starts. */
function mpegFrame(bytes: Uint8Array, at: number): { bytes: number; seconds: number; channels: number } | null {
  if (bytes[at] !== 0xff || (bytes[at + 1]! & 0xe0) !== 0xe0) return null;
  const version = (bytes[at + 1]! >> 3) & 3; // 0 is MPEG-2.5, 2 MPEG-2, 3 MPEG-1.
  const layer = 4 - ((bytes[at + 1]! >> 1) & 3);
  const rateIndex = (bytes[at + 2]! >> 2) & 3;
  if (version === 1 || layer === 4 || rateIndex === 3) return null;
  const mpeg1 = version === 3;
  const table = mpeg1
    ? layer === 1 ? MPEG_BITRATES.v1l1 : layer === 2 ? MPEG_BITRATES.v1l2 : MPEG_BITRATES.v1l3
    : layer === 1 ? MPEG_BITRATES.v2l1 : MPEG_BITRATES.v2l23;
  const kilobits = table[bytes[at + 2]! >> 4];
  if (!kilobits) return null;
  const rate = MPEG1_RATES[rateIndex]! / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const samples = layer === 1 ? 384 : layer === 3 && !mpeg1 ? 576 : 1152;
  const slot = layer === 1 ? 4 : 1;
  const padding = (bytes[at + 2]! >> 1) & 1;
  return {
    bytes: (Math.floor((samples / 8 / slot) * kilobits * 1000 / rate) + padding) * slot,
    seconds: samples / rate,
    channels: bytes[at + 3]! >> 6 === 3 ? 1 : 2,
  };
}

/** Counts the frames: their bitrate may vary, so no one header gives the length. */
function mpegLength(bytes: Uint8Array): AudioLength | null {
  // An ID3v2 tag holds artwork whose bytes can look like frames; its size keeps the top bit of each byte clear.
  let at = ascii(bytes, 0, "ID3") && bytes.length >= 10
    ? 10 + ((bytes[6]! & 0x7f) << 21) + ((bytes[7]! & 0x7f) << 14) + ((bytes[8]! & 0x7f) << 7) + (bytes[9]! & 0x7f)
    : 0;
  let seconds = 0;
  let channels = 0;
  while (at + 4 <= bytes.length) {
    const frame = mpegFrame(bytes, at);
    if (!frame) {
      at += 1;
      continue;
    }
    seconds += frame.seconds;
    channels = Math.max(channels, frame.channels);
    at += frame.bytes;
  }
  return channels ? { seconds, channels } : null;
}

/**
 * The PCM bytes an MP3, WAV or Ogg clip decodes to at `sampleRate` (the audio context's), read from the file without
 * decoding it. Budget admission uses it before a decode; the decoded buffer's own size replaces it afterwards.
 */
export function estimateDecodedAudioBytes(bytes: Uint8Array, sampleRate: number): number {
  const mime = mimeForAudioBytes(bytes);
  const length = mime === "audio/wav" ? wavLength(bytes) : mime === "audio/ogg" ? oggLength(bytes) : mpegLength(bytes);
  if (!length || !(length.seconds > 0) || length.channels === 0) return bytes.byteLength * UNREADABLE_DECODE_FACTOR;
  return Math.ceil(length.seconds * sampleRate) * length.channels * DECODED_BYTES_PER_SAMPLE;
}
