import { takeBuffer } from "./bytes";
import { convertRadianceHdrToEnvironmentDds, type HdrEnvironmentConverter } from "./hdr-environment";
import { importByExtension, type ImportOptions, type ImportResult, type ImportRunner } from "./importers";
import {
  importRunsInWorker,
  workerImportOptions,
  type ImportWorkerReply,
  type ImportWorkerRequest,
} from "./import-worker-protocol";

/** The worker surface the client uses, so tests can stand in for a real Worker. */
export type ImportWorkerHandle = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror" | "onmessageerror">;

function createModuleWorker(): ImportWorkerHandle {
  return new Worker(new URL("./import-worker.ts", import.meta.url), { type: "module" });
}

/** A worker ends after a file this large: what it parsed (several times the file's size) would stay in its heap while it waits. */
const LARGE_REQUEST_BYTES = 8 * 1024 * 1024;
/** How long a worker that finished waits for the next request before it ends. */
export const IMPORT_WORKER_LINGER_MS = 3_000;
/**
 * How long a worker that waited has to answer that it still runs. WebKit can end an idle worker without an error; the
 * request then goes to a new one.
 */
export const IMPORT_WORKER_READY_MS = 2_000;

/**
 * A client's workers. Each request has one to itself, and one that finished takes the next: files are mostly imported
 * one after another, and starting a worker takes longer than most of their imports.
 */
class ImportWorkers {
  private idle: ImportWorkerHandle | null = null;
  private ending: ReturnType<typeof setTimeout> | undefined;
  private readonly create: () => ImportWorkerHandle;

  constructor(create: () => ImportWorkerHandle) {
    this.create = create;
  }

  /** The worker for a request, and whether it waited since an earlier one. */
  take(): { worker: ImportWorkerHandle; waited: boolean } {
    const worker = this.idle;
    clearTimeout(this.ending);
    this.idle = null;
    return worker ? { worker, waited: true } : { worker: this.create(), waited: false };
  }

  /** Takes back a worker whose request, a file of `byteLength`, finished. One waits for the next request; another ends. */
  release(worker: ImportWorkerHandle, byteLength: number): void {
    if (this.idle || byteLength >= LARGE_REQUEST_BYTES) { worker.terminate(); return; }
    this.idle = worker;
    const end = () => {
      if (this.idle !== worker) return;
      clearTimeout(this.ending);
      this.idle = null;
      worker.terminate();
    };
    worker.onmessage = null;
    // A worker that fails while it waits takes no request.
    worker.onerror = end;
    worker.onmessageerror = end;
    this.ending = setTimeout(end, IMPORT_WORKER_LINGER_MS);
  }
}

/**
 * Runs one request on a worker of its own. Abort terminates the worker at once, so
 * a cancelled conversion stops using the CPU and nothing it made is returned; so does an error.
 * The request's bytes leave this thread with `ownsBytes`; without it a copy does, and the caller's stay readable.
 */
function runOnWorker(
  workers: ImportWorkers,
  request: Exclude<ImportWorkerRequest, { type: "ping" }>,
  { signal, onProgress, ownsBytes }: Pick<ImportOptions, "signal" | "onProgress" | "ownsBytes">,
): Promise<Extract<ImportWorkerReply, { type: "imported" | "converted" }>> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const { worker, waited } = workers.take();
    let settled = false;
    const { byteLength } = request.bytes;
    let answering: ReturnType<typeof setTimeout> | undefined = undefined;
    const settle = () => {
      settled = true;
      clearTimeout(answering);
      signal?.removeEventListener("abort", cancel);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settle();
      worker.terminate();
      reject(error);
    };
    const cancel = () => fail(signal?.reason ?? new DOMException("Import cancelled.", "AbortError"));
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<ImportWorkerReply>) => {
      if (settled) return;
      const reply = event.data;
      if (reply.type === "ready") {
        clearTimeout(answering);
        send();
      } else if (reply.type === "progress") {
        try { onProgress?.(reply.fraction); } catch (error) { fail(error); }
      } else if (reply.type === "error") fail(new Error(reply.message));
      else {
        settle();
        workers.release(worker, byteLength);
        resolve(reply);
      }
    };
    worker.onerror = (event) => fail(new Error(event.message || "The import worker failed."));
    worker.onmessageerror = () => fail(new Error("The import worker returned an invalid message."));
    const send = () => {
      const bytes = new Uint8Array(ownsBytes ? takeBuffer(request.bytes) : new Uint8Array(request.bytes).buffer);
      try { worker.postMessage({ ...request, bytes }, [bytes.buffer]); }
      catch (error) { fail(error); }
    };
    if (!waited) return send();
    answering = setTimeout(() => {
      settle();
      worker.terminate();
      void Promise.resolve().then(() => runOnWorker(workers, request, { signal, onProgress, ownsBytes })).then(resolve, reject);
    }, IMPORT_WORKER_READY_MS);
    worker.postMessage({ type: "ping" });
  });
}

export function createImportWorkerClient(createWorker: () => ImportWorkerHandle = createModuleWorker): {
  runImport: ImportRunner;
  convertHdrEnvironment: HdrEnvironmentConverter;
} {
  const workers = new ImportWorkers(createWorker);
  return {
    runImport: async (fileName, bytes, options): Promise<ImportResult[]> => {
      if (!importRunsInWorker(fileName)) return importByExtension(fileName, bytes, options);
      const reply = await runOnWorker(workers, {
        type: "import",
        fileName,
        bytes,
        options: workerImportOptions(options),
      }, options);
      return reply.type === "imported" ? reply.results : [];
    },
    convertHdrEnvironment: async (bytes, options) => {
      const reply = await runOnWorker(workers, { type: "convertHdr", bytes, faceSize: options.faceSize }, options);
      if (reply.type !== "converted") throw new Error("The import worker returned no cube.");
      return reply.bytes;
    },
  };
}

let defaultClient: ReturnType<typeof createImportWorkerClient> | undefined;
/** Without Web Workers (Node tests, old hosts) every import runs in-process. */
function workerClient() {
  if (typeof Worker === "undefined") return null;
  return (defaultClient ??= createImportWorkerClient());
}

/** The editor's import runner: slow pure-CPU importers on a worker, the rest in-process. */
export const runImportOffMainThread: ImportRunner = (fileName, bytes, options) =>
  workerClient()?.runImport(fileName, bytes, options) ?? importByExtension(fileName, bytes, options);

export const convertHdrEnvironmentOffMainThread: HdrEnvironmentConverter = (bytes, options) =>
  workerClient()?.convertHdrEnvironment(bytes, options) ?? convertRadianceHdrToEnvironmentDds(bytes, options);
