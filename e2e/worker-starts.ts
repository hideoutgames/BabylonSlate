import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { posix } from "node:path";
import { text as readText } from "node:stream/consumers";
import { RELATIVE_IMPORT, workerEntryNames } from "../scripts/chunk-cycles.mjs";

/** One worker that ran its entry file: how many times that file was evaluated in it. */
export type WorkerStart = { file: string; instance: string; evaluations: number };

const REPORT_PATH = "/__worker_start";

/**
 * Goes before a worker's entry module and runs each time that module's body does (its imports are hoisted). The request
 * is synchronous, so a worker that ends right after its work has reported first.
 */
const countEvaluation = (file: string) =>
  `{const start=globalThis.__hapticWorkerStart??={instance:crypto.randomUUID(),evaluations:0};start.evaluations+=1;` +
  `const report=new XMLHttpRequest();report.open("POST","${REPORT_PATH}",false);` +
  `report.send(JSON.stringify({file:${JSON.stringify(file)},...start}))}`;

/**
 * Serves `upstream` unchanged, but for the workers it bundles (files some script starts with `new Worker(new URL(...))`;
 * that script always arrives before its worker is asked for):
 *
 * - An entry file first counts its own evaluation.
 * - A chunk that imports an entry file imports it from an address of its own. Safari's WebKit evaluates the entry again
 *   for such an import; Chromium and Playwright's WebKit find the running module and would hide the fault.
 */
export async function countWorkerStarts(upstream: string): Promise<{
  url: string;
  /** Every worker seen so far, in the order they started. */
  starts: () => WorkerStart[];
  /** Paths asked for so far, without their query. */
  requested: ReadonlySet<string>;
  close: () => Promise<void>;
}> {
  const starts = new Map<string, WorkerStart>();
  const requested = new Set<string>();
  const entries = new Set<string>();

  const instrument = (path: string, source: string): string => {
    for (const name of workerEntryNames(source)) entries.add(name);
    const file = posix.basename(path);
    const separated = source.replace(RELATIVE_IMPORT, (found, start: string, specifier: string) =>
      entries.has(posix.basename(specifier)) ? `${start}${specifier}?imported` : found);
    return entries.has(file) ? countEvaluation(file) + separated : separated;
  };

  const forward = (req: IncomingMessage, res: ServerResponse, path: string) => {
    const target = new URL(req.url ?? "/", upstream);
    const outgoing = request(target, {
      method: req.method,
      headers: { ...req.headers, host: target.host, "accept-encoding": "identity" },
      agent: false,
    }, (answer) => {
      const status = answer.statusCode ?? 502;
      if (status !== 200 || req.method !== "GET" || !/\.m?js$/.test(path)) {
        res.writeHead(status, answer.headers);
        answer.pipe(res);
        return;
      }
      readText(answer).then((source) => {
        const body = Buffer.from(instrument(path, source));
        const headers = { ...answer.headers, "content-length": String(body.byteLength) };
        delete headers["transfer-encoding"];
        res.writeHead(status, headers);
        res.end(body);
      }, () => res.destroy());
    });
    outgoing.on("error", () => res.destroy());
    req.pipe(outgoing);
  };

  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    if (path !== REPORT_PATH) {
      requested.add(path);
      forward(req, res, path);
      return;
    }
    readText(req).then((body) => {
      const start = JSON.parse(body) as WorkerStart;
      starts.set(start.instance, start);
      res.writeHead(204).end();
    }, () => res.destroy());
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    starts: () => [...starts.values()],
    requested,
    // The page's spare sockets never close on their own (`serveExportFiles`).
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    }),
  };
}
