import type { TextureEncodeSettings } from "./texture-compression";

/** Worker could not decode source bytes; host should run Safari Image.decode fallback. */
export const ENCODE_WORKER_DECODE_UNAVAILABLE = "decode_unavailable" as const;

export interface SourceEncodeRequest {
  type: "encode";
  id: number;
  source: ArrayBuffer;
  mime?: string;
  settings: TextureEncodeSettings;
}

export interface RgbaEncodeRequest {
  type: "encode";
  id: number;
  rgba: ArrayBuffer;
  width: number;
  height: number;
  settings: TextureEncodeSettings;
}

export type EncodeWorkerReply =
  | { type: "loaded" }
  /** The source and its full-size pixels are released; the encode itself runs on. */
  | { type: "decoded"; id: number }
  | { type: "encoded"; id: number; ktx2: ArrayBuffer; wallMs: number; /** Pixels encoded, mipmaps not counted. */ pixels: number }
  | { type: "error"; id?: number; error: string }
  | {
      type: typeof ENCODE_WORKER_DECODE_UNAVAILABLE;
      id: number;
      error: string;
      /** The source, handed back: it was transferred to the worker. */
      source: ArrayBuffer;
    };

export function sourceEncodeTransferables(
  message: SourceEncodeRequest,
): Transferable[] {
  return [message.source];
}
