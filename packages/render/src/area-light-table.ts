import { hostedFileUrl } from "./hosted-file";

const FILE = "areaLightsLTC.bin";
/** Two tables of 64 by 64 texels of four half floats, interleaved. */
const TABLE_BYTES = 64 * 64 * 8 * 2;
/** How long a view waits for the file before it draws without rectangular lights: less than a preparation waits without progress. */
const WAIT_MS = 8_000;
/** The waits before the file is asked for again after a failure. */
const RETRY_MS = [1_000, 5_000] as const;

let basePath = "/area-lights/";
let table: Uint8Array | null = null;
let requested = false;
let waiting = false;
/** The file failed for good once: it is asked for again behind the picture, which never waits for it any more. */
let failed = false;
const listeners = new Set<() => void>();

/** Where this page serves the table: the same for each of its Engines, as for the glTF decoders. */
export function setAreaLightTableBase(path: string | undefined): void {
  if (path) basePath = path.endsWith("/") ? path : `${path}/`;
}

/** The table once it is loaded. No rectangular light is drawn before (`writeHapticLights`). */
export function areaLightTable(): Uint8Array | null {
  return table;
}

/** Whether a view that holds a rectangular light still waits for the table, and draws no frame meanwhile. */
export function areaLightTablePending(): boolean {
  return waiting;
}

/** Calls `listener` each time the table arrives or a view need not wait for it any longer. */
export function onAreaLightTable(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Resolves once no view waits for the table: it is there, or did not load in time. */
export function whenAreaLightTableSettled(): Promise<void> {
  if (!waiting) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = onAreaLightTable(() => { stop(); resolve(); });
  });
}

/** Puts `bytes` in place of the file, or with null forgets it: for tests, which have no page to load it from. */
export function provideAreaLightTable(bytes: Uint8Array | null): void {
  table = bytes;
  requested = bytes !== null;
  failed = false;
  settle();
}

/**
 * Loads the table, once for the page: a rectangular light asks as it is made, a load whose Classes may spawn one before.
 * Views wait for the first request alone: one made after that has failed leaves them drawing without these lights.
 */
export function requestAreaLightTable(): void {
  if (requested) return;
  requested = true;
  waiting = !failed;
  const limit = setTimeout(() => {
    if (!waiting) return;
    console.error(`[render] The table of rectangular lights (${basePath}${FILE}) did not load within ${WAIT_MS / 1000} seconds: they stay dark until it does.`);
    settle();
  }, WAIT_MS);
  void load().then((bytes) => {
    // A test's own table stands.
    if (bytes && !table) table = bytes;
  }).finally(() => {
    clearTimeout(limit);
    settle();
  });
}

async function load(): Promise<Uint8Array | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(hostedFileUrl(`${basePath}${FILE}`));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength !== TABLE_BYTES) throw new Error(`${bytes.byteLength} bytes in place of ${TABLE_BYTES}`);
      return bytes;
    } catch (error) {
      if (attempt === RETRY_MS.length) {
        if (!failed) console.error(`[render] The table of rectangular lights (${basePath}${FILE}) did not load, so they stay dark: ${error instanceof Error ? error.message : String(error)}`);
        // The next rectangular light asks again.
        requested = false;
        failed = true;
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS[attempt]));
    }
  }
}

function settle(): void {
  waiting = false;
  for (const listener of [...listeners]) listener();
}
