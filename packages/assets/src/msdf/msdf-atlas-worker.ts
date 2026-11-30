/** Module worker that generates one MSDF atlas per job; the client terminates it to cancel. */
import { generateMsdfAtlas } from "./msdf-atlas";
import { MsdfAtlasError, type MsdfAtlasErrorCode, type MsdfAtlasProgress, type MsdfAtlasRequest, type MsdfAtlasResult } from "./msdf-atlas-options";

export type MsdfAtlasWorkerRequest = { fontBytes: Uint8Array; request: MsdfAtlasRequest };
export type MsdfAtlasWorkerReply =
  | { progress: MsdfAtlasProgress }
  | { result: MsdfAtlasResult }
  | { error: string; code?: MsdfAtlasErrorCode };

self.onmessage = (event: MessageEvent<MsdfAtlasWorkerRequest>) => {
  const send = (value: MsdfAtlasWorkerReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(value, transfer);
  try {
    const result = generateMsdfAtlas(event.data.fontBytes, event.data.request, { onProgress: (progress) => send({ progress }) });
    send({ result }, [result.json.buffer, result.png.buffer]);
  } catch (error) {
    send(error instanceof MsdfAtlasError
      ? { error: error.message, code: error.code }
      : { error: error instanceof Error ? error.message : String(error) });
  }
};
