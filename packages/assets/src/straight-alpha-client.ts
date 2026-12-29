import type { DecodedRgbaImage } from "./decode-source-rgba";
import type { StraightAlphaDecodeReply, StraightAlphaDecodeRequest } from "./straight-alpha-worker";

/** Decodes and resizes a PNG with transparency, or an image of colors, in a worker of its own (`WorkerEncodeOptions.decodeStraightAlpha`). */
export function decodeStraightAlphaInWorker(request: StraightAlphaDecodeRequest, signal: AbortSignal): Promise<DecodedRgbaImage> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./straight-alpha-worker.ts", import.meta.url), { type: "module" });
    const cancel = () => settle(() => reject(signal.reason));
    const settle = (finish: () => void) => { signal.removeEventListener("abort", cancel); worker.terminate(); finish(); };
    signal.addEventListener("abort", cancel, { once: true });
    worker.addEventListener("message", (event: MessageEvent<StraightAlphaDecodeReply>) => {
      const reply = event.data;
      settle(() => "error" in reply ? reject(new Error(reply.error)) : resolve(reply));
    });
    worker.addEventListener("error", (event) => settle(() => reject(new Error(event.message || "Texture decode worker failed."))));
    worker.addEventListener("messageerror", () => settle(() => reject(new Error("Texture decode worker returned an invalid message."))));
    const source = request.source.slice();
    worker.postMessage({ ...request, source }, [source.buffer]);
  });
}
