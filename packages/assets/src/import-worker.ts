import { runImportWorkerRequest, type ImportWorkerRequest } from "./import-worker-protocol";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ImportWorkerRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

// One request at a time: the editor sends the next after the reply, and terminates the worker to cancel.
scope.onmessage = (event) => {
  // At once, so the editor knows that a worker which waited for this request still runs.
  scope.postMessage({ type: "accepted" });
  void runImportWorkerRequest(event.data, (reply, transfer = []) => scope.postMessage(reply, transfer));
};
