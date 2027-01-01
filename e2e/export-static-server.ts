import { createServer, type Server } from "node:http";
import { extname } from "node:path";
import type { AddressInfo } from "node:net";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".css": "text/css; charset=utf-8",
};

function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d+)-(\d+)$/.exec(header);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return null;
  return { start, end: Math.min(end, size - 1) };
}

export type ServedExportRequest = {
  path: string;
  status: number;
  range: string | null;
  /** Response body bytes handed to the local static server connection. */
  bytes: number;
};

export async function serveExportFiles(
  files: Map<string, Uint8Array>,
  options: { honorRange: boolean; /** Lets every site read the files. */ anyOrigin?: boolean; /** False: the page is not isolated, so it may frame other sites. */ isolated?: boolean },
): Promise<{ url: string; requests: ServedExportRequest[]; close: () => Promise<void> }> {
  const requests: ServedExportRequest[] = [];
  const server: Server = createServer((req, res) => {
    if (options.anyOrigin) res.setHeader("Access-Control-Allow-Origin", "*");
    const url = req.url?.split("?")[0] ?? "/";
    const rel = decodeURIComponent(url.replace(/^\//, "")) || "index.html";
    const body = files.get(rel);
    if (!body) {
      requests.push({ path: rel, status: 404, range: req.headers.range ?? null, bytes: 9 });
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const type = MIME[extname(rel).toLowerCase()] ?? "application/octet-stream";
    const range = options.honorRange ? parseRange(req.headers.range, body.byteLength) : null;
    if (options.isolated !== false) {
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    }
    if (range) {
      const slice = body.subarray(range.start, range.end + 1);
      requests.push({ path: rel, status: 206, range: req.headers.range ?? null, bytes: slice.byteLength });
      res.writeHead(206, {
        "Content-Type": type,
        "Content-Range": `bytes ${range.start}-${range.end}/${body.byteLength}`,
        "Content-Length": slice.byteLength,
      });
      res.end(Buffer.from(slice));
      return;
    }
    requests.push({ path: rel, status: 200, range: req.headers.range ?? null, bytes: body.byteLength });
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": body.byteLength,
    });
    res.end(Buffer.from(body));
  });
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}/`,
        requests,
        close: () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
            // close() waits for every connection. Chromium opens spare sockets
            // for a burst of parallel requests and leaves them unused; Node
            // counts a socket that never sent a request as active, so neither
            // close() nor its idle sweep ends it and teardown would hang until
            // the test timeout. The test is over: drop whatever the page holds.
            server.closeAllConnections();
          }),
      });
    });
    server.on("error", reject);
  });
}
