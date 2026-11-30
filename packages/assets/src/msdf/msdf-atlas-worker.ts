/** Module worker that generates one MSDF atlas per job; the client terminates it to cancel. */
import { generateMsdfAtlas } from "./msdf-atlas";
import { MsdfAtlasError, type MsdfAtlasWorkerReply, type MsdfAtlasWorkerRequest } from "./msdf-atlas-options";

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
