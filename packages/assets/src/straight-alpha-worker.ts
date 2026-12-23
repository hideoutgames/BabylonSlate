import { decodeSourceToRgba, type DecodedRgbaImage } from "./decode-source-rgba";

export type StraightAlphaDecodeRequest = { source: Uint8Array; mime?: string; maxDimension: number; blockAlign?: number };
export type StraightAlphaDecodeReply = DecodedRgbaImage | { error: string };

self.onmessage = async (event: MessageEvent<StraightAlphaDecodeRequest>) => {
  const send = (value: StraightAlphaDecodeReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(value, transfer);
  try {
    const { source, mime, maxDimension, blockAlign } = event.data;
    const decoded = await decodeSourceToRgba(source, maxDimension, mime, { blockAlign, straightAlpha: true });
    send(decoded, [decoded.rgba.buffer]);
  } catch (error) { send({ error: error instanceof Error ? error.message : String(error) }); }
};
